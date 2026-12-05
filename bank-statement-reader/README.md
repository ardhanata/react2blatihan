# Bank Statement Reader

A React web app that reads a bank statement exported as Excel (`.xlsx`, `.xls`) or CSV
and shows money in, money out, a monthly breakdown and a searchable list of transactions.

Files are parsed in the browser with [SheetJS](https://sheetjs.com); nothing is uploaded.
Password-protected `.xlsx` files are decrypted in the browser too, after you enter the password.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # parser unit tests
npm run build    # static site in dist/
```

Click **Try a sample statement** to see it working with fictional data
(`public/sample-statement.xlsx`, regenerated with `npm run sample`), or
**Try an encrypted sample** (password `rahasia123`).

## Money flow

The main view is a Sankey diagram of the period: where money came from (salary and
other income, your other accounts, or your balance when you spent more than came in),
through your account, to where it went, by category or by payment method (QRIS,
virtual account, e-wallet…). Click a box on the right to follow the money on to the
shops and people behind it, then click one of those to list every payment by date,
with a subtotal per month. Boxes on the left list the income behind them.

Each payment in that list has a category picker, and a single-name list also has one
for the whole name. A change redraws the diagram at once and can be undone. Changes
are saved in the browser. A whole-name choice applies to every payment to that name.
A single-payment choice applies to that payment only (keyed by date, amount and
description) and wins over the name's category.

The start page shows the same diagram for the sample statement.

On a phone the income labels sit inside the diagram, every box can be tapped
through its label, and opening a box zooms in to just that box and its shops.
Tables (shops, money in, months, transactions) turn into stacked cards with the
category picker full width, and form fields use 16px text so iOS doesn't zoom in.

`src/flow.js` builds the nodes and links (tested in `src/flow.test.js`);
`src/MoneyFlow.jsx` lays them out with [d3-sankey](https://github.com/d3/d3-sankey)
and draws the SVG. It has a table view, keyboard access to every clickable box, and
tooltips on hover and focus.

## Tags

Every payment can carry **tags** (an item, a project, a person). In any payment list under the
money flow, or in Transactions, type a tag and press Enter or a comma; tap × or press Backspace in an
empty box to remove one. Tags you already use are suggested as you type.

- **Tag many at once:** the *Tag all N payments* box above a list adds a tag to every payment in
  it, and the buttons beside it add one of your existing tags with a single tap. Each change can be
  undone.
- **Tags summary:** the **Tags** card shows what you **spent and earned under each tag**, side by
  side with the net. A payment with several tags counts under each of its tags, but only once in the
  totals at the top (the screen says so when tags overlap). The diagram groups a payment by its
  first tag, so its boxes always add up.
- **Many tags:** filter by tag or shop, sort by money moved, spent, earned, best net or name, and
  show the top 20 until you choose *Show All*. *Show untagged payments* adds an Untagged row and a
  total for all payments. Select an amount to list exactly those payments.
- Moves between your own accounts and savings are left out of the totals unless you tagged them.
- Tags saved by earlier versions (one label per payment) still work.

## Design grid

All spacing, sizes and radii follow a 4px grid. The tokens live at the top of
`src/styles.css`:

- **Spacing:** `--s1`…`--s14` (4–56px).
- **Radius:** `--radius-sm` 4px, `--radius` 8px, `--radius-lg` 12px.
- **Controls:** 36px tall (`--control`), 44px on phones.
- **Tags:** chips are 24px tall (28px on phones); the tag box is 36px with one row of chips and grows in 4px steps.
- **Type:** 12/14/16/20/24/32px. Line heights snap to the grid with
  `round(nearest, 1.5em, 4px)`, so 14px text sits on a 20px line.
- **Exempt:** hairlines (1–3px borders, outlines, strokes) and pill radii (999px).

`npm test` also runs `scripts/check-grid.mjs`, which fails on any other size off the
grid. The diagram's own sizes (row height, node gaps, tap areas) use the same steps.

## Tracking spending

The **Spending** tab sorts every payment by what it was for:

- `src/categorize.js` splits each description into a **payment method** (QRIS, bank
  transfer, e-wallet, credit card bill, cash…) and a **merchant or person**. For QRIS
  ("Pembayaran QR ke SHOP NAME - QRIS 6248…") the shop name is the merchant.
- A **category** (Food & drink, Groceries, Online shopping, Health, Transport…) is
  guessed from keywords in the name. Change it from the money flow (see above)
  or in the "Shops and people you paid" table; the choice is saved in the browser
  (`localStorage`) and applied to every payment to that name.
- Transfers to and from your own name (read from the statement header, editable in
  Settings) count as "Between my accounts", and investments as "Savings &
  investment". Neither counts as spending unless you turn them on.
- Click a category, payment method or merchant to see its transactions.

## Password-protected files

Many banks email statements as `.xlsx` files with a password to open (often based on
your date of birth). `src/decrypt.js` implements Office's file encryption
([MS-OFFCRYPTO](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-offcrypto/)):

- **Agile** encryption (Excel 2010 and later; AES with SHA-1/256/384/512)
- **Standard** encryption (Excel 2007; AES-128 with SHA-1)

Files encrypted with Excel's built-in default password open without asking.
Password-protected Excel 97–2003 `.xls` files (RC4) are not supported: open them in
Excel and save as `.xlsx` first.

The test fixtures in `src/fixtures/` are the sample statement encrypted with
`rahasia123`: `agile.xlsx` with [msoffcrypto-tool](https://github.com/nolze/msoffcrypto-tool),
`standard.xlsx` with `scripts/make-standard-fixture.cjs` (and checked with
msoffcrypto-tool).

## How it reads a statement

Bank exports differ a lot, so `src/parser.js` detects the layout and the
**Adjust columns** panel lets you correct anything it got wrong:

- **Header row**: finds the row with column names such as Tanggal/Date,
  Keterangan/Description, Debet/Debit, Kredit/Credit, Saldo/Balance, skipping title
  and account rows above it.
- **Amounts**: separate Debit and Credit columns, or one Amount column where money out
  is shown by a minus sign, parentheses, a `DB`/`CR` suffix or a separate DB/CR column.
- **Number format**: `1.234.567,89` or `1,234,567.89`, picked by majority vote.
- **Dates**: real Excel dates, `dd/mm/yyyy` or `mm/dd/yyyy`, `yyyy-mm-dd`, and month
  names in English or Indonesian (`31 Des 2024`). Dates without a year (`31/12`) use the
  year you set.
- Rows without an amount (opening balance, blank lines, repeated headers, totals) are
  skipped. A row with an amount but no date takes the date of the row above.

## Project layout

```
src/parser.js       reading, detection and parsing (no React)
src/decrypt.js      decrypting password-protected .xlsx files
src/categorize.js   payment method, merchant and category for each transaction
src/Spending.jsx    the Spending tab
src/flow.js         nodes and links for the money-flow diagram
src/MoneyFlow.jsx   the money-flow (Sankey) diagram
src/*.test.js       unit tests
src/App.jsx         UI
src/styles.css      styles
```
