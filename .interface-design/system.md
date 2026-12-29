# 慧听禽语 (HuiTing QinYu) — Unified Interface Design System

> **Theme**: Natural Ecology × Artificial Intelligence × Life Sciences × Precision Acoustics  
> **Standard**: Commercial-grade Bio-Acoustic Diagnostic Workbench (inspired by Apple, Linear, Vercel, ElevenLabs, Merlin Bird ID, BirdNET, iNaturalist, Stripe)

---

## 1. Product Positioning & 3-Second Comprehension

- **What it is**: 家禽呼吸健康声学监测与早期预警平台（基于真实 4 阶段声学降噪 + 13 维 MFCC + `rf_final` 100 棵树随机森林模型）。
- **Core Pipeline (4 Roles, Closed Loop)**:
  1. **01 采音与体检** — 44.1 kHz 单声道 WAV 采集/导入、波形体检与鸡舍环境登记。
  2. **02 降噪与切片** — 二阶带通 → 四阶带阻 → 维纳滤波 → 谱减法 + 双门限端点检测。
  3. **03 特征与分类** — 13 维 MFCC 均值提取与 `rf_final` 随机森林独立推理（不覆盖模型结论）。
  4. **04 预警与闭环** — 单次录音独立分区定位、高危阈值控制、巡检报告与 1 号原声听音复核。
- **Projection & Competition Readiness**: Bright, high-contrast `#F7F9F6` warm natural canvas with `#17251F` deep ink so waveforms, spectrograms, isometric barn zones, and KPIs stay razor-sharp on bright venue projectors as well as laptops and phones.

---

## 2. Color System (CSS Custom Properties)

| Token | Value | Role & Contrast |
| --- | --- | --- |
| `--brand` | `#175C46` | Primary brand action, active state, primary waveform/chart series (contrast > 7.8:1 with white) |
| `--brand-hover` | `#124A38` | Primary button hover |
| `--brand-sec` | `#34866C` | Secondary natural teal-green accent, active indicators |
| `--brand-soft` | `#EBF4F0` | Active navigation pill, subtle brand highlight tint |
| `--brand-border` | `#B8D5C9` | Brand-tinted interactive borders |
| `--bg` | `#F7F9F6` | Page canvas & sidebar rail (unified calm surface) |
| `--surface` | `#FFFFFF` | Primary cards, modals, drawers, instrument panels |
| `--surface-subtle` | `#F1F5F2` | Segmented tracks, table headers, metric wells |
| `--surface-hover` | `#E8EFEA` | Quiet hover surface |
| `--ink` | `#17251F` | Primary headings, numbers, high-emphasis labels (contrast > 14:1 on white) |
| `--ink-2` | `#3F5149` | Standard body text, table cells (contrast > 7.5:1) |
| `--ink-muted` | `#60716A` | Secondary captions, timestamps, unit labels (contrast > 4.9:1) |
| `--border` | `#E2E9E5` | Default 1px hairline structural divider |
| `--border-strong` | `#CBD6D0` | Form inputs, secondary button borders |
| `--ok` / `--ok-bg` | `#15803D` / `#ECFDF3` | Verified pass, healthy state, non-cough |
| `--warn` / `--warn-bg` | `#B45309` / `#FFFBEB` | Attention, pending handoff, actual/threshold reference |
| `--danger` / `--danger-bg` | `#B91C1C` / `#FEF2F2` | High-risk alert, suspected cough, error state |

### Color Discipline
- **No** large saturated gradients, neon glows, or purple/cyan "AI template" palettes.
- **No** per-card rainbow icon boxes; icons inherit muted ink or brand green.
- Semantic alert colors appear **only** when backed by real pipeline state or `rf_final` output.

---

## 3. Typography & Hierarchy

- **Primary Sans**: `'Inter', 'PingFang SC', 'Microsoft YaHei', -apple-system, BlinkMacSystemFont, sans-serif`
- **Technical Mono**: `'Fira Code', 'JetBrains Mono', ui-monospace, Consolas, monospace`
- **Numeric Discipline**: `font-variant-numeric: tabular-nums` on all clocks, durations, sample rates, counts, confidence percentages, and table metrics.

