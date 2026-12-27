# AirDial release audit

21 December 2026 · Local working tree · Windows and Chromium

AirDial uses an AirDial ID for personal calls and chat. The React and Vite client talks to Express and Socket.IO for accounts, contacts, call signaling and message delivery. MongoDB stores server records. WebRTC carries live media. IndexedDB stores local content and queued messages. Capacitor and Kotlin supply Android features, including nearby communication and incoming call handling.

## Release assessment

The web build is suitable for local evaluation. A public release still needs a real network call test, device testing and a review of recording and shared-device behavior. No production services or accounts were used.

Both TypeScript builds passed. All 16 frontend tests and 10 backend integration tests passed. The backend suite ran against disposable MongoDB 7.0.24 and 4.2.24 instances. Astryx reported 13 passes, two warnings and zero failures.

Preview the [desktop login](airdial-preview/login1440.png), [mobile login](airdial-preview/login360.png), [desktop dashboard](airdial-preview/home1440.png), [mobile dashboard](airdial-preview/home360.png) and [light theme](airdial-preview/light.png). All screenshots use a temporary account.

| Area | Evidence | Remaining checks |
| --- | --- | --- |
| Authentication | Created a new account, signed out from Admin, reset its password with a recovery code and signed in to Home. Backend tests cover token rotation and admin access. | The first account becomes admin. Provision it before exposing registration. |
| Contacts and invites | Backend tests cover contact requests, directory flags, access rules and invites. Browser dialer lookup resolved a second account. | QR scanning and deep links on devices. |
| Direct messaging | Two Chromium sessions exchanged text. Backend tests cover duplicate handling and acknowledgements. An injected queue entry belonging to a different sender produced zero send attempts after login. | Offline retry across a real network outage, voice notes, files, replies, edits and reactions. |
| Voice and video | Both test peers received inbound audio and video bytes with simulated devices. Mute, unmute, hold, resume and hangup were exercised. The sender track was disabled on hold. | Default sandbox calls stalled while connecting. Successful runs used local candidates with Chromium mDNS masking disabled for the test only. Test across independent networks with a configured TURN relay. |
| Call history and usage | Browser history populated after hangup. Integration tests cover usage limits, media verification and nearby call deduplication. | Validate long calls, reconnects, camera switching, screen sharing, file transfer and picture-in-picture on devices. |
| Recordings, transcripts and notes | Recording indicators appeared on both peers. Integration tests cover note access and transcript deletion. Frontend tests cover summary generation. | Verify saved media playback, storage limits, exports and speech recognition. |
| Rooms | Created a room, joined by invite link from a second session, observed live video on both sides, delivered a group message and left. Group encryption round trip passed in tests. | Three or more peers, reconnection and cross-network behavior. |
| Nearby | Browser capability checks and simulated transport tests passed. | Physical Android Bluetooth, Wi-Fi Direct, permissions, background service and range. |
| Notifications and voicemail | The browser showed a denied push permission state. OpenRing voicemail is feature gated. | Closed-tab web push, Android FCM and OpenRing delivery require configured services. |
| Settings and admin | Opened both pages and switched theme. Admin authorization was tested through the API. | Destructive administration and native audio settings were left untouched. |

## Design and changes

The existing Midnight palette uses navy surfaces, violet actions and blue accents. Dark remains the default. The light option remains available. The full-screen call view stays dark for contrast.

- Replaced the marketing-heavy sign-in panel with a labeled example call and a responsive account form. Labels now connect to their fields.
- Added ID copying, useful empty states and local calendar dates for call activity. Empty weeks show a message instead of bars.
- Improved mobile navigation, chat timestamps, composer space, video preview sizing and access to call controls.
- Reset the active screen and transient account data at sign-out. Guarded against a late account refresh and scoped outgoing retries to the signed-in sender. Retries retain attachment and reply data.
- Fixed the nullable configuration upsert that prevented backend compilation.
- Enabled AndroidX and corrected the Bluetooth GATT descriptor callback type. If Capacitor has not already staged the app, Gradle copies the current Vite build to the generated Android assets directory.

Chromium checks covered sign-in and Home at widths of 360, 390, 768, 1024, 1440 and 1920 CSS pixels. Navigation checks covered all eleven tabs at 1280 and 360. The checks measured visible controls and panels and sampled screenshots. They do not cover every dialog, device, font scale or populated state.

## Important remaining risks

1. **Recording behavior.** A fresh browser defaults to auto-record on answer. The client starts capture and sends a peer notification after the audit request. This is different from asking the peer to approve first. The existing default was retained. Review the intended consent workflow before release.
2. **Shared browser storage.** Recording and notification reads in `frontend/src/services/offlineDb.ts` are device-wide. Signing out clears the view but keeps local history. Avoid sharing a browser profile across users until these stores have account ownership and a migration for older records.
3. **Message privacy.** The ordinary internet text path places trimmed text in a field named `encryptedPayload`. Do not describe all direct messages as end-to-end encrypted. Group and nearby tests cover separate paths.
4. **Delivery size.** Vite warns about a roughly 967 kB main JavaScript chunk before gzip. Consider lazy loading admin and infrequently used panels. Astryx checks report warnings about theme package management and CLI resolution. The app uses its existing custom theme.

## Repeating the automated checks

Run `npm.cmd run build` and then `npm.cmd test` inside each of `backend` and `frontend`. Backend tests start a disposable MongoDB instance. With a cached binary, set `MONGOMS_SYSTEM_BINARY` to its full local path. In `frontend`, run `npx.cmd astryx doctor --built dist` after the build. Browser checks used the production frontend assets, a temporary local backend and an isolated MongoDB database.

### Android

The debug APK built successfully. Archive inspection confirmed the current HTML, JavaScript, stylesheet, icon and service worker are packaged under `assets/public`. The compiler reported deprecations for the speakerphone getter and phone call status icon.

The checkout lacks a Gradle wrapper. The audit used installed Gradle 8.9, JDK 17 and Android SDK 35. The Android Gradle plugin warns that version 8.5.2 was tested through SDK 34. To build with the standalone fallback, build the frontend first and run `gradle assembleDebug` in `android`. For physical-device testing, supply reachable HTTPS backend URLs in `VITE_API_URL` and `VITE_SOCKET_URL` when building the frontend. The local web build uses same-origin URLs and has no remote backend configured. No physical device was tested.
