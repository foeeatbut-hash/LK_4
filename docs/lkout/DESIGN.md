---
name: "VEZA LKOUT"
description: "Flux-inspired engineering workspace for HVAC (ОВиК) designers working with VEZA equipment, with full Light and Dark theme parity."
---

# DESIGN.md — VEZA LKOUT (Кабинет проектировщика ОВиК)

## 1. Product Identity & Aesthetic Direction
- **Product:** LKOUT (`veza.ru/cabinet`) — engineering web cabinet for HVAC (ОВиК) designers working with VEZA equipment.
- **Visual language:** Flux-inspired engineering workspace — calm, crisp, high-density clarity without visual noise. Borders (`1px solid var(--line)`) separate content; shadows are reserved strictly for floating overlays (popovers, modals, drawers).
- **Language:** Russian UI (`lang="ru"`). Engineering numbers always use `font-variant-numeric: tabular-nums` and monospace where precision matters.
- **Themes:** Full Light Theme and Dark Theme parity using green-tinted neutral surfaces (hue aligned to VEZA green, never cold blue-slate).

## 2. Color Tokens (Exact values from `apps/lkout/src/index.css`)

### Light Theme (`:root`)
| Token | Hex | Role |
|---|---|---|
| `--surface` | `#ffffff` | Primary workspace canvas, cards, inputs |
| `--side` | `#f5f8f6` | Secondary side panels, table headers, subtle chrome |
| `--desk` | `#eef3f0` | App background / outer frame |
| `--hover` | `#edf3ef` | Hover state for rows, menu items, ghost buttons |
| `--sel` | `#e2ece6` | Active/selected row or tab background |
| `--line` | `#dce5df` | Default 1px structural divider |
| `--line-2` | `#c5d3ca` | Strong border (inputs, controls, scrollbar thumb) |
| `--text` | `#102119` | Primary text |
| `--text-2` | `#4b5e54` | Secondary text, labels, metadata |
| `--text-3` | `#6c7f75` | Placeholders, muted hints, timestamps |
| `--accent` | `#2b7a34` | VEZA Brand Primary (5.3:1 contrast with white) |
| `--accent-hover` | `#23652b` | Primary hover |
| `--accent-on` | `#ffffff` | Text on primary accent |
| `--accent-text` | `#22642a` | Accent text on light surfaces |
| `--accent-soft` | `#e9f5ec` | Soft accent badge / active pill fill |

### Dark Theme (`:root[data-theme="dark"]`)
| Token | Hex | Role |
|---|---|---|
| `--surface` | `#141b17` | Primary workspace canvas |
| `--side` | `#101613` | Secondary panels, chrome |
| `--desk` | `#0b100d` | Outer background |
| `--hover` | `#1b2520` | Hover state |
| `--sel` | `#223028` | Selected state |
| `--line` | `#25332b` | Default 1px divider |
| `--line-2` | `#33453b` | Strong border |
| `--text` | `#e7efe9` | Primary text |
| `--text-2` | `#a5b8ad` | Secondary text |
| `--text-3` | `#7d9286` | Placeholders, muted hints |
| `--accent` | `#6cc274` | Brand accent (dark mode) |
| `--accent-hover` | `#7fd086` | Accent hover |
| `--accent-on` | `#0c170f` | Text on accent |
| `--accent-text` | `#7fd086` | Accent text |
| `--accent-soft` | `#1a2d1f` | Soft accent surface |

### Semantic Status Tokens (Light / Dark)
- **Success / Verified / Ready (`--green`):** `#2b7a34` (`soft: #e9f5ec`, `text: #1f5c26`) / Dark: `#6cc274` (`soft: #1a2d1f`, `text: #89d890`)
- **Warning / Needs Attention / Pending (`--amber`):** `#b4690e` (`soft: #fef5e7`, `text: #8c4f07`) / Dark: `#e2a246` (`soft: #2c2214`, `text: #f0bc6b`)
- **Info / In Progress at VEZA (`--sky`):** `#1d6fa5` (`soft: #eaf4fc`, `text: #145580`) / Dark: `#5cb0e5` (`soft: #142533`, `text: #80c6f2`)
- **Error / Rejected / Overdue SLA (`--rose`):** `#c4314b` (`soft: #fdecef`, `text: #9d2038`) / Dark: `#e56b7f` (`soft: #31171c`, `text: #f393a3`)

