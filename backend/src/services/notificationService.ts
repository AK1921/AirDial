import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import webpush from 'web-push';
import { env } from '../config/env';
import { Session } from '../models/Session';
import { IUser } from '../models/User';
import { logAudit } from './auditService';

let vapidConfigured = false;
let generatedVapidKeys: { publicKey: string; privateKey: string } | null = null;
const DEV_VAPID_FILE = path.resolve(process.cwd(), '.vapid-keys.json');

export function initWebPush(): { publicKey: string; configured: boolean } {
  if (env.vapidPublicKey && env.vapidPrivateKey) {
    webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);
    vapidConfigured = true;
    return { publicKey: env.vapidPublicKey, configured: true };
  }

  // Persist ephemeral dev VAPID keys locally so Web Push subscriptions survive restarts
  if (env.nodeEnv !== 'production') {
    if (!generatedVapidKeys) {
      try {
        if (fs.existsSync(DEV_VAPID_FILE)) {
          generatedVapidKeys = JSON.parse(fs.readFileSync(DEV_VAPID_FILE, 'utf-8'));
        }
      } catch {
        generatedVapidKeys = null;
      }
      if (!generatedVapidKeys) {
        generatedVapidKeys = webpush.generateVAPIDKeys();
        try {
          fs.writeFileSync(DEV_VAPID_FILE, JSON.stringify(generatedVapidKeys, null, 2));
        } catch {
          // Ignore write errors in read-only test sandboxes
        }
      }
    }
    webpush.setVapidDetails(
      env.vapidSubject,
      generatedVapidKeys.publicKey,
      generatedVapidKeys.privateKey
    );
    vapidConfigured = true;
    return { publicKey: generatedVapidKeys.publicKey, configured: true };
  }

  return { publicKey: '', configured: false };
}

export function getVapidPublicKey(): string {
  if (env.vapidPublicKey) return env.vapidPublicKey;
  if (generatedVapidKeys) return generatedVapidKeys.publicKey;
  return initWebPush().publicKey;
}

export function isWithinQuietHours(user: IUser, now = new Date()): boolean {
  const prefs = user.notificationPreferences;
  if (prefs.doNotDisturb) return true;
  if (!prefs.quietHoursEnabled) return false;

  const [startH, startM] = prefs.quietHoursStart.split(':').map(Number);
  const [endH, endM] = prefs.quietHoursEnd.split(':').map(Number);
  if (Number.isNaN(startH) || Number.isNaN(endH)) return false;

  const currentMins = now.getHours() * 60 + now.getMinutes();
  const startMins = startH * 60 + (startM || 0);
  const endMins = endH * 60 + (endM || 0);

  if (startMins <= endMins) {
    return currentMins >= startMins && currentMins < endMins;
  }
  // Spans midnight (e.g. 22:00 to 07:00)
  return currentMins >= startMins || currentMins < endMins;
}

interface FcmServiceAccount {
  project_id: string;
  private_key: string;
  client_email: string;
}

let cachedFcmAccount: FcmServiceAccount | null = null;
let cachedFcmAccessToken: { token: string; expiresAt: number } | null = null;

function loadFcmServiceAccount(): FcmServiceAccount | null {
  if (cachedFcmAccount) return cachedFcmAccount;
  if (!env.fcmServiceAccountPath || !fs.existsSync(env.fcmServiceAccountPath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(env.fcmServiceAccountPath, 'utf-8');
    cachedFcmAccount = JSON.parse(raw) as FcmServiceAccount;
    return cachedFcmAccount;
  } catch {
    return null;
  }
}

async function getFcmAccessToken(sa: FcmServiceAccount): Promise<string | null> {
  if (cachedFcmAccessToken && Date.now() < cachedFcmAccessToken.expiresAt - 60_000) {
    return cachedFcmAccessToken.token;
  }

  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: nowSec,
        exp: nowSec + 3600,
      })
    ).toString('base64url');

    const sign = crypto.createSign('RSA-SHA256');
    sign.update(`${header}.${claim}`);
    const signature = sign.sign(sa.private_key, 'base64url');
    const assertion = `${header}.${claim}.${signature}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as { access_token: string; expires_in: number };
    cachedFcmAccessToken = {
      token: data.access_token,
      expiresAt: Date.now() + (data.expires_in || 3600) * 1000,
    };
    return data.access_token;
  } catch {
    return null;
  }
}

export async function sendPushNotificationToUser(
  recipient: IUser,
  payload: {
    kind: 'incoming_call' | 'new_message' | 'missed_call';
    title: string;
    body: string;
    data: Record<string, string>;
  }
): Promise<{ webPushSent: number; fcmSent: number; failures: number }> {
  const result = { webPushSent: 0, fcmSent: 0, failures: 0 };

  if (payload.kind === 'incoming_call' && !recipient.notificationPreferences.callsEnabled) {
    return result;
  }
  if (payload.kind === 'new_message' && !recipient.notificationPreferences.messagesEnabled) {
    return result;
  }
  if (isWithinQuietHours(recipient)) {
    return result;
  }

  const sessions = await Session.find({
    vmnId: recipient.vmnId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  });

  for (const session of sessions) {
    // 1. Web Push
    if (vapidConfigured && session.webPushSubscription?.endpoint) {
      try {
        await webpush.sendNotification(
          session.webPushSubscription as webpush.PushSubscription,
          JSON.stringify({
            title: payload.title,
            body: payload.body,
            kind: payload.kind,
            data: payload.data,
          })
        );
        result.webPushSent += 1;
      } catch (err) {
        result.failures += 1;
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await Session.updateOne(
            { _id: session._id },
            { $unset: { webPushSubscription: 1 } }
          );
        }
        await logAudit({
          category: 'notification',
          action: 'webpush_delivery_failed',
          targetVmnId: recipient.vmnId,
          deviceId: session.deviceId,
          severity: 'warn',
          details: { statusCode: statusCode || 'unknown' },
        });
      }
    }

    // 2. Android FCM (Optional Free Spark Tier)
    if (session.fcmToken) {
      const sa = loadFcmServiceAccount();
      if (sa) {
        const accessToken = await getFcmAccessToken(sa);
        if (accessToken) {
          try {
            const fcmRes = await fetch(
              `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  message: {
                    token: session.fcmToken,
                    android: {
                      priority: payload.kind === 'incoming_call' ? 'HIGH' : 'NORMAL',
                      ttl: payload.kind === 'incoming_call' ? '45s' : '86400s',
                    },
                    data: {
                      ...payload.data,
                      kind: payload.kind,
                      title: payload.title,
                      body: payload.body,
                    },
                  },
                }),
              }
            );
            if (fcmRes.ok) {
              result.fcmSent += 1;
            } else {
              result.failures += 1;
            }
          } catch {
            result.failures += 1;
          }
        }
      }
    }
  }

  return result;
}

