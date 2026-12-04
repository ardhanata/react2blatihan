# Bank Statement Reader

A React web app that reads a bank statement exported as Excel (`.xlsx`, `.xls`) or CSV
and shows money in, money out, a monthly breakdown and a searchable list of transactions.

Files are parsed in the browser with [SheetJS](https://sheetjs.com); nothing is uploaded.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # parser unit tests
npm run build    # static site in dist/
```

Click **Try a sample statement** to see it working with fictional data
(`public/sample-statement.xlsx`, regenerated with `npm run sample`).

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
src/parser.test.js  unit tests
src/App.jsx         UI
src/styles.css      styles
```