```yaml
colors:
  light:
    surface: "#ffffff"
    on-surface: "#102119"
    side: "#f5f8f6"
    desk: "#eef3f0"
    hover: "#edf3ef"
    sel: "#e2ece6"
    line: "#dce5df"
    line-2: "#c5d3ca"
    text: "#102119"
    text-2: "#4b5e54"
    text-3: "#6c7f75"
    primary: "#2b7a34"
    on-primary: "#ffffff"
    accent: "#2b7a34"
    on-accent: "#ffffff"
    accent-hover: "#23652b"
    accent-text: "#22642a"
    accent-soft: "#e9f5ec"
    green: "#2b7a34"
    green-soft: "#e9f5ec"
    green-text: "#1f5c26"
    amber: "#b4690e"
    amber-soft: "#fef5e7"
    amber-text: "#8c4f07"
    sky: "#1d6fa5"
    sky-soft: "#eaf4fc"
    sky-text: "#145580"
    rose: "#c4314b"
    rose-soft: "#fdecef"
    rose-text: "#9d2038"
  dark:
    surface: "#141b17"
    on-surface: "#e7efe9"
    side: "#101613"
    desk: "#0b100d"
    hover: "#1b2520"
    sel: "#223028"
    line: "#25332b"
    line-2: "#33453b"
    text: "#e7efe9"
    text-2: "#a5b8ad"
    text-3: "#7d9286"
    primary: "#6cc274"
    on-primary: "#0c170f"
    accent: "#6cc274"
    on-accent: "#0c170f"
    accent-hover: "#7fd086"
    accent-text: "#7fd086"
    accent-soft: "#1a2d1f"
    green: "#6cc274"
    green-soft: "#1a2d1f"
    green-text: "#89d890"
    amber: "#e2a246"
    amber-soft: "#2c2214"
    amber-text: "#f0bc6b"
    sky: "#5cb0e5"
    sky-soft: "#142533"
    sky-text: "#80c6f2"
    rose: "#e56b7f"
    rose-soft: "#31171c"
    rose-text: "#f393a3"
```

## 3. Typography
- **Primary UI Font:** `Manrope`, `-apple-system`, `BlinkMacSystemFont`, `'Segoe UI'`, `sans-serif`.
- **Technical / Numeric Font:** `JetBrains Mono`, `ui-monospace`, `monospace` (`.font-mono-tech`, always paired with `tabular-nums`).
- **Scale & Hierarchy:**
  - `15px` (Semibold 600, `line-height: 20px`) — Section page title.
  - `13px` (Regular 400 / Medium 500, `line-height: 20px`) — Core workspace body, tables, controls.
  - `12px` (Regular 400 / Medium 500, `line-height: 16px`) — Field labels, table headers, secondary metadata, badges.
  - `11px` (Semibold 600) — Strictly for compact counters, keyboard shortcut chips (`Ctrl+K`), and divider ratio pill (`60 / 40`).
- **Rules:** Avoid heavy `700`/`800` bold walls; never use ALL-CAPS with wide tracking for Russian labels; keep numbers right-aligned in engineering tables.

```yaml
typography:
  title-section:
    fontFamily: "Manrope"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
  title-brand:
    fontFamily: "Manrope"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
  body-md:
    fontFamily: "Manrope"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
  body-strong:
    fontFamily: "Manrope"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 20px
  label-md:
    fontFamily: "Manrope"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 20px
  label-sm:
    fontFamily: "Manrope"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
  caption-xs:
    fontFamily: "Manrope"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 20px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
  mono-xs:
    fontFamily: "JetBrains Mono"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
```

