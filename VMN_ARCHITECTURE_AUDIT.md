# VMN Architecture Audit

**Project**: Virtual Mesh Network (VMN / AirDial)  
**Audit Date**: 2026-12-15  
**Scope**: Frontend, Backend, Socket.IO Signaling, WebRTC Engine, IndexedDB, Android Native Plugins, Tests & Build Tooling

---

## 1. Executive Summary

VMN is a functional, zero-cost (`₹0`) multi-platform communication application (Web + Capacitor Android) with strong foundational engineering:
- **Backend**: Node.js + Express + TypeScript + MongoDB + Socket.IO with Argon2id auth, rotating refresh tokens (with reuse detection), rate limiting, consent-based recording audits, usage ledger, and group room signaling.
- **Frontend**: React 18.3.1 + Vite 6 + TypeScript 5.7 + IndexedDB (`idb`) + WebRTC (`RTCPeerConnection`) + Web Bluetooth / Capacitor bridges.
- **Android**: Capacitor 6.2.0 + Kotlin native plugins for incoming call `CallStyle` notifications (`VmnCallPlugin`, `VmnCallService`, `VmnIncomingCallActivity`), FCM (`VmnFirebaseMessagingService`), Bluetooth RFCOMM (`VmnBluetoothPlugin`), and Wi-Fi Direct (`VmnWifiDirectPlugin`).

### Critical Finding: Astryx Design System Compatibility
- **Current Frontend React**: `react@^18.3.1`, `react-dom@^18.3.1` (`frontend/package.json`).
- **Astryx Core (`@astryxdesign/core@0.7.25`)**: Requires `peerDependencies`:
  - `react >= 19.0.0`
  - `react-dom >= 19.0.0`
  - `@stylexjs/stylex ^0.19.0`
- **Impact**: Installing `@astryxdesign/core` directly on React 18 will cause peer dependency conflicts and potential runtime hooks/JSX incompatibilities. In addition, `motion@^14.14.0`, `@types/react@^18.3.18`, and `vitest` test utilities must be checked if upgrading to React 19.
- **Action Required**: **Approval needed** before upgrading `react` and `react-dom` from `18.3.1` to `19.x` (or alternatively adopting Astryx design tokens/CSS conventions without forcing a React 19 upgrade until approved).

---

## 2. Frontend Architecture Audit (`frontend/src/`)

| Area | Current Implementation | Status | Gaps / Technical Debt |
|---|---|---|---|
| **App Shell** | `App.tsx` (2,257 lines) | Working | Monolithic state & socket listeners in a single component; should be incrementally modularized without breaking existing flows. |
| **Theme & Styling** | `styles/theme.css` (847 lines) + Lucide + `motion` | Working | Custom CSS variables (`--bg`, `--surface`, `--primary`); not yet aligned with Astryx Design System tokens. |
| **Auth & Tokens** | `AuthScreen.tsx`, `services/api.ts` | Working | JWT access/refresh rotation and device ID persistence work well. |
| **1:1 WebRTC** | `services/webrtc.ts` (`VmnWebRtcEngine`) | Working | Supports `getUserMedia`, ICE restart on `disconnected`, `detectIceType()`, `switchCamera()` via `replaceTrack`, `toggleScreenShare()` via `getDisplayMedia`. **Missing**: live `pc.getStats()` network quality HUD, call hold/resume, call waiting, OS Picture-in-Picture (`requestPictureInPicture`), video quality/bitrate constraints selector. |
| **Call UI** | `components/CallOverlay.tsx` | Working | Has incoming/outgoing/connected states, mute, video toggle, camera switch, screen share, audio output (`setSinkId` where supported), minimize (CSS only), recording toggle. **Missing**: real OS PiP, speakerphone/Bluetooth routing feedback, hold/resume button, live network quality badge, transcription panel. |
| **Group Rooms** | `components/GroupRoomsPanel.tsx`, `services/groupRoomService.ts` | Working | P2P mesh up to 6 peers (`MAX_ROOM_PEERS = 6`), AES-GCM room key in URL `#key=`, encrypted group chat. **Missing**: active speaker detection, participant count/bitrate adaptation, meeting transcription & notes. |
| **Messaging** | `components/ChatPanel.tsx`, `services/offlineDb.ts` | Working | Offline-first IndexedDB (`vmn_offline_db`, 2,000-msg prune cap), voice notes, attachments, stickers, replies, forwarding, reactions, search, typing indicator, delivery/read receipts. **Missing**: edit message, delete for everyone, pinned messages, unread count badges per conversation polish. |
| **Offline Mesh** | `components/BluetoothDevicesPanel.tsx`, `services/bluetoothService.ts`, `bluetoothCrypto.ts`, `bluetoothFragmenter.ts` | Working | ECDH + commit/reveal handshake, CRC32 chunking + ACK. **Missing**: multi-hop store-and-forward TTL routing, expiring queued messages, automatic reconnect backoff UI. |
| **Recordings** | `services/recorder.ts` (`LocalCallRecorder`), `offlineDb.ts` | Working | Consent-based `MediaRecorder` + `AudioContext` stream mixing, stored locally in IndexedDB. **Missing**: unified Meeting Details view with transcript, notes, and shared files. |

