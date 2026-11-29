---
name: "SafeHome Design System"
description: "Modern, calm, and trustworthy residential gas and smoke safety monitoring system for mobile (390x844), inspired by Google Home, Nest, and Apple Home."
---

## Overview

SafeHome is a real-time residential gas and smoke monitoring app (ESP32 with MQ-2, MQ-5, and MQ-6 sensors) built for homeowners in Brazil. The interface balances calm everyday reassurance with unmistakable, glanceable emergency clarity. Inspired by Google Home, Nest, and Apple Home, it uses generous breathing room, softly shadowed elevated cards, large rounded corners, strong tabular sans-serif numerals, and a clear semantic status system centered around SafeHome Blue (`#2F6BFF`) and high-visibility safety states (Normal green, Warning amber, Critical red, Offline gray) across both Light and Dark modes.

## Colors

The palette anchors on SafeHome brand blue (`#2F6BFF`) for primary brand actions, active navigation, and interactive controls, paired with clean neutral surfaces and four unmistakable semantic state families: Normal (green), Warning (amber), Critical (red), and Offline (gray).

- **Brand Blue (`brand-blue`):** `#2F6BFF` used for brand accents, active states, and primary interactive highlights.
- **Semantic Status Colors:** State colors (`normal`, `warning`, `critical`, `offline`) are reserved strictly for live sensor status, badges, progress indicators, and emergency alerts—never decorative.
- **Light & Dark Surfaces:** Light mode uses crisp `#FAF8FF` / `#FFFFFF` tonal layers; Dark mode uses deep slate `#11131B` / `#191B24` neutrals (never pure `#000000`) to prevent text halation.

```yaml
colors:
  brand-blue: "#2F6BFF"
  on-brand-blue: "#060606"
  status-normal-dot: "#16A34A"
  status-warning-dot: "#D97706"
  status-critical-dot: "#DC2626"
  status-offline-dot: "#64748B"
  light:
    primary: "#0051DF"
    on-primary: "#FFFFFF"
    primary-container: "#2F6BFF"
    on-primary-container: "#060606"
    secondary: "#475B9C"
    on-secondary: "#FFFFFF"
    secondary-container: "#EFF0FF"
    on-secondary-container: "#142C6A"
    background: "#F5F7FB"
    on-background: "#191B24"
    surface: "#F5F7FB"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F0F3FA"
    surface-container: "#E8ECF5"
    surface-container-high: "#DFE4F0"
    surface-container-highest: "#D6DCEB"
    on-surface: "#191B24"
    on-surface-variant: "#434655"
    outline: "#737687"
    outline-variant: "#C3C5D8"
    normal: "#006E2D"
    on-normal: "#FFFFFF"
    normal-container: "#DCFCE7"
    on-normal-container: "#002109"
    warning: "#904D00"
    on-warning: "#FFFFFF"
    warning-container: "#FEF3C7"
    on-warning-container: "#2F1500"
    critical: "#BF0715"
    on-critical: "#FFFFFF"
    critical-container: "#FEE2E2"
    on-critical-container: "#410002"
    offline: "#475569"
    on-offline: "#FFFFFF"
    offline-container: "#E2E8F0"
    on-offline-container: "#0F172A"
  dark:
    primary: "#648AFF"
    on-primary: "#00174D"
    primary-container: "#2F6BFF"
    on-primary-container: "#060606"
    secondary: "#B5C4FF"
    on-secondary: "#142C6A"
    secondary-container: "#2E4382"
    on-secondary-container: "#EFF0FF"
    background: "#11131B"
    on-background: "#E1E1EE"
    surface: "#11131B"
    surface-container-lowest: "#0C0E16"
    surface-container-low: "#191B24"
    surface-container: "#1E212B"
    surface-container-high: "#282A33"
    surface-container-highest: "#32343E"
    on-surface: "#E1E1EE"
    on-surface-variant: "#C3C5D8"
    outline: "#8D90A1"
    outline-variant: "#434655"
    normal: "#43C265"
    on-normal: "#002109"
    normal-container: "#003914"
    on-normal-container: "#C5FFC8"
    warning: "#FA9129"
    on-warning: "#2F1500"
    warning-container: "#4D2600"
    on-warning-container: "#FFDCC3"
    critical: "#FF544A"
    on-critical: "#410002"
    critical-container: "#690005"
    on-critical-container: "#FFDAD6"
    offline: "#94A3B8"
    on-offline: "#0F172A"
    offline-container: "#1E293B"
    on-offline-container: "#E2E8F0"
```

## Typography

**Wix Madefor Display** brings geometric precision and strong, unmistakable numerals for sensor readings, countdowns, and status headers. **Instrument Sans** handles all interface copy, labels, and instructions with crisp legibility on mobile screens. **Red Hat Mono** formats device IDs (`esp32-1`), IP addresses (`http://192.168.0.10:3000`), and timestamps. All numeric metrics, readings, and timers use `tabular-nums`.

```yaml
typography:
  display-lg:
    fontFamily: "Wix Madefor Display"
    fontSize: 40px
    fontWeight: 700
    lineHeight: 46px
    letterSpacing: -0.75px
  display-lg-mobile:
    fontFamily: "Wix Madefor Display"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Wix Madefor Display"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg-mobile:
    fontFamily: "Wix Madefor Display"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Wix Madefor Display"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: -0.15px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "Red Hat Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

Mobile-first single-column layout designed for `390x844` viewports with generous breathing room (`20px` horizontal page margin, `16px` card gaps, `20px` internal card padding). Built on a 4px/8px grid so all stacked cards, chips, and bottom navigation items align cleanly.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 20px
  section: 24px
  page-margin: 20px
```

## Elevation & Depth

Cards sit on `surface-container-lowest` (Light) or `surface-container-low` (Dark) with soft, diffused ambient shadows (`0 4px 20px rgba(25, 27, 36, 0.05)` in light mode; subtle `1px` `outline-variant` tonal separation in dark mode) rather than heavy borders. The persistent 4-tab bottom navigation bar floats cleanly above the bottom edge with subtle elevation.

## Shapes

Generous, friendly residential-hardware curvature: `24px` (`xl`) for primary sensor cards and alert banners, `16px` (`lg`) for secondary rows and inputs, `12px` (`md`) for buttons, and `9999px` (`full`) for status pills, room chips, circular status rings, and progress bars.

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 16px
  lg: 20px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Calm, responsive transitions (`150ms ease-out` for chip selection, toggles, and button presses; `250ms cubic-bezier(0.2, 0, 0, 1)` for state transitions). No decorative looping animations except purposeful live indicators on active emergency states.

```yaml
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 250ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

- **Language & Tone:** 100% Brazilian Portuguese (`pt-BR`). Calm, clear, reassuring in normal states; direct, imperative, and action-oriented in critical emergencies.
- **Capitalisation:** Sentence case across all headings, chips, buttons, and labels ("Tudo normal", "Testar alarme", "Exigir PIN ao abrir").
- **Terminology:** Consistent domain terms: *Fumaça (MQ-2)*, *Gás natural (MQ-5)*, *GLP (MQ-6)*, *Normal*, *Atenção*, *Crítico*, *Sem conexão*.
- **Numbers & Relative Time:** Always use `tabular-nums`, space before units (`1180 / 1500`, `Atualizado há 3 s`, `12 s`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Toggle** → `@components/toggle.html` — `toggle-standard`, `toggle-label`, `toggle-description`