## 4. Layout, Geometry, Elevation & Motion
- **Border Radius:**
  - `4px` — Badges, status pills, kbd chips.
  - `6px` — Buttons, inputs, selects, tabs.
  - `8px` — Dropdown menus, popovers, drop-zones.
  - `12px` — Modals, drawers, floating windows.
  - **Do not use** `16px–24px` pill/candy cards inside dense engineering screens.
- **Elevation:**
  - Content panes & cards: `0` shadow, `1px solid var(--line)` border.
  - Floating popovers (`--shadow-pop`): `0 16px 40px -12px rgba(12, 36, 25, 0.22), 0 0 0 1px rgba(12, 36, 25, 0.08)` (dark: `rgba(0,0,0,0.65)`).
  - Windows / Modals (`--shadow-win`): `0 12px 36px -10px rgba(12, 36, 25, 0.16), 0 0 0 1px rgba(12, 36, 25, 0.06)` (dark: `rgba(0,0,0,0.55)`).
- **Controls & Feedback:**
  - One primary filled button (`--accent`) per toolbar/header; all secondary actions are neutral bordered or ghost buttons.
  - Active press feedback: `transform: scale(0.985)` (`60ms`); hover/border transitions: `140ms cubic-bezier(0.2, 0, 0, 1)`.
  - Focus ring: `border-color: var(--accent)` + `0 0 0 3px color-mix(in oklab, var(--accent) 22%, transparent)`. Invalid fields use `--rose`.
  - Numeric inputs hide browser spin arrows (`appearance: textfield`).
  - Thin engineering scrollbars (`6px`, `--line-2`).
- **Responsive Breakpoints (All screens must be designed for all 4 widths × 2 themes):**
  - `1440px` — Wide desktop (dual-pane split workspace active).
  - `1100px` — Compact desktop (toolbars wrap gracefully, split panes min `360px` each).
  - `720px` — Tablet (single pane, compact top bar).
  - `400px` — Mobile (hamburger/drawer or bottom nav for 7 primary sections, stacked cards).

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  topbar-h: 48px
  tabstrip-h: 36px
  panehead-h: 44px

rounded:
  sm: 4px
  DEFAULT: 6px
  md: 8px
  lg: 12px
  full: 9999px

motion:
  state-change:
    duration: 140ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  press:
    duration: 60ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
## 10. Утверждённые расширения архитектуры UI (Поставка G, 09.12.2026)
- **Точка входа с сайта ВЕЗА (`0a_portal` → `0b_login` → Кабинет):** вкладка «Личный кабинет» в верхнем меню сайта `veza.ru` открывает обзорную страницу с 4 шагами работы и главной кнопкой «Перейти в личный кабинет» → экран ввода логина и пароля (или активации приглашения).
- **Полноэкранный подраздел «Заявки → Новая заявка» (`7a_new_request`):** вместо тесной модалки — полноценная страница с хлебной крошкой `← Все заявки`, 3 способами заполнения (*Из систем проекта* / *Быстрая заявка файлом* / *Вручную по параметрам*), единым блоком прикрепления файлов («С компьютера» + «Из файлов проекта») и правой липкой сводкой SLA и лимита позиций.
- **Виртуальный диск проекта и «Мои файлы» (`10_files`):** 3-панельное хранилище внутри каждого проекта (`01 Исходные данные` … `06 Переписка и вложения`) и в профиле («Мои файлы» по всем проектам) с хранением всех ревизий (`ред. 1`, `ред. 2`, `актуальная`).
- **Прикрепление файлов в мессенджере (`8_messages`):** меню скрепки с двумя источниками («С компьютера» / «Из файлов проекта») и авто-сохранением вложений в папку `06 Переписка и вложения`.
- **Иконки в коде React:** при переносе HTML-макетов Stitch в `apps/lkout/src/` все `Material Symbols Outlined` заменяются на `lucide-react` для 100 % офлайн-работы PWA.
