import * as XLSX from 'xlsx';

export const ROLES = ['date', 'description', 'debit', 'credit', 'amount', 'type', 'balance'];

export const ROLE_LABELS = {
  date: 'Date',
  description: 'Description',
  debit: 'Debit (money out)',
  credit: 'Credit (money in)',
  amount: 'Amount (single column)',
  type: 'DB/CR indicator',
  balance: 'Balance',
};

// Header keywords, English and Indonesian. Order matters within a role:
// earlier entries are stronger matches.
const KEYWORDS = {
  date: ['transaction date', 'tanggal transaksi', 'tgl transaksi', 'posting date', 'value date', 'tanggal', 'tgl', 'date'],
  description: ['description', 'keterangan', 'uraian', 'deskripsi', 'details', 'narrative', 'remark', 'transaksi', 'memo', 'particulars'],
  debit: ['debit', 'debet', 'withdrawal', 'withdrawals', 'mutasi debit', 'pengeluaran', 'keluar', 'money out', 'paid out', 'db'],
  credit: ['credit', 'kredit', 'deposit', 'deposits', 'mutasi kredit', 'pemasukan', 'masuk', 'money in', 'paid in', 'cr'],
  amount: ['amount', 'jumlah', 'nominal', 'mutasi', 'nilai'],
  type: ['db/cr', 'cr/db', 'd/c', 'dc', 'tipe', 'jenis', 'type'],
  balance: ['balance', 'saldo', 'running balance', 'saldo akhir'],
};

const normalize = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

function keywordScore(cell, role) {
  const text = normalize(cell);
  if (!text || text.length > 40) return 0;
  const words = KEYWORDS[role];
  for (let i = 0; i < words.length; i++) {
    const kw = words[i];
    if (text === kw) return 3;
    // Short keywords (db, cr, dc, tgl) only count as an exact match or a whole word.
    if (kw.length <= 3) {
      if (new RegExp(`(^|[^a-z])${kw.replace('/', '\\/')}([^a-z]|$)`).test(text)) return 1.5;
    } else if (text.includes(kw)) {
      return 2;
    }
  }
  return 0;
}

export function readWorkbook(arrayBuffer) {
  return XLSX.read(arrayBuffer, { type: 'array', cellDates: true });
}

export function sheetToRows(sheet) {
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: false });
  // Pad to a rectangle so column indexes line up.
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  return rows.map((r) => (r.length < width ? [...r, ...Array(width - r.length).fill('')] : r));
}

/** Finds the row that looks most like a table header within the first 40 rows. */
export function detectHeaderRow(rows) {
  let best = 0;
  let bestScore = -1;
  const limit = Math.min(rows.length, 40);
  for (let i = 0; i < limit; i++) {
    const row = rows[i];
    const rolesHit = new Set();
    let score = 0;
    for (const cell of row) {
      if (typeof cell !== 'string') continue;
      for (const role of ROLES) {
        const s = keywordScore(cell, role);
        if (s > 0) {
          rolesHit.add(role);
          score += s;
        }
      }
    }
    // A header needs a date-ish column and at least one other role.
    const total = rolesHit.size >= 2 ? score + rolesHit.size * 2 : 0;
    if (total > bestScore) {
      bestScore = total;
      best = i;
    }
  }
  return best;
}

/** Maps each role to a column index (or -1) from the header row. */
export function detectColumns(headerRow) {
  const mapping = Object.fromEntries(ROLES.map((r) => [r, -1]));
  const candidates = [];
  headerRow.forEach((cell, col) => {
    for (const role of ROLES) {
      const score = keywordScore(cell, role);
      if (score > 0) candidates.push({ role, col, score });
    }
  });
  // Greedy: best score first, each column and role used once.
  candidates.sort((a, b) => b.score - a.score || a.col - b.col);
  const usedCols = new Set();
  for (const { role, col } of candidates) {
    if (mapping[role] !== -1 || usedCols.has(col)) continue;
    mapping[role] = col;
    usedCols.add(col);
  }
  // Separate debit/credit columns win over a generic amount column.
  if (mapping.debit !== -1 && mapping.credit !== -1) mapping.amount = -1;
  return mapping;
}

/**
 * Parses money values like 1234.5, "1.234.567,89", "1,234,567.89", "(1,000)",
 * "-500", "Rp 10.000", "1,500.00 DB". decimal: 'auto' | ',' | '.'.
 * Returns { value, flag } where flag is 'DB' | 'CR' | null, or null if not a number.
 */
