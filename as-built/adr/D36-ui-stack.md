# D36 — Staff UI foundation

## Context

M1 and M2a established the staff workflows with separate layout and control styles. A shared set of accessible controls gives those screens a consistent interface before the M2c calendar adds more interaction and layout states.

## Decision

Use Tailwind CSS v4 through `@tailwindcss/postcss` and the shadcn/ui component structure. The application owns the components as source files under `apps/web/src/components/ui/`. The project adapts them in place and uses Radix UI for modal focus management and portaled overlays. Select and checkbox styles preserve native form controls. Command and Combobox are local components using the Radix Popover and an accessible searchable list.

The single token file is `apps/web/src/app/globals.css`. The initial theme is light, with a slate neutral palette, teal primary color, and the operating system's sans-serif font stack. All styles and icons are bundled or rendered locally. There is no CSP impact.

## Pinned packages

- `tailwindcss` 4.3.5 and `@tailwindcss/postcss` 4.3.5
- `radix-ui` 1.8.1
- `class-variance-authority` 0.7.1
- `clsx` 2.1.1
- `tailwind-merge` 3.7.1
- `lucide-react` 1.84.0
- `tw-animate-css` 1.4.0

## Rollout

Part A applies the components to the staff shell, authentication, and M1 administration. The M2a native dialogs and workspace styles remain available during the transition. Part B covers the registry and doctors screens, their UX changes, and legacy workspace stylesheet removal.

## Amendment · 2026-12-24

[D71](D71-ui-redesign.md) replaces the slate palette, teal primary colour and system font stack with the redesign tokens and self-hosted Figtree (`@fontsource-variable/figtree` 5.3.1). The rollout above is complete. Tailwind, Radix, the application-owned components and the single token file remain. There is still no CSP impact.

## Evidence

- [Component configuration](../../apps/web/components.json)
- [PostCSS configuration](../../apps/web/postcss.config.mjs)
- [Design tokens](../../apps/web/src/app/globals.css)
- [M1 form and confirmation dialogs](../../apps/web/src/features/m1/ui.tsx)
