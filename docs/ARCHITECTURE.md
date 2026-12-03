# Virtual Mesh Network (VMN) — Architecture, API, Security & Operations

## 1. Infrastructure Modes & Network Boundaries

| Mode | Description | Availability | Cost |
|---|---|---|---|
| **Mode A: Local Development** | Node.js + MongoDB Community + Vite + Socket.IO on developer machine | Only while laptop/server is running | ₹0 |
| **Local-Network (LAN)** | Laptop backend reachable over Wi-Fi LAN IP (`http://<LAN-IP>:4000`) | Only while laptop and local Wi-Fi are up | ₹0 |
| **Public Internet** | Self-hosted VPS / port-forwarded host with HTTPS/WSS + coturn | Depends on host uptime and public IP/DNS | ₹0 (self-hosted/free tier) |
| **Mode B: Free Online Hosting** | Only use providers supporting persistent WebSockets & Node.js without payment card | Subject to provider sleep/bandwidth limits | ₹0 |
| **Mode C: Paid Infrastructure** | Strictly disabled (`ENABLE_PAID_INFRASTRUCTURE=false`) | Disabled | ₹0 |

> **Important**: A laptop-hosted backend does **not** provide permanent worldwide availability. It is reachable only while the laptop, MongoDB, and network are running.

---

## 2. REST API Reference

Base URL: `/api` (Authenticated routes require `Authorization: Bearer <accessToken>`).

### Authentication & Sessions (`/api/auth`)
- `POST /register` — Create VMN account (`VMN-XXXX-XXXX`), Argon2id password hash, recovery code, device session.
- `POST /login` — Sign in via VMN ID, username, or email.
- `POST /refresh` — Rotate refresh token (detects reuse and revokes compromised sessions).
- `POST /logout` — Revoke current session.
- `POST /recover` — Reset password using recovery code; revokes all sessions.
- `POST /change-password` — Change password for authenticated user.
- `GET /sessions` — List active registered devices.
- `DELETE /sessions/:deviceId` — Revoke a specific device session.
- `POST /push-subscription` — Register Web Push (VAPID) subscription and/or Android FCM token.

### Users & Privacy (`/api/users`)
- `GET /me` — Current user profile + server-side usage summary.
- `PATCH /me` — Update displayName, bio, availabilityStatus, privacyPreferences, notificationPreferences.
- `GET /lookup?q=` — Search users by VMN ID, username, or display name.
- `GET /:vmnId` — View public profile.
- `POST /block/:vmnId` / `DELETE /block/:vmnId` — Block/unblock VMN user.
- `POST /report` — Submit abuse report to `AuditLog`.

### Contacts (`/api/contacts`)
- `GET /` — List contacts and pending requests.
- `POST /request` — Send contact request by VMN ID or username.
- `POST /:contactVmnId/respond` — Accept or reject incoming request.
- `PATCH /:contactVmnId` — Update nickname, favourite, mute, or group.
- `DELETE /:contactVmnId` — Remove contact.

### Calling, Usage & Recording Audit (`/api/calls`)
- `GET /history` — Call history for authenticated user.
- `GET /usage` — Daily/monthly outgoing starts, connected minutes, and next UTC reset timestamps.
- `GET /ice-config` — STUN and optional self-hosted coturn ICE servers.
- `POST /recording-audit` — Start/stop/delete consent-based local recording audit entry.
- `GET /recording-audit` — User's recording audit history.

### Offline-First Messaging (`/api/messages`)
- `GET /conversations` — Recent conversations with unread counts.
- `GET /conversations/:peerVmnId` — Message history for a 1:1 conversation.
- `POST /send` — Send/sync message with `messageId` deduplication and 1,000-message / 25 MB queue safeguards.
- `POST /ack` — Bulk mark messages `delivered` or `read`.

### Administration & Monitoring (`/api/admin` — `admin` role required)
- `GET /overview` — Real-time deployment mode, DB status, active sockets, active calls, usage totals, direct vs TURN counts, queue size, CPU/memory, notification failures.
- `GET /users` / `PATCH /users/:vmnId/suspend`
- `GET /devices` / `DELETE /devices/:sessionId`
- `GET /calls`, `GET /recordings`, `GET /audit-logs`
- `GET /config` / `PATCH /config`

