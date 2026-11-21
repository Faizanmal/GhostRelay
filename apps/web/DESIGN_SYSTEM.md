# GhostRelay Command Center Design System

Premium enterprise SaaS UI for operational intelligence. Deep charcoal foundation with violet accents, semantic operational colors, and purposeful motion.

## Overview

The design system creates a cohesive, accessible reference implementation for all GhostRelay surfaces (Command Center, FieldOps, Twin Studio, Automation Studio, Knowledge Hub). It balances sophistication with clarity—operators need to see system state and act decisively under pressure.

**Target accessibility:** WCAG 2.1 AA, Lighthouse >90 Accessibility, reduced-motion support, high-contrast mode.

## Color Palette

All colors defined as CSS custom properties in `globals.css`:

### Core Neutrals
- `--color-black` = `#000000` – Maximum contrast
- `--color-charcoal` = `#0a0c10` – Primary background (darkest)
- `--color-charcoal-800` = `#0f1219` – Slightly lighter
- `--color-charcoal-700` = `#1a1e27` – Cards and panels
- `--color-charcoal-500` = `#3a3f4b` – Disabled states
- `--color-white` = `#ffffff` – Maximum contrast text
- `--color-gray-50` = `#f9fafb` – Lightest gray
- `--color-gray-100` = `#f3f4f6` – Light backgrounds
- `--color-gray-400` = `#9ca3af` – Muted text

### Primary Accent
- `--color-violet` = `#7c3aed` – Primary interactive, focus states
- `--color-violet-400` = `#a78bfa` – Hover state
- `--color-violet-600` = `#7c3aed` – Base

### Operational Status
- `--color-ok` = `#10b981` – Nominal, healthy
- `--color-warn` = `#f59e0b` – Warning, attention needed
- `--color-bad` = `#ef4444` – Error, critical
- `--color-info` = `#06b6d4` – Information, status

### Semantic Mappings
- Foreground: `var(--color-white)`
- Background: `var(--color-charcoal)`
- Panel (cards): `var(--color-charcoal-700)`
- Border: `var(--color-charcoal-500)`
- Muted text: `var(--color-gray-400)`
- Accent (interactive): `var(--color-violet)`
- Accent hover: `var(--color-violet-400)`

## Typography

System fonts for performance and familiarity:

```css
--font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
  "Helvetica Neue", Arial, sans-serif
--font-mono: "Fira Code", "Courier New", monospace
```

### Font Sizes
- `text-xs` = `0.75rem` (12px) – Labels, helpers
- `text-sm` = `0.875rem` (14px) – Body, hints
- `text-base` = `1rem` (16px) – Primary body
- `text-lg` = `1.125rem` (18px) – Section headings
- `text-xl` = `1.25rem` (20px) – Page headings
- `text-2xl` = `1.5rem` (24px) – Major headings

### Line Heights
- Labels and form fields: `1.25` (tight)
- Body text: `1.5` (comfortable)
- Large text: `1.4` (balanced)

### Font Weights
- Regular: `400`
- Medium: `500` (labels, badges)
- Semibold: `600` (headings, emphasis)
- Bold: `700` (strong emphasis)

## Spacing Scale

All measurements in `rem` (root em), for accessibility and scaling:

- `gap-1` = `0.25rem` (4px)
- `gap-1.5` = `0.375rem` (6px)
- `gap-2` = `0.5rem` (8px)
- `gap-3` = `0.75rem` (12px)
- `gap-4` = `1rem` (16px)
- `gap-5` = `1.25rem` (20px)
- `gap-6` = `1.5rem` (24px)
- `gap-8` = `2rem` (32px)

### Padding and Margins
- Components: `p-2` (8px) to `p-5` (20px)
- Sections: `gap-4` to `gap-8` (16–32px)
- Gutters: Safe area on mobile

## Motion and Transitions

Smooth, purposeful animations with performance in mind:

### Durations
- `duration-75` = 75ms – Micro-interactions (hover, focus)
- `duration-150` = 150ms – Form interactions, fades
- `duration-200` = 200ms – Modal transitions
- `duration-500` = 500ms – Page transitions
- `duration-2000` = 2000ms – Pulsing status indicators

### Easing
- `ease-in-out` – Default smooth easing
- `ease-out` – Exit animations
- `ease-in` – Enter animations

### Reduced Motion
All animations respect `prefers-reduced-motion: reduce`:
```css
@media (prefers-reduced-motion: reduce) {
  * { animation: none !important; }
}
```

## Component Library

Located in `src/components/ui.tsx`. All components are keyboard-accessible, type-safe, and support SSR.

### Button
Variants: `primary` (violet accent), `secondary` (transparent), `danger` (red), `ghost` (minimal).
Sizes: `sm` (32px), `md` (40px), `lg` (48px).

```tsx
<Button variant="primary" size="md">
  Approve
</Button>

<Button variant="danger" size="sm">
  Delete
</Button>
```

**Keyboard:** Enter/Space to activate. Focus outline on Tab.

### Field
Text input with label, hint text, and error state.

```tsx
<Field
  label="Workspace Name"
  hint="Lowercase, no spaces"
  error={errors.name}
  value={name}
  onChange={(e) => setName(e.target.value)}
/>
```

**Keyboard:** Arrow keys, Shift+Tab for navigation.

### Textarea
Multi-line text input.

```tsx
<Textarea
  label="Description"
  hint="Up to 500 characters"
  value={description}
  onChange={(e) => setDescription(e.target.value)}
/>
```

### Select
Dropdown menu.

```tsx
<Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
  <option value="pending">Pending</option>
  <option value="approved">Approved</option>
  <option value="rejected">Rejected</option>
</Select>
```

### Card
Container for grouped content, optional title and actions.

```tsx
<Card
  title={<span>Workspace Status</span>}
  actions={<Button size="sm">Edit</Button>}
>
  <p>All nodes online.</p>
</Card>
```

**Title accepts `ReactNode`** for rich content (e.g., headings with badges).

### Badge
Status indicator with semantic color.

```tsx
<Badge tone="ok">Healthy</Badge>
<Badge tone="warn">Degraded</Badge>
<Badge tone="bad">Critical</Badge>
<Badge tone="info">Standby</Badge>
```

Tones map to colors: `ok` → green, `warn` → amber, `bad` → red, `info` → cyan.

### Notice
Informational, warning, or error message.

```tsx
<Notice tone="warn">
  This action cannot be undone.
</Notice>
```

### ErrorText
Inline error message for form validation.

```tsx
{error && <ErrorText message={error} />}
```

### Spinner
Loading indicator.

```tsx
<Spinner size="md" />
```

Sizes: `sm` (16px), `md` (24px), `lg` (32px).

### StatusDot
Pulsing status indicator.

```tsx
<StatusDot status="ok" />
<StatusDot status="error" />
```

Status: `ok`, `warn`, `error`, `pending`, `unknown`.

## Layout Components

### CommandCenterLayout
Premium SaaS shell: sidebar navigation, top header with search, main content area, optional right context panel.

```tsx
<CommandCenterLayout
  items={[
    { href: "/workspaces", label: "Workspaces", status: "ok" },
    { href: "/nodes", label: "Nodes", status: "warn" },
    { href: "/incidents", label: "Incidents", badge: "3" },
    { href: "/approvals", label: "Approvals", badge: "1" },
  ]}
  onSearch={(query) => console.log(query)}
>
  {/* Main content */}
</CommandCenterLayout>
```

Features:
- Collapsible sidebar (hidden on mobile)
- Search box with keyboard shortcut (Cmd+K / Ctrl+K)
- Nav items with status dots and badges
- Responsive: sidebar visible on tablet+, collapsed on mobile

### Screens

#### WorkspacesScreen
Grid of workspaces with sync status, detail panel on select.