---

## 3. Backend Architecture Audit (`backend/src/`)

| Area | Current Implementation | Status | Gaps / Technical Debt |
|---|---|---|---|
| **HTTP Server** | `server.ts`, `app.ts` | Working | `helmet`, `cors`, `compression`, `X-Request-Id` structured logging, `apiRateLimiter`. |
| **Auth & Sessions** | `routes/auth.ts`, `models/User.ts`, `models/Session.ts` | Working | Argon2id password hashing, `VMN-XXXX-XXXX` IDs, JWT + rotating refresh tokens with reuse detection, recovery codes, multi-device session revocation. |
| **Contacts & Invites** | `routes/contacts.ts`, `routes/invites.ts`, `routes/users.ts` | Working | Contact requests, blocklist, abuse reporting, search/lookup, invite tokens. |
| **Calls & Usage** | `routes/calls.ts`, `models/CallRecord.ts`, `models/UsageLedger.ts` | Working | History, usage limits, `ice-config`, `nearby-sync`, `recording-audit`, `voicemail-fallback` (OpenRing). **Missing**: Call transcription & meeting notes endpoints/models, call hold signaling state. |
| **Messages** | `routes/messages.ts`, `models/Message.ts` | Working | `messageId` deduplication, 1,000-msg / 25 MB queue safeguards, bulk `ack`, TTL `expiresAt` index. **Missing**: edit/delete-for-everyone/pin endpoints & socket events. |
| **Socket.IO** | `socket/signaling.ts`, `socket/groupRooms.ts` | Working | JWT handshake auth, presence, 1:1 call signaling (`call:initiate`, `call:accept`, `call:reject`, `call:media-verified`, `call:reconnecting`, `call:end`), WebRTC SDP/ICE relay, messaging, group rooms (max 6 peers). |
| **Push** | `services/notificationService.ts` | Working | Self-hosted VAPID Web Push + optional FCM Spark tier. |

---

## 4. Android Native Architecture Audit (`android/app/`)

- **SDK & Build**: `compileSdk 35`, `targetSdk 35`, `minSdk 26`, Java/Kotlin 17, Capacitor 6.2.0, `firebase-messaging:24.0.3`.
- **Permissions** (`AndroidManifest.xml`): `INTERNET`, `RECORD_AUDIO`, `CAMERA`, `MODIFY_AUDIO_SETTINGS`, `POST_NOTIFICATIONS`, `VIBRATE`, `WAKE_LOCK`, `FOREGROUND_SERVICE` (`phoneCall`, `microphone`, `connectedDevice`), `USE_FULL_SCREEN_INTENT`, Bluetooth (`BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT`, `BLUETOOTH_ADVERTISE`), Wi-Fi Direct (`NEARBY_WIFI_DEVICES`, `ACCESS_FINE_LOCATION`).
- **Plugins & Services**:
  - `VmnCallPlugin.kt` + `VmnCallService.kt` + `VmnIncomingCallActivity.kt`: `CallStyle` notifications, `FullScreenIntent`, ringtone/vibration, active call foreground service. **Gap**: No `AudioManager` speakerphone/Bluetooth SCO/`setCommunicationDevice` routing methods exposed to JS; no native Android PiP (`enterPictureInPictureMode`); no `MediaProjection` screen sharing.
  - `VmnBluetoothPlugin.kt` & `VmnWifiDirectPlugin.kt`: RFCOMM SPP & Wi-Fi P2P TCP/experimental UDP PCM voice.
  - `VmnFirebaseMessagingService.kt`: Wakes up incoming call UI from background.

---

## 5. Existing Tests & Build Status

- **Frontend**: `npm run typecheck` (`tsc --noEmit`) and `npm test` (`vitest run`: **12/12 tests passed**).
- **Backend**: `npm run typecheck` (`tsc --noEmit`) passed; `npm test` uses `node --test dist/tests/*.test.js` (requires `npm run build` first; uses `mongodb-memory-server`).

