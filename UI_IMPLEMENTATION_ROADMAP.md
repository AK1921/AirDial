# AirDial UI Implementation Roadmap

All stages preserve 100% of existing backend APIs, Socket.IO events, WebRTC signaling, IndexedDB sync, Bluetooth/Wi-Fi Direct plugins, and authentication.

- **Stage 1 — Global Theme, Astryx Tokens, Reusable Primitives & App Shell**:
  - Update `vmnTheme.ts` (`#7567F8` accent) & rebuild `vmn-midnight.css`.
  - Upgrade `theme.css` with Midnight Communication tokens + light mode + responsive breakpoints (`1920px` down to `360px`).
  - Create `frontend/src/components/ui/Primitives.tsx` (StatusPill, EmptyState, SkeletonRow, SectionHeader, AvatarBadge, ConfirmDialog).
  - Polish Sidebar & Topbar in `App.tsx` (consistent Lucide icons, active indicator, online/offline pill, theme switcher, profile menu).
- **Stage 2 — Landing Page, Auth & Dashboard**:
  - Upgrade `AuthScreen.tsx` with unified Midnight Communication styling, live audio-call preview card, and clear login/register/recover flows.
  - Upgrade Dashboard (`home` tab) with Welcome bar, real KPI grid, VMN Identity card (Copy + QR), Usage rings, Weekly Call Activity chart, and Recent Activity feed.
- **Stage 3 — Contacts, Dialer, Calls & Messaging**:
  - Polish Contacts, Dialer numeric keypad, Call History + `MeetingDetailsModal`, and `ChatPanel` bubbles/headers/actions.
- **Stage 4 — Audio Call, Video Call, PiP & Group Rooms**:
  - Upgrade `CallOverlay.tsx` with animated audio waveform, refined floating glass call toolbar, and responsive video/PiP framing.
  - Polish `GroupRoomsPanel.tsx` participant grid and room chat.
- **Stage 5 — Nearby, Recordings, Transcription, Settings & Admin**:
  - Polish `BluetoothDevicesPanel.tsx`, Recordings, Settings, and `AdminPortal.tsx`.
- **Stage 6 — Responsive, Accessibility & Performance Verification**:
  - Keyboard focus rings, `prefers-reduced-motion`, `tsc --noEmit`, `vitest run`, and `vite build`.

