# AirDial Design System (`vmn-midnight`)

**Visual Direction**: Linear's precision + Discord's communication clarity + macOS frosted surfaces.

---

## 1. Color Tokens

### Dark Mode (Midnight Communication — Default)
| Token | Value | Role |
|---|---|---|
| `--bg` | `#0B1020` | Primary app canvas |
| `--sidebar-bg` | `#111A2D` | Navigation sidebar |
| `--surface` | `#172238` | Cards, panels, inputs |
| `--surface-alt` | `#1D2A43` | Elevated surfaces, hover states |
| `--primary` | `#7567F8` | Primary CTA, active nav, focus ring |
| `--primary-hover` | `#897DFA` | Primary hover |
| `--secondary` | `#3D9EFF` | Secondary accent, links, gradients |
| `--success` | `#19C58B` | Online, connected, verified |
| `--warning` | `#E8AD55` | Reconnecting, hold, queued |
| `--danger` | `#F06478` | End call, destructive, errors |
| `--text` | `#F4F6FF` | Primary text |
| `--text-muted` | `#A5B0C5` | Secondary / helper text |
| `--border` | `rgba(148, 163, 184, 0.14)` | Subtle blue-gray hairlines |

### Light Mode
| Token | Value | Role |
|---|---|---|
| `--bg` | `#F4F6FB` | Primary light canvas |
| `--sidebar-bg` | `#FFFFFF` | Sidebar |
| `--surface` | `#FFFFFF` | Cards & panels |
| `--surface-alt` | `#EEF2F9` | Elevated / muted surface |
| `--primary` | `#6355EB` | Primary accent |
| `--secondary` | `#2563EB` | Secondary accent |
| `--text` | `#0F172A` | Primary text |
| `--text-muted` | `#52607A` | Secondary text |
| `--border` | `rgba(15, 23, 42, 0.10)` | Hairline borders |

---

## 2. Typography, Spacing, Radius & Elevation
- **Font Stack**: `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`
- **Spacing Scale**: `4px`, `8px`, `12px`, `16px`, `20px`, `24px`, `32px`
- **Radii**: `--radius-sm: 8px`, `--radius-md: 12px`, `--radius-lg: 16px`, `--radius-full: 9999px`
- **Shadows**: Restrained layered shadows + `1px solid var(--border)` surface separation
- **Icons**: `lucide-react` (`14px` inline, `16px` buttons, `18px` sidebar nav, `20px` headers). No emoji as UI icons.
- **Motion**: `150ms–220ms` cubic-bezier transitions; respects `prefers-reduced-motion`.