export function parseMoney(input, decimal = 'auto') {
  if (typeof input === 'number') return Number.isFinite(input) ? { value: input, flag: null } : null;
  let s = String(input ?? '').trim();
  if (!s || s === '-') return null;

  let flag = null;
  const flagMatch = s.match(/\b(DB|DR|D|CR|K|C)\.?\s*$/i);
  if (flagMatch) {
    const f = flagMatch[1].toUpperCase();
    flag = f === 'CR' || f === 'K' || f === 'C' ? 'CR' : 'DB';
    s = s.slice(0, flagMatch.index).trim();
  }

  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/^(rp|idr|usd|\$|€|£)\.?\s*/i, '').replace(/\s/g, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    negative = !negative;
    s = s.slice(0, -1);
  }
  s = s.replace(/^(rp|idr)\.?/i, '');
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;

  let dec = decimal;
  if (dec === 'auto') dec = guessDecimal(s);
  const thousands = dec === ',' ? '.' : ',';
  s = s.split(thousands).join('');
  if (dec === ',') s = s.replace(',', '.');
  if ((s.match(/\./g) || []).length > 1) return null;

  const value = Number(s);
  if (!Number.isFinite(value)) return null;
  return { value: negative ? -value : value, flag };
}

function guessDecimal(s) {
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) return lastComma > lastDot ? ',' : '.';
  const sep = lastDot !== -1 ? '.' : lastComma !== -1 ? ',' : null;
  if (!sep) return '.';
  const count = s.split(sep).length - 1;
  if (count > 1) return sep === '.' ? ',' : '.'; // repeated separator = thousands
  const digitsAfter = s.length - s.lastIndexOf(sep) - 1;
  if (digitsAfter === 3) return sep === '.' ? ',' : '.'; // "1.000" / "1,000" = thousands
  return sep;
}

/** Guesses the decimal separator for a whole column by majority vote. */
export function detectDecimal(values) {
  let comma = 0;
  let dot = 0;
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const s = v.replace(/[^\d.,]/g, '');
    if (!/[.,]/.test(s)) continue;
    guessDecimal(s) === ',' ? comma++ : dot++;
  }
  return comma > dot ? ',' : '.';
}

const MONTHS = {
  jan: 0, january: 0, januari: 0,
  feb: 1, february: 1, februari: 1, peb: 1,
  mar: 2, march: 2, maret: 2,
  apr: 3, april: 3,
  may: 4, mei: 4,
  jun: 5, june: 5, juni: 5,
  jul: 6, july: 6, juli: 6,
  aug: 7, august: 7, agu: 7, agt: 7, agust: 7, agustus: 7, ags: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, okt: 9, oktober: 9,
  nov: 10, november: 10, nop: 10, nopember: 10,
  dec: 11, december: 11, des: 11, desember: 11,
};

function makeDate(y, m, d) {
  if (y < 100) y += 2000;
  const date = new Date(y, m, d);
  if (date.getFullYear() !== y || date.getMonth() !== m || date.getDate() !== d) return null;
  return date;
}

/**
 * Parses Date objects, Excel serial numbers and strings like
 * "31/12/2024", "12/31/2024", "2024-12-31", "31 Des 2024", "31-Dec-24", "31/12".
 * order: 'dmy' | 'mdy'. fallbackYear is used when the text has no year.
 */
export function parseDate(input, order = 'dmy', fallbackYear = new Date().getFullYear()) {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return new Date(input.getFullYear(), input.getMonth(), input.getDate());
  }
  if (typeof input === 'number') {
    if (input < 20000 || input > 80000) return null; // plausible Excel serials (1954–2119)
    const p = XLSX.SSF.parse_date_code(input);
    return p ? makeDate(p.y, p.m - 1, p.d) : null;
  }
  const s = String(input ?? '').trim();
  if (!s) return null;

  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return makeDate(+m[1], +m[2] - 1, +m[3]);

  m = s.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?(?:\s|$)/);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const y = m[3] ? +m[3] : fallbackYear;
    return order === 'mdy' ? makeDate(y, a - 1, b) : makeDate(y, b - 1, a);
  }

  m = s.match(/^(\d{1,2})[\s\-/.]+([a-z]+)\.?[\s\-/.,]*(\d{2,4})?/i);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    return makeDate(m[3] ? +m[3] : fallbackYear, MONTHS[m[2].toLowerCase()], +m[1]);
  }

  m = s.match(/^([a-z]+)\.?\s+(\d{1,2}),?\s*(\d{2,4})?/i);
  if (m && MONTHS[m[1].toLowerCase()] !== undefined) {
    return makeDate(m[3] ? +m[3] : fallbackYear, MONTHS[m[1].toLowerCase()], +m[2]);
  }
  return null;
}

/** Guesses day/month order from a column of date strings. */
export function detectDateOrder(values) {
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const m = v.trim().match(/^(\d{1,2})[-/.](\d{1,2})/);
    if (!m) continue;
    if (+m[1] > 12) return 'dmy';
    if (+m[2] > 12) return 'mdy';
  }
  return 'dmy';
}

const SKIP_DESCRIPTION = /^(saldo awal|opening balance|saldo akhir|closing balance|balance brought forward|balance carried forward|total|jumlah|mutasi debet|mutasi kredit|subtotal)\b/i;

/**
 * Turns raw rows into transactions.
 * options: { headerRow, mapping, decimal, dateOrder, fallbackYear }
 * Each transaction: { id, date, description, amount (signed: + in, - out), balance }
 */
