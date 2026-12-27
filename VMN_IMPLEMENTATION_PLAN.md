# VMN Implementation Plan

All work will proceed in small, independently testable phases without breaking existing authentication, VMN IDs, Socket.IO contracts, WebRTC signaling, or Bluetooth/Wi-Fi Direct plugins.

---

## Phase 1: Audit, Astryx Setup & App Shell (Current Gate)
1. **Completed**: Full architecture audit (`VMN_ARCHITECTURE_AUDIT.md`) and feature compatibility matrix (`VMN_FEATURE_COMPATIBILITY.md`).
2. **Decision Gate — Astryx Design System**:
   - `@astryxdesign/core@0.7.25` requires `react >= 19.0.0`.
   - **Option A (Recommended)**: Upgrade `frontend` from `react@^18.3.1` to `react@^19.0.0`, initialize `npx @astryxdesign/cli init`, install `@astryxdesign/core`, and verify all 12 Vitest tests + `tsc` + `vite build`.
   - **Option B (Fallback if React 18 must stay)**: Keep React 18.3.1 and adopt Astryx design tokens (deep midnight navy surfaces, electric violet/blue accents, typography, spacing, restrained shadows) in `theme.css` without `@astryxdesign/core`.
   - **Action**: Wait for user approval on Option A vs Option B before modifying `react` or running `npx @astryxdesign/cli init`.
3. **App Shell Polish**: Align dark/light theme tokens, responsive navigation, and loading/error/connection states.

---

## Phase 2: Complete Audio Call Experience
1. **Real-Time Network Quality HUD**: Poll `pc.getStats()` every 2s in `VmnWebRtcEngine` to compute RTT, packet loss %, jitter, and ICE type (`direct` vs `turn`).
2. **Call Hold & Resume**: Add `call:hold` / `call:resume` Socket.IO events (additive, backward-compatible) that disable local audio/video tracks and show a "On Hold" banner on both sides.
3. **Call Waiting**: Handle a second `call:incoming` while already in an active call with an inline "Hold & Accept" / "Decline" prompt.
4. **Android Native Audio Routing (`VmnCallPlugin.kt`)**:
   - Add `setAudioRoute(route: 'earpiece' | 'speaker' | 'bluetooth')` and `getAvailableAudioRoutes()` using `AudioManager.setCommunicationDevice` (API 31+) and `isSpeakerphoneOn` / `startBluetoothSco` fallback (API 26–30).
   - Expose via `capacitorBridge.ts` and wire into `CallOverlay.tsx`.

---

## Phase 3: Video Call, Picture-in-Picture & Screen Sharing
1. **Video Call UI**:
   - Responsive portrait/landscape layout, movable local PiP preview, full-screen toggle, video quality preset (`auto`, `720p`, `360p` via `RTCRtpSender.setParameters`), and clear camera permission error recovery.
2. **OS Picture-in-Picture (PiP)**:
   - **Browser**: `videoElement.requestPictureInPicture()` + `enterpictureinpicture` / `leavepictureinpicture` lifecycle listeners so the call continues while browsing other tabs.
   - **Android**: Add `supportsPip` + `enterPip()` in `MainActivity.kt` / `VmnCallPlugin.kt` (`android:supportsPictureInPicture="true"` in `AndroidManifest.xml`, `PictureInPictureParams.Builder`) with graceful fallback on unsupported devices.
3. **Screen Sharing**:
   - **Browser/Desktop**: Harden `toggleScreenShare()` in `VmnWebRtcEngine` with audio-track option and clean restoration of the camera track on `onended`.
   - **Android**: Investigate `MediaProjection` foreground service (`foregroundServiceType="mediaProjection"`), document OS consent dialog flow, and implement or gate cleanly if WebView capture constraints apply.

---

## Phase 4: Local Call & Meeting Transcription + Meeting Details
1. **Consent-Based Local Transcription (₹0, No Cloud Upload)**:
   - Notify all participants via `transcription:consent-notify` before starting.
   - **Browser**: Integrate `@huggingface/transformers` / `whisper.cpp` WASM or `sherpa-onnx` WASM (all local in-browser, zero external audio upload) with Web Speech API fallback only if explicitly opted-in, or post-call local WASM transcription of the recorded `Blob` when real-time CPU load is high.
   - **Storage & Export**: Store transcript segments (`speakerLabel`, `timestamp`, `text`, `callId`/`roomId`) in IndexedDB + optional encrypted/authorized backend `Transcript` model; support search, copy, delete, TXT/PDF export, and optional local summarization.
2. **Meeting Details & Notes**:
   - Upgrade Call History (`Calls` tab) with a dedicated **Meeting Details** view containing: Overview, Participants, Transcript, Notes, Recording, and Shared Files.

---

## Phase 5: Advanced Messaging, Offline Mesh & Push Notifications
1. **Advanced Messaging**: Add message editing (`message:edit`), delete for everyone (`message:delete`), pinned messages (`message:pin`), and unread count polish while preserving existing `Message` schema and `message:send` / `message:sync` contracts.
2. **Offline Mesh**: Add store-and-forward TTL hop metadata, automatic reconnect backoff, duplicate packet cache, and expiring queued messages in `bluetoothService.ts` and `VmnWifiDirectPlugin.kt`; evaluate Google Nearby Connections as an optional Android transport.
3. **Push Notifications**: Verify FCM wake-up payloads for incoming/missed calls, new messages, group invites, and friend requests.

---

## Phase 6: Security Audit, Performance & Final Validation
1. Security review of JWT, refresh rotation, Socket.IO auth, E2EE, recording/transcription consent, and rate limiting.
2. Add regression tests for all new backend routes, Socket.IO events, and frontend services.
3. Run full `tsc --noEmit`, `vitest`, `node --test`, `vite build`, and Android Gradle build validation (`assembleDebug`).

