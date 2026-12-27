# VMN Feature Compatibility Matrix

| Feature | Desktop Browsers (Chrome/Edge/Firefox) | Mobile Web (Chrome/Safari) | Android App (Capacitor 6 + Kotlin, API 26–35) | Notes / Fallback |
|---|---|---|---|---|
| **Astryx Core (`@astryxdesign/core`)** | Requires React 19+ | Requires React 19+ | Requires React 19+ | Current app uses React 18.3.1. Requires approval to upgrade React 18 -> 19, or use Astryx CSS tokens on React 18. |
| **1:1 Audio & Video WebRTC** | Supported | Supported | Supported (WebView WebRTC) | Uses STUN + optional self-hosted `coturn`. |
| **Camera Switching (Front/Rear)** | Supported (multi-cam) | Supported | Supported | `RTCRtpSender.replaceTrack`; stops old track first on Android WebView when hardware locks single camera. |
| **Audio Output / Speakerphone** | `setSinkId()` (Chrome/Edge); unsupported in Safari/Firefox | Limited by OS browser | **Needs Native `AudioManager` bridge** | Browser shows output selector when `setSinkId` exists; Android routes via `VmnCallPlugin` (`earpiece`/`speaker`/`bluetooth`). |
| **OS Picture-in-Picture (PiP)** | `requestPictureInPicture()` (Chrome/Edge/Safari); Firefox uses browser-level PiP | Limited (iOS Safari supports `<video>` PiP; Android Chrome supports PiP) | **Needs `supportsPictureInPicture` in `MainActivity.kt`** | Falls back to in-app minimized floating bar when OS PiP is unavailable. |
| **Screen Sharing** | `getDisplayMedia()` supported | Unsupported on most mobile browsers | **Requires `MediaProjection` + foreground service** | Gracefully disabled with clear message on unsupported mobile browsers. |
| **Local Call Recording** | `MediaRecorder` + `AudioContext` mix | Supported (Chrome Android); limited on iOS | Supported (WebView `MediaRecorder`) | Consent notification sent to peer (`recording:consent-notify`). Stored in IndexedDB. |
| **Offline Transcription (`whisper.cpp` / `sherpa-onnx` WASM)** | Supported (WebAssembly + Web Worker) | Supported on modern devices (RAM-dependent) | Supported (WASM or native JNI) | Model download (~40–75 MB quantized) cached in browser/app; falls back to post-call transcription on low-end devices. |
| **Bluetooth Offline Mesh** | Web Bluetooth (Chrome/Edge Desktop, limited) | Chrome Android (Web Bluetooth) | **Native `VmnBluetoothPlugin.kt` (RFCOMM SPP)** | Experimental offline voice; reliable ACKed encrypted messaging. |
| **Wi-Fi Direct Offline Mesh** | Not available in browsers | Not available in browsers | **Native `VmnWifiDirectPlugin.kt` (TCP 8988 / UDP 8989)** | Android-only offline transport. |
| **Push & Lock-Screen Calls** | Web Push (VAPID) | Web Push (Android Chrome; iOS 16.4+ PWA) | **FCM + `CallStyle` + `FullScreenIntent`** | Subject to Android OEM battery optimization and force-stop limits. |

