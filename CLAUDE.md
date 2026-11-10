# CLAUDE.md

Repo conventions for vcnonprofits.com. The product brief is `SPEC.md`. Voice and visual rules are `design/BRAND.md`. Read both before the first edit in a session.

## What this is
Ventura County Nonprofits: Policy Agenda, Directory, News, Donor Match. A coalition site that is also a membership business. Next.js App Router + TypeScript, Tailwind, Supabase, Stripe, Resend, Vercel.

## Hard rules
- Follow `SPEC.md`. Where it says [CONFIRM], stop and ask Luke. Never invent a price, a statistic, a date, an EIN, a legal conclusion or a quote to fill a gap.
- Every number shown to the public has a source line in `caption` style. A `Stat` without `source` does not ship.
- No em dashes anywhere: not in UI copy, not in emails, not in comments, not in commit messages. Use a period, a comma or a colon.
- Write "nonprofit", never "non-profit" or "NPO". The four pillars are capitalized product names: Policy Agenda, Directory, News, Donor Match.
- Sentence case everywhere, including buttons and headings. No exclamation marks, no emoji, no "empower", "unlock", "amazing", "ecosystem", "game-changing".
- "We" is the coalition. "You" is the reader. Never "users".
- Featured placement in Donor Match is always labeled with the gold Featured Tag and the disclosure line on results. Do not build an unlabeled variant.
- The site never processes donations. "Donate" links out to the organization's own page.
- Never hardcode a hex color, a font name or a pixel value that exists as a token. Tokens come from `src/design/tokens.json` via `tokens.css` and the Tailwind theme.
- Never overwrite member-edited fields during an IRS refresh.
- RLS on every table. Service role key only in server code and scripts.

## Design system
- Tokens, fonts and logos in `design/` are final. Copy them in; do not restyle them.
- Port components from `design/components/<Name>/README.md` and `design/components/reference.js` to `src/components/ui/` with the props in `design/components/index.d.ts`.
- Light and dark from the same tokens. Test both.
- Icons: `lucide-react`, 20px at 1.75 stroke, 16px inside Tags and buttons, always with a text label where they carry meaning.
- Cards rest on a `line` border. Shadows only on things that float. Motion is 150ms ease-out on color and shadow, nothing else.
- Gradients: Luke allowed them on November 1, 2026, overriding BRAND.md's "No gradients anywhere". Use only the `gradient` group in `src/design/tokens.json` (classes `.vcn-gradient-hero`, `-band`, `-wash`, `-accent`), built from color tokens. Every text color a gradient carries is listed in its `text` field and measured at 4.5:1 by `tests/e2e/gradients.spec.ts`; add a gradient there before using it behind text.

## Commands
```
pnpm dev            local dev
pnpm build          must pass before any phase is marked done
pnpm test           Vitest, includes Donor Match scoring tests
pnpm lint           eslint + prettier
pnpm typecheck
pnpm db:types       regenerate Supabase types after a migration
pnpm seed:irs       download and import the IRS BMF for Ventura County
pnpm seed:propublica
pnpm seed:filings   fill profiles from IRS filings (--dry-run to preview)
pnpm tokens         regenerate tokens.css from tokens.json
```

## Working style
- Build in the phase order in `SPEC.md` section 13. Finish a phase green before starting the next.
- Small commits with plain messages: "Add directory search", "Wire Stripe webhook for subscription updates".
- Keep a `CHANGELOG.md` with one line per shipped change.
- Prefer server components and server actions. Client components only for the quiz, the search field, forms and the theme toggle.
- Tests for: match scoring and assembly, the county filter in the seed, the Stripe webhook handlers, the RSS parser and dedupe.
- When something in the spec is ambiguous and not marked [CONFIRM], pick the simpler option, note it in `CHANGELOG.md` under "Assumptions", and keep going.
