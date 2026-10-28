# Changelog

One line per shipped change. Newest first within a phase.

## Assumptions

- Tailwind 4 ships with Next.js 16, so tokens reach Tailwind through an `@theme inline` block in `tokens.css` instead of a `tailwind.config.js` `theme.extend`. Classes such as `bg-surface`, `text-ink`, `border-line-strong` and `font-serif` resolve to the same CSS variables.

## Phase 0: Scaffold and design

- Scaffold Next.js 16 (App Router, TypeScript, Tailwind 4, pnpm) with the VCN build kit copied in unchanged under `design/`.