export function buildTransactions(rows, options) {
  const { headerRow, mapping, decimal, dateOrder, fallbackYear } = options;
  const get = (row, role) => (mapping[role] >= 0 ? row[mapping[role]] : '');
  const money = (v) => parseMoney(v, decimal);
  const transactions = [];
  let lastDate = null;

  for (let i = headerRow + 1; i < rows.length; i++) {
    const row = rows[i];
    const rawDescription = String(get(row, 'description') ?? '');
    const description = rawDescription.replace(/\s+/g, ' ').trim();
    let amount = null;

    if (mapping.debit >= 0 || mapping.credit >= 0) {
      const d = money(get(row, 'debit'));
      const c = money(get(row, 'credit'));
      if (d || c) amount = (c ? Math.abs(c.value) : 0) - (d ? Math.abs(d.value) : 0);
    }
    if (amount === null && mapping.amount >= 0) {
      const a = money(get(row, 'amount'));
      if (a) {
        let flag = a.flag;
        if (mapping.type >= 0) {
          const t = normalize(get(row, 'type'));
          if (/^(cr|c|k|kredit|credit)\b/.test(t)) flag = 'CR';
          else if (/^(db|dr|d|debet|debit)\b/.test(t)) flag = 'DB';
        }
        amount = flag === 'CR' ? Math.abs(a.value) : flag === 'DB' ? -Math.abs(a.value) : a.value;
      }
    }

    let date = parseDate(get(row, 'date'), dateOrder, fallbackYear);
    if (amount === null || amount === 0) {
      continue; // headers repeated on each page, blank lines, footers, opening balance
    }
    if (SKIP_DESCRIPTION.test(description) && !date) continue;
    if (!date) {
      // Some statements wrap a transaction over two rows; a row with an amount but
      // no date inherits the date above it.
      if (!lastDate) continue;
      date = lastDate;
    }
    lastDate = date;

    const bal = money(get(row, 'balance'));
    transactions.push({
      id: i,
      date,
      description,
      // Some banks put type, counterparty and note on separate lines in one cell.
      lines: rawDescription.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean),
      amount: Math.round(amount * 100) / 100,
      balance: bal ? bal.value : null,
    });
  }
  return transactions;
}

/** Reads the account holder's name from the rows above the table ("Nama/Name : …"). */
export function detectAccountName(rows, headerRow) {
  for (const row of rows.slice(0, headerRow)) {
    for (let i = 0; i < row.length; i++) {
      if (!/^\s*(nama|name|nama\s*\/\s*name|account name|nama nasabah|nama pemilik)\s*:?\s*$/i.test(String(row[i]))) continue;
      for (const cell of row.slice(i + 1)) {
        const v = String(cell ?? '').replace(/^[\s:]+/, '').trim();
        if (v && /[a-z]/i.test(v)) return v;
      }
    }
  }
  return '';
}

/** Runs the full auto-detection on a sheet's rows. */
export function autoDetect(rows) {
  const headerRow = detectHeaderRow(rows);
  const mapping = detectColumns(rows[headerRow] || []);
  const body = rows.slice(headerRow + 1, headerRow + 200);
  const moneyCols = ['debit', 'credit', 'amount', 'balance'].filter((r) => mapping[r] >= 0);
  const decimal = detectDecimal(body.flatMap((r) => moneyCols.map((c) => r[mapping[c]])));
  const dateOrder = mapping.date >= 0 ? detectDateOrder(body.map((r) => r[mapping.date])) : 'dmy';
  return { headerRow, mapping, decimal, dateOrder };
}

export function summarize(transactions) {
  let moneyIn = 0;
  let moneyOut = 0;
  const months = new Map();
  for (const t of transactions) {
    if (t.amount > 0) moneyIn += t.amount;
    else moneyOut -= t.amount;
    const key = `${t.date.getFullYear()}-${String(t.date.getMonth() + 1).padStart(2, '0')}`;
    const m = months.get(key) || { key, moneyIn: 0, moneyOut: 0, count: 0 };
    if (t.amount > 0) m.moneyIn += t.amount;
    else m.moneyOut -= t.amount;
    m.count++;
    months.set(key, m);
  }
  const dates = transactions.map((t) => t.date.getTime());
  const withBalance = transactions.filter((t) => t.balance !== null);
  return {
    count: transactions.length,
    moneyIn,
    moneyOut,
    net: moneyIn - moneyOut,
    from: dates.length ? new Date(Math.min(...dates)) : null,
    to: dates.length ? new Date(Math.max(...dates)) : null,
    closingBalance: withBalance.length ? withBalance[withBalance.length - 1].balance : null,
    months: [...months.values()].sort((a, b) => a.key.localeCompare(b.key)),
  };
}

export function toCsv(transactions) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const iso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const lines = [['date', 'description', 'money_in', 'money_out', 'amount', 'balance', 'category', 'category2', 'merchant'].join(',')];
  for (const t of transactions) {
    lines.push(
      [
        iso(t.date),
        esc(t.description),
        t.amount > 0 ? t.amount : '',
        t.amount < 0 ? -t.amount : '',
        t.amount,
        t.balance ?? '',
        esc(t.category ?? ''),
        esc(t.category2 ?? ''),
        esc(t.merchant ?? ''),
      ].join(','),
    );
  }
  return lines.join('\n');
}
