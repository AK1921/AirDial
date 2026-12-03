# VMN Universal Bluetooth Architecture & Compatibility Matrix

## 1. Existing Codebase Audit Summary

- **Android Native (`VmnBluetoothPlugin.kt`)**: Previously only enumerated `bt.bondedDevices` (already-paired devices), had a minimal RFCOMM client `connectPeer` and `sendMessage`, and lacked runtime permissions, active Classic/BLE discovery, BLE advertising, GATT server/client, RFCOMM accept server, pairing/bonding, consent prompts, and E2EE.
- **Web Frontend (`capacitorBridge.ts` & `App.tsx`)**: `bluetoothBridge` previously called `navigator.bluetooth.requestDevice({ acceptAllDevices: true })`, connected GATT without discovering VMN characteristics, did not handle disconnections, and had no Desktop Native Bridge fallback for advertising. `App.tsx` only rendered a basic list without RSSI, device type, pairing state, consent modal, advertising toggle, or direct Bluetooth message routing.
- **Backend (`messages.ts`) & Offline DB (`offlineDb.ts`)**: `Message` schema and `POST /api/messages/send` already support `transport: 'bluetooth'` and deduplicate by `messageId`. `offlineDb.ts` already persists queued messages in IndexedDB and syncs on reconnect.

---

## 2. Platform Compatibility & Capability Matrix

| Capability | Chrome on Windows | Edge on Windows | Android Chrome | Native Android App (`org.vmn.mesh`) |
|---|---|---|---|---|
| **BLE Discovery (Scan)** | Supported via user-gesture picker (`requestDevice`) | Supported via user-gesture picker (`requestDevice`) | Supported via user-gesture picker (`requestDevice`) | Full background/active `BluetoothLeScanner` + RSSI |
| **BLE GATT Client (Connect & Exchange)** | Full (`BluetoothRemoteGATTServer`) | Full (`BluetoothRemoteGATTServer`) | Full (`BluetoothRemoteGATTServer`) | Full (`BluetoothGatt`) |
| **BLE Advertising (Peripheral)** | **Not Supported** by Web Bluetooth API | **Not Supported** by Web Bluetooth API | **Not Supported** by Web Bluetooth API | Full (`BluetoothLeAdvertiser` + Scan Response) |
| **BLE GATT Server** | **Not Supported** by Web Bluetooth API | **Not Supported** by Web Bluetooth API | **Not Supported** by Web Bluetooth API | Full (`BluetoothGattServer`) |
| **Bluetooth Classic Discovery & RFCOMM** | **Not Supported** in browser | **Not Supported** in browser | **Not Supported** in browser | Full (`startDiscovery` + RFCOMM Server/Client) |
| **OS-level Pairing (`createBond`)** | Handled by Windows OS during GATT/Classic pairing | Handled by Windows OS | Handled by Android OS | Programmatic `createBond()` + system pairing dialog |
| **Laptop-to-Laptop / Laptop Advertising** | Requires optional local **Desktop Native Bridge** (`ws://127.0.0.1:17420`) | Requires optional local **Desktop Native Bridge** (`ws://127.0.0.1:17420`) | Use Native Android APK | N/A (Android is native) |

### Adapter Requirements (Laptops)
- Requires **Bluetooth 4.0+ (BLE)** hardware with standard Windows 10/11 Microsoft Bluetooth Enumerator drivers for Web Bluetooth GATT.
- Classic-only Bluetooth 2.x/3.0 adapters cannot use Web Bluetooth APIs.

---

## 3. VMN Custom Bluetooth Protocol & Security

- **Primary Service UUID**: `8a4d2c10-6b1a-4b88-9c33-112233445566`
- **GATT Characteristics**:
  - `8a4d2c11-6b1a-4b88-9c33-112233445566` (**Handshake / Identity**, Read + Write): Exchanges `{ vmnId, username, displayName, deviceType, ecdhPublicKey, nonce, timestamp }`.
  - `8a4d2c12-6b1a-4b88-9c33-112233445566` (**Message TX**, Write / Write Without Response): Client writes chunked JSON/encrypted frames to Server.
  - `8a4d2c13-6b1a-4b88-9c33-112233445566` (**Message RX**, Notify): Server notifies Client with chunked JSON/encrypted frames and `ACK:<messageId>` confirmations.
- **BLE Advertisement Privacy**:
  - Advertises the VMN Service UUID and optional public `username` tag in Scan Response (using 16-bit Service Data UUID `0x2C10`).
  - **Never** modifies the phone's system Bluetooth name (`BluetoothAdapter.name`).
  - **Never** transmits passwords, JWTs, refresh tokens, or private keys in advertisements.
- **Zero-Trust Identity & E2EE**:
  1. Device names and BLE advertisements are treated as untrusted display hints only.
  2. Upon GATT or RFCOMM connection, both peers exchange ephemeral **ECDH P-256** public keys, 16-byte random nonces, and UTC timestamps (rejecting timestamps > 120s skewed or replayed nonces).
  3. Both peers derive a shared **AES-256-GCM** session key via HKDF-SHA256 (`salt = sorted(nonceA, nonceB)`, `info = "vmn-bt-v1"`).
  4. Both peers compute a **6-digit Short Authentication String (SAS)** from `SHA-256(sorted(pubA, pubB) || sorted(nonceA, nonceB))` and require explicit **User Consent** before marking the peer `authenticated`.
  5. All messages are encrypted with AES-256-GCM and only marked `delivered` after receiving an authenticated `ACK` frame for that `messageId`.

