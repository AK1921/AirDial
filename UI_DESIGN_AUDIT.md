# AirDial / VMN — UI Design Audit

**Date**: 2026-12-15  
**Scope**: Complete frontend UI/UX audit (`frontend/src/`) before executing the cohesive Midnight Communication redesign.

---

## 1. Current Stack & Constraints
- **React**: `^19.3.1` + `react-dom` `^19.3.1`
- **Design System**: `@astryxdesign/core` (`^0.7.25`) + `@astryxdesign/cli` (`^0.7.25`)
- **Icons**: `lucide-react` (`^0.474.0`)
- **Animations**: `motion` (`^14.14.0`)
- **Styling**: Plain CSS variables (`frontend/src/styles/theme.css`) + Astryx compiled theme (`frontend/src/theme/vmn-midnight.css`)
- **Build & Test**: Vite 6, TypeScript 5.7, Vitest 3, Capacitor 6

---

## 2. Current UI Strengths
- Functional multi-tab shell (`home`, `contacts`, `dialer`, `calls`, `messages`, `rooms`, `nearby`, `recordings`, `notifications`, `settings`, `admin`).
- Custom motion primitives (`AuroraBackground`, `AnimatedTabPanel`, `Tilt3DCard`, `SpotlightCard`, `ShinyText`).
- Real working features across WebRTC calls, Group Rooms, Offline-first Chat, Bluetooth/Wi-Fi Direct, Recording, Transcription, and Admin.

---

## 3. UI/UX Gaps & Visual Debt
1. **Astryx Integration Depth**: `@astryxdesign/core` is installed and `<Theme>` wraps `App.tsx`, but `vmnTheme.ts` and `theme.css` are not yet aligned to the refined Midnight Communication palette (`#0B1020`, `#111A2D`, `#172238`, `#1D2A43`, `#7567F8`, `#3D9EFF`).
2. **Inconsistent Component Primitives**: Buttons, inputs, badges, empty states, skeletons, and status pills use ad-hoc inline styles across `App.tsx`, `AuthScreen.tsx`, `CallOverlay.tsx`, and panels instead of shared UI primitives.
3. **App Shell & Topbar**: Topbar lacks a clean breadcrumb/title hierarchy, global quick-search/command trigger, and unified user profile/status pill.
4. **Landing & Auth Cohesion**: `AuthScreen.tsx` needs tighter alignment with the Midnight Communication surface hierarchy, clear audio-call preview card, and unified dark/light theming.
5. **Dashboard Proportions**: Needs structured KPI cards, clean VMN identity card with QR/Copy, balanced Usage & Weekly Activity chart cards, and real Recent Activity feed without oversized empty areas.
6. **Audio/Video Call Overlay**: Needs a refined floating glass toolbar, animated audio waveform for audio calls, smooth control transitions, and cleaner responsive video PiP framing.
7. **Responsive Breakpoints**: Must be audited across `1920px`, `1440px`, `1024px`, `768px`, `390px`, and `360px` to guarantee zero horizontal overflow or clipped controls.

