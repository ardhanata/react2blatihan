# Chart

Stack: React 18.3.1, Vite 8.4.1, d3-sankey, SheetJS, @noble/hashes, @noble/ciphers
Platforms: web (desktop + mobile responsive, often hosted on local LAN)
Visits: on

## Top tasks
1. Open a bank statement (plain or password-protected .xlsx/.xls/.csv) on the Start screen and see where money came from and went.
2. Explore the Money Flow Sankey diagram on Spending, fix mis-categorized shops/payments, and tag Category 2 ("for what") to break down spending and filter/export Transactions.

## Users and context
Personal finance review at a desk or one-handed on a phone over LAN, typically once a month or after exporting an Indonesian bank e-statement.

## Brand
- Color: Mercury Indigo `#5266eb` (primary), Night `#171721` (nav/footer), Canvas `#fbfcfd` (light page), Lavender `#edecfb` (tonal cards), Periwinkle `#9cb4e8` (income flows) — from `DESIGN.md`.
- Type: Inter variable (300–500) as the open-source substitute for Mercury's `arcadia` / `arcadiaDisplay` — from `DESIGN.md`.
- Keep: Mercury light product pages bracketed by Night nav and footer; 4px design grid enforced by `scripts/check-grid.mjs`.
- Style: Mercury (`DESIGN.md`), 2026-12-05

## Accepted
- `default-font`: Inter (300–500) is explicitly chosen by `DESIGN.md` as the substitute for Mercury's proprietary `arcadia` / `arcadiaDisplay`, user approved, 2026-12-05.
- Light-only product pages (`color-scheme: light`): Mercury product pages are light on `#fbfcfd` framed by `#171721` Night nav/footer, user approved, 2026-12-05.

## Off limits
- 4px design grid check (`scripts/check-grid.mjs`): every non-exempt CSS `px` size in `src/styles.css` must remain a multiple of 4.
