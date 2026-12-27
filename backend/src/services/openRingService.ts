import { env } from '../config/env';

export interface OpenRingVoicemailSession {
  assistantId: string;
  openRingUrl: string;
  webrtcOfferUrl: string;
  firstMessage: string;
  timeoutSec: number;
  calleeVmnId: string;
  calleeName: string;
  callId: string;
}

/**
 * Creates a temporary Vapi-compatible assistant on a self-hosted OpenRing instance
 * and returns the browser WebRTC session config for the caller.
 */
export async function createVoicemailAssistant(params: {
  callId: string;
  callerVmnId: string;
  calleeVmnId: string;
  calleeName?: string;
}): Promise<OpenRingVoicemailSession> {
  const calleeLabel = params.calleeName || params.calleeVmnId;
  const firstMessage = `Hi, ${calleeLabel} is unavailable right now. I'm AirDial's AI voicemail assistant — please leave a short message after the tone.`;

  const assistantPayload = {
    name: `AirDial Voicemail (${params.calleeVmnId})`,
    firstMessage,
    model: {
      provider: 'groq',
      model: 'openai/gpt-oss-20b',
      messages: [
        {
          role: 'system',
          content:
            `You are AirDial's voicemail assistant for ${calleeLabel} (${params.calleeVmnId}). ` +
            `Greet the caller (${params.callerVmnId}), ask them to leave a concise message, ` +
            `confirm you have recorded it for ${calleeLabel}, and keep your replies under 2 sentences.`,
        },
      ],
    },
    transcriber: {
      provider: 'deepgram',
      model: 'nova-2',
      language: 'en',
    },
    voice: {
      provider: 'kokoro',
      voiceId: 'af_heart',
    },
    metadata: {
      callId: params.callId,
      callerVmnId: params.callerVmnId,
      calleeVmnId: params.calleeVmnId,
    },
  };

  const response = await fetch(`${env.openRingUrl}/assistant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(assistantPayload),
    signal: AbortSignal.timeout(5000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenRing /assistant returned HTTP ${response.status}: ${errText || 'unavailable'}`);
  }

  const created = (await response.json()) as { id?: string; assistantId?: string };
  const assistantId = created.id || created.assistantId;
  if (!assistantId) {
    throw new Error('OpenRing /assistant response did not include an assistant id');
  }

  return {
    assistantId,
    openRingUrl: env.openRingUrl,
    webrtcOfferUrl: `${env.openRingUrl}/api/webrtc/offer`,
    firstMessage,
    timeoutSec: env.aiVoicemailTimeoutSec,
    calleeVmnId: params.calleeVmnId,
    calleeName: calleeLabel,
    callId: params.callId,
  };
}