| Level | Size | Weight | Line-Height | Tracking | Usage |
| --- | --- | --- | --- | --- | --- |
| Page Title (H1) | `24px` | `700` | `1.25` | `-0.02em` | Product workbench header |
| Section Title (H2/H3) | `15px` | `600` | `1.35` | `-0.01em` | Module titles |
| KPI Value | `28px` | `700` | `1.1` | `-0.025em` | Primary numeric readouts |
| Body | `13.5px` | `400` | `1.55` | `0` | Descriptions, instructions |
| Control / Button | `13px` | `500–600` | `1.2` | `0` | Buttons, tabs, inputs |
| Caption / Meta | `12px` | `400–500` | `1.45` | `0` | Table subtext, axis labels |
| Eyebrow / Tag | `11px` | `600` | `1.2` | `0.05em` | Step codes, technical metadata |

---

## 4. Layout, Spacing & Component Specs

- **Grid**: `4px` base unit (`4 / 8 / 12 / 16 / 20 / 24 / 32px`).
- **Workspace Shell**:
  - Top bar: `56px` height, `#FFFFFF` with `1px solid #E2E9E5` bottom hairline, sticky.
  - Left navigation rail (desktop `≥ 1040px`): `224px` fixed width on `#F7F9F6` canvas with `1px solid #E2E9E5` right border (no heavy dark chrome).
  - Main canvas: fluid up to `1320px` max-width, `24px` desktop padding, `16px` tablet, `12px` mobile.
- **Border Radius**: `--r-sm: 6px` (pills, inputs), `--r-md: 10px` (buttons, inner tiles), `--r-lg: 14px` (cards, modals).
- **Button Heights**: `sm: 32px`, `md: 38px`, `lg: 44px` (`≥ 44px` touch target on mobile viewports).
- **Icons**: Uniform `1.75px` stroke linear SVG icons (`currentColor`, `aria-hidden="true"`). Emojis removed from structural chrome.
- **Data Visualization**:
  - Light-mode precision acoustic plots on `#FAFCFA` / `#FFFFFF` with `#E2E9E5` hairline grids, `#175C46` primary signal, `#D97706` reference/actual, `#2563EB` or `#34866C` comparison, `#B91C1C` threshold line — zero neon `shadowBlur`.
  - Isometric 3D chicken coop floorplan rendered in crisp architectural drafting style on `#F4F7F5` with `#175C46` active sampling zone and `#C2410C` alert zone.

---

## 5. Motion & Micro-Interaction Grammar

- **Easing**:
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` (buttons, hover, panels, view entrances)
  - `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` (slide-over archive drawer, modal sheet)
- **Durations**:
  - Button hover / press: `120ms – 160ms`
  - Component state transitions (tabs, pills, toggles): `180ms – 220ms`
  - Step view transition / drawer / modal: `240ms – 320ms`
- **Tactile Press**: All enabled buttons respond with `transform: scale(0.98)` on `:active`.
- **Performance**: Animate only `transform` and `opacity` (plus lightweight color/border-color).
- **Accessibility**: Full `@media (prefers-reduced-motion: reduce)` override disabling non-essential transitions and transforms, and visible `:focus-visible` ring (`0 0 0 3px rgba(23, 92, 70, 0.22)`).

---

## 6. Anti-AI-Slop Checklist (Enforced)

- [x] Zero blue-purple gradients or glowing dark neon frames
- [x] Zero tilted paper cards, masking tape, or emoji spam
- [x] Zero fabricated user counts, fake accuracy percentages, or fake progress animations
- [x] Consistent linear SVG iconography (`1.75px` stroke)
- [x] Clear visual hierarchy: one primary focal action per view
- [x] Tested across 8 viewports (`1920×1080` down to `375×812`) with zero horizontal overflow