#### NodesScreen
Table of nodes with live metrics (storage %, CPU %, memory %), status summary cards, detail panel.

#### IncidentsScreen
List of incidents with severity, root cause, suggested action. Conflict resolution UI for approve/reject/delegate.

#### ApprovalsScreen
Tracking M-of-N approvals (e.g., "2 of 3 approvals"). Action buttons (approve/reject), status badges, detail view.

## Responsive Breakpoints

Designed mobile-first:

- **Mobile** (320px–639px): Single column, full-width cards, hidden sidebar
- **Tablet** (640px–1023px): Sidebar visible, 2-column grid
- **Desktop** (1024px–1919px): Sidebar + content + optional context panel
- **Wide** (1920px+): Same as desktop, good horizontal spacing

Use Tailwind breakpoints (`sm:`, `md:`, `lg:`, `xl:`, `2xl:`).

## Keyboard Shortcuts

- **Cmd+K / Ctrl+K** – Focus search
- **Esc** – Close modals, dismiss notifications
- **Tab** – Navigate controls (all focusable)
- **Enter / Space** – Activate buttons
- **Arrow keys** – Navigate lists, menus

## Accessibility

- **Focus visible:** 2px outline in violet, 2px offset (prevents covering content)
- **Color contrast:** WCAG AA (4.5:1 normal text, 3:1 large text)
- **Reduced motion:** Animations disabled when `prefers-reduced-motion: reduce`
- **High contrast mode:** Windows HCM colors respected via media query
- **Semantic HTML:** `<label>`, `<button>`, roles (`role="alert"`, etc.)
- **Aria:** `aria-label`, `aria-busy`, etc. where needed

## Customization

All design tokens are CSS variables, enabling:

1. **Light mode** (future): Override `--color-*` vars in a `.light-theme` class
2. **High contrast mode** (Windows HCM) – Fallback colors via media query
3. **Branding** – Swap accent color (`--color-violet`)
4. **Layout** – Sidebar width, header height, margins

Example (future light theme):

```css
.light-theme {
  --color-charcoal: #ffffff;
  --color-charcoal-700: #f3f4f6;
  --color-charcoal-500: #d1d5db;
  --color-white: #000000;
  --color-gray-400: #4b5563;
}
```

## Integration with Other Surfaces

All Tailwind classes and component styles are reusable across:

- **FieldOps UI** – Tasks, incidents, checklists (mobile-first, same colors/spacing)
- **Twin Studio** – Asset browsers, digital twin inspector (same card/badge patterns)
- **Automation Studio** – Workflow builder (same Button, Field, Select, layout)
- **Knowledge Hub** – Search results, document browser (same typography, spacing)

The design system is **environment-agnostic**: same styling works in browser (React), React Native (Expo), and desktop (Tauri).

## Export

Tailwind config (`tailwind.config.ts`) exports all design tokens for use in other packages:

```ts
export const colors = {
  charcoal: "#0a0c10",
  violet: "#7c3aed",
  ok: "#10b981",
  warn: "#f59e0b",
  bad: "#ef4444",
};

export const typography = {
  sizes: { xs: "0.75rem", sm: "0.875rem", ... },
  weights: { regular: 400, medium: 500, ... },
};
```

Consumers import and extend:

```tsx
import { colors, typography } from "@ghostrelay/web/tailwind";

const myTheme = { colors, typography };
```

## Status Labels

- **REAL** – Production-ready components with tests, integrated with live data
- **EXPERIMENTAL** – Patterns in use but not fully hardened
- **UNIMPLEMENTED** – Placeholder components for future surfaces

Current status: **REAL** for Command Center core screens (Workspaces, Nodes, Incidents, Approvals).

---

**Last Updated:** November 2026  
**Owned by:** Frontend team (@ghostrelay/web)  
**Design tokens:** `globals.css`  
**Components:** `src/components/ui.tsx`  
**Layout:** `src/components/command-center/`