---

## 3. Socket.IO Event Reference

Authenticated on handshake via `auth: { token }`.

- `presence:update` / `presence:list`
- `call:initiate` -> server validates privacy, blocklist, simultaneous call limit, and daily/monthly allowances -> emits `call:incoming` to callee + triggers Web Push / FCM
- `call:accept` -> emits `call:accepted` to caller and `call:accepted-elsewhere` to callee's other devices
- `call:reject` / `call:end` -> finalizes call, bills connected seconds only if `mediaVerified && duration >= 10s`
- `call:media-verified` -> transitions call to `connected` only after WebRTC ICE reaches `connected`/`completed`
- `call:reconnecting` -> ICE restart notification
- `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate` -> SDP/ICE relay only (media is P2P/TURN)
- `recording:consent-notify` -> notifies peer when local recording starts/stops
- `message:send`, `message:receive`, `message:sync`, `message:ack`, `message:status`

---

## 4. Native Android Calling, Bluetooth & Wi-Fi Direct Architecture

### Native Calling & Notifications (`VmnCallPlugin`, `VmnCallService`, `VmnIncomingCallActivity`, `VmnFirebaseMessagingService`)
- **Foreground**: Socket.IO `call:incoming` + `VmnCallPlugin.showIncomingCall` -> `CallStyle` notification + native `RingtoneManager` + `Vibrator`.
- **Background / Process Removed**: Backend sends high-priority FCM data payload (`VmnFirebaseMessagingService`) -> launches `CallStyle` notification with `FullScreenIntent` (`VmnIncomingCallActivity`).
- **Active Call**: `VmnCallService` foreground service (`phoneCall|microphone`) with ongoing notification & End Call action.
- **Known Android OS Limitations**:
  - **Force-stop**: Android blocks all background execution and FCM delivery after user force-stops the app until manually reopened.
  - **OEM Battery Savers / Doze / Denied Permissions**: Aggressive vendor battery optimization (Xiaomi MIUI, Oppo ColorOS, Vivo, Samsung) or denied `POST_NOTIFICATIONS` / `USE_FULL_SCREEN_INTENT` will suppress wake-up notifications.

### Bluetooth (`VmnBluetoothPlugin`)
- Uses native Android `BluetoothManager` / `BluetoothAdapter` + RFCOMM SPP sockets (`UUID 8a4d2c10-6b1a-4b88-9c33-112233445566`) for peer discovery and ACKed offline messaging.
- Direct offline Bluetooth voice calling (`startVoiceExperiment`) is **explicitly marked experimental/unverified** until tested on two physical Android devices; Wi-Fi Direct is recommended for offline voice.

### Wi-Fi Direct (`VmnWifiDirectPlugin`)
- Uses `WifiP2pManager` for peer discovery, group formation, Group Owner IP resolution, TCP socket messaging (port `8988`) with `ACK:<messageId>`, and experimental UDP PCM local voice (`AudioRecord` + `AudioTrack` on port `8989`).

---

## 5. Database Backup & Recovery

```powershell
# Backup local MongoDB Community database
mongodump --uri="mongodb://127.0.0.1:27017/vmn" --out="./backups/vmn-$(Get-Date -Format 'yyyyMMdd-HHmmss')"

# Restore
mongorestore --uri="mongodb://127.0.0.1:27017/vmn" "./backups/<backup-folder>/vmn"
```

---

## 6. Cost & Open-Source Licence Inventory (Strict ₹0)

| Component | Technology | Licence | Cost |
|---|---|---|---|
| Frontend | React 18, Vite, Lucide Icons, idb | MIT | ₹0 |
| Backend | Node.js, Express, Socket.IO, Mongoose, Zod, Argon2, web-push | MIT / Apache-2.0 | ₹0 |
| Database | MongoDB Community Edition | SSPL (Self-hosted) | ₹0 |
| STUN/TURN | Public STUN + Self-hosted coturn | BSD-3-Clause | ₹0 |
| Android | Capacitor 6 + Kotlin Native Modules | MIT / Apache-2.0 | ₹0 |
| Push | Self-hosted VAPID Web Push + Optional FCM Spark Tier | Free | ₹0 |

