import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ROLES,
  ROLE_LABELS,
  autoDetect,
  buildTransactions,
  detectAccountName,
  readWorkbook,
  sheetToRows,
  summarize,
  toCsv,
} from './parser.js';
import { CATEGORIES, CHANNELS, DEFAULT_NOT_SPENDING, categorize } from './categorize.js';
import Spending, { monthKey } from './Spending.jsx';
import MoneyFlow from './MoneyFlow.jsx';
import { DEFAULT_PASSWORD, WrongPasswordError, decryptOoxml, detectEncryption } from './decrypt.js';

const moneyFmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateFmt = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const monthFmt = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long' });
const fmtMoney = (n) => moneyFmt.format(n);
const colName = (i) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const cellText = (v) => (v instanceof Date ? dateFmt.format(v) : String(v ?? ''));

const PREFS_KEY = 'bank-statement-reader:prefs';
function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY));
    if (saved) return { notSpending: DEFAULT_NOT_SPENDING, overrides: {}, ...saved };
  } catch {
    // ignore unreadable settings
  }
  return { notSpending: DEFAULT_NOT_SPENDING, overrides: {}, ownerName: null };
}

export default function App() {
  const [fileName, setFileName] = useState('');
  const [workbook, setWorkbook] = useState(null);
  const [sheetName, setSheetName] = useState('');
  const [rows, setRows] = useState([]);
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(null); // { file, bytes } waiting for a password
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [preview, setPreview] = useState(null); // sample statement shown on the start page
  useEffect(() => {
    let cancelled = false;
    fetch('./sample-statement.xlsx')
      .then((res) => res.arrayBuffer())
      .then((buf) => {
        const wb = readWorkbook(buf);
        const r = sheetToRows(wb.Sheets[wb.SheetNames[0]]);
        const det = autoDetect(r);
        const tx = buildTransactions(r, { ...det, fallbackYear: new Date().getFullYear() });
        if (!cancelled) setPreview(categorize(tx, { ownerName: detectAccountName(r, det.headerRow) }));
      })
      .catch(() => {}); // the preview is optional
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)), [prefs]);

  function loadSheet(wb, name) {
    const r = sheetToRows(wb.Sheets[name]);
    setSheetName(name);
    setRows(r);
    const detected = autoDetect(r);
    setSettings({
      ...detected,
      fallbackYear: new Date().getFullYear(),
      ownerName: detectAccountName(r, detected.headerRow),
    });
  }

  function showWorkbook(wb, name) {
    // Prefer the first sheet that actually has data.
    const sheet = wb.SheetNames.find((n) => sheetToRows(wb.Sheets[n]).length > 1) || wb.SheetNames[0];
    setWorkbook(wb);
    setFileName(name);
    setLocked(null);
    loadSheet(wb, sheet);
  }

  async function openFile(file) {
    setError('');
    setLocked(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const encryption = detectEncryption(bytes);
      if (encryption === 'legacy') {
        setError(
          `"${file.name}" is a password-protected Excel 97–2003 (.xls) file, which this app can’t decrypt. ` +
            'Open it in Excel, then save it as .xlsx (with or without a password) and try again.',
        );
        return;
      }
      if (encryption === 'ooxml') {
        // Some files are encrypted with Excel's built-in default password and open without asking.
        try {
          showWorkbook(readWorkbook(await decryptOoxml(bytes, DEFAULT_PASSWORD)), file.name);
        } catch (e) {
          if (!(e instanceof WrongPasswordError)) throw e;
          setLocked({ file, bytes });
        }
        return;
      }
      showWorkbook(readWorkbook(bytes), file.name);
    } catch (e) {
      console.error(e);
      setError(`Couldn’t read “${file.name}”. Choose the Excel (.xlsx, .xls) or CSV file you downloaded from your bank.`);
    }
  }

  async function unlock(password) {
    setBusy(true);
    try {
      const plain = await decryptOoxml(locked.bytes, password);
      showWorkbook(readWorkbook(plain), locked.file.name);
      return null;
    } catch (e) {
      if (e instanceof WrongPasswordError) return 'Wrong password. Check the email from your bank for the password format; passwords are case-sensitive.';
      console.error(e);
      return `Could not decrypt "${locked.file.name}": ${e.message}`;
    } finally {
      setBusy(false);
    }
  }

  async function openSample(name) {
    const res = await fetch(`./${name}`);
    openFile(new File([await res.blob()], name));
  }

  function reset() {
    setWorkbook(null);
    setRows([]);
    setSettings(null);
    setFileName('');
    setLocked(null);
  }

  const ownerName = prefs.ownerName ?? settings?.ownerName ?? '';
  const transactions = useMemo(
    () =>
      settings
        ? categorize(buildTransactions(rows, settings), { ownerName, overrides: prefs.overrides })
        : [],
    [rows, settings, ownerName, prefs.overrides],
  );

  return (
    <div className="app">
      <a className="skip-link" href="#main">Skip to Content</a>
      <header className="topbar">
        <h1>Bank Statement Reader</h1>
        {workbook && (
          <div className="file-info">
            <span title={fileName}>{fileName}</span>
            <button className="link" onClick={reset}>Open Another File</button>
          </div>
        )}
      </header>

      <main id="main">
        {locked ? (
          <PasswordPrompt
            fileName={locked.file.name}
            busy={busy}
            onSubmit={unlock}
            onCancel={() => setLocked(null)}
          />
        ) : !workbook ? (
          <>
            <div className="hero">
              <h2>See Where Every Rupiah Goes</h2>
              <p>
                Open your bank statement and follow your money from salary to the shops you
                paid, including QRIS, e-wallet and virtual account payments.
              </p>
            </div>
            <FileDrop onFile={openFile} onSample={openSample} />
            {error && <p className="error" role="alert">{error}</p>}
            {preview && (
              <MoneyFlow
                transactions={preview}
                notSpending={DEFAULT_NOT_SPENDING}
                groupBy="category"
                title="What You’ll See"
              />
            )}
          </>
        ) : (
          <>
            <Settings
              workbook={workbook}
              sheetName={sheetName}
              onSheet={(n) => loadSheet(workbook, n)}
              rows={rows}
              settings={settings}
              onChange={setSettings}
              found={transactions.length}
            />
            {transactions.length === 0 ? (
              <p className="empty">
                No transactions found with these settings. Check the header row and that
                the date and amount columns are mapped.
              </p>
            ) : (
              <Results
                transactions={transactions}
                fileName={fileName}
                prefs={prefs}
                onPrefs={setPrefs}
                detectedOwner={settings.ownerName}
              />
            )}
          </>
        )}
      </main>
      <footer>Files are read in your browser and never uploaded anywhere.</footer>
    </div>
  );
}

function FileDrop({ onFile, onSample }) {
  const [over, setOver] = useState(false);
  const input = useRef(null);
  return (
    <section
      className={`drop ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]);
      }}
    >
      <h2>Open a Bank Statement</h2>
      <p>
        Drop an Excel or CSV export from your bank here (.xlsx, .xls or .csv).
        <br />
        Password-protected .xlsx files are supported.
      </p>
      <div className="drop-actions">
        <button className="primary" onClick={() => input.current.click()}>Choose File</button>
        <button onClick={() => onSample('sample-statement.xlsx')}>Try a Sample Statement</button>
        <button onClick={() => onSample('sample-statement-encrypted.xlsx')}>
          Try an Encrypted Sample (password: rahasia123)
        </button>
      </div>
      <input
        ref={input}
        type="file"
        name="statement"
        accept=".xlsx,.xls,.xlsm,.csv,.ods"
        hidden
        onChange={(e) => {
          if (e.target.files[0]) onFile(e.target.files[0]);
          e.target.value = '';
        }}
      />
    </section>
  );
}

function PasswordPrompt({ fileName, busy, onSubmit, onCancel }) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const field = useRef(null);
  // Focus the field for mouse users only; on phones it would pop the keyboard over the page.
  const autoFocus = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches;
  return (
    <form
      className="panel unlock"
      onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        const err = password ? await onSubmit(password) : 'Enter the password to open this file.';
        if (err) {
          setError(err);
          field.current?.focus();
        }
      }}
    >
      <h2>This File Is Password-Protected</h2>
      <p className="muted">
        Enter the password for <strong>{fileName}</strong>. Your bank usually says what it
        is in the email the statement came with. It’s used only in this browser tab.
      </p>
      <label htmlFor="pw">Password</label>
      <div className="pw-row">
        <input
          id="pw"
          ref={field}
          name="password"
          type={show ? 'text' : 'password'}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error ? 'pw-error' : undefined}
        />
        <button type="button" onClick={() => setShow(!show)} aria-pressed={show}>
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
      {error && <p id="pw-error" className="error left" role="alert">{error}</p>}
      <div className="unlock-actions">
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Unlocking…' : 'Unlock'}
        </button>
        <button type="button" onClick={onCancel}>Choose a Different File</button>
      </div>
    </form>
  );
}

function Settings({ workbook, sheetName, onSheet, rows, settings, onChange, found }) {
  const [open, setOpen] = useState(false);
  const header = rows[settings.headerRow] || [];
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const columns = Array.from({ length: width }, (_, i) => ({
    index: i,
    label: `${colName(i)}${header[i] !== '' && header[i] != null ? ` – ${cellText(header[i])}` : ''}`,
  }));
  const set = (patch) => onChange({ ...settings, ...patch });
  const setRole = (role, col) => set({ mapping: { ...settings.mapping, [role]: col } });
  const previewStart = Math.max(0, settings.headerRow - 2);
  const preview = rows.slice(previewStart, previewStart + 10);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <strong>{found}</strong> transactions read from{' '}
          {workbook.SheetNames.length > 1 ? (
            <select aria-label="Sheet" value={sheetName} onChange={(e) => onSheet(e.target.value)}>
              {workbook.SheetNames.map((n) => <option key={n}>{n}</option>)}
            </select>
          ) : (
            <span>sheet “{sheetName}”</span>
          )}
        </div>
        <button onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Hide Column Settings' : 'Adjust Columns'}
        </button>
      </div>

      {open && (
        <div className="settings">
          <div className="grid">
            <label>
              Header row
              <input
                type="number"
                name="headerRow"
                min={1}
                max={rows.length}
                value={settings.headerRow + 1}
                onChange={(e) => set({ headerRow: Math.max(0, Math.min(rows.length - 1, +e.target.value - 1)) })}
              />
            </label>
            {ROLES.map((role) => (
              <label key={role}>
                {ROLE_LABELS[role]}
                <select value={settings.mapping[role]} onChange={(e) => setRole(role, +e.target.value)}>
                  <option value={-1}>— none —</option>
                  {columns.map((c) => <option key={c.index} value={c.index}>{c.label}</option>)}
                </select>
              </label>
            ))}
            <label>
              Number format
              <select value={settings.decimal} onChange={(e) => set({ decimal: e.target.value })}>
                <option value=",">1.234.567,89</option>
                <option value=".">1,234,567.89</option>
                <option value="auto">Guess per cell</option>
              </select>
            </label>
            <label>
              Date format
              <select value={settings.dateOrder} onChange={(e) => set({ dateOrder: e.target.value })}>
                <option value="dmy">Day/Month/Year</option>
                <option value="mdy">Month/Day/Year</option>
              </select>
            </label>
            <label>
              Year for dates without one
              <input
                type="number"
                name="fallbackYear"
                value={settings.fallbackYear}
                onChange={(e) => set({ fallbackYear: +e.target.value })}
              />
            </label>
          </div>
          <p className="hint">
            Use either Debit + Credit columns, or a single Amount column. With a single
            column, money out is taken from a minus sign, a DB/CR suffix, or the DB/CR
            indicator column.
          </p>
          <div className="table-wrap">
            <table className="raw">
              <thead>
                <tr>
                  <th>Row</th>
                  {columns.map((c) => <th key={c.index}>{colName(c.index)}</th>)}
                </tr>
              </thead>
              <tbody>
                {preview.map((r, i) => (
                  <tr key={i} className={previewStart + i === settings.headerRow ? 'is-header' : ''}>
                    <td>{previewStart + i + 1}</td>
                    {columns.map((c) => <td key={c.index}>{cellText(r[c.index])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function Results({ transactions, fileName, prefs, onPrefs, detectedOwner }) {
  const [tab, setTab] = useState('spending');
  const [query, setQuery] = useState('');
  const [direction, setDirection] = useState('all');
  const [month, setMonth] = useState('all');
  const [category, setCategory] = useState('all');
  const [drill, setDrill] = useState(null); // { channel } or { merchant } from the Spending tab
  const [sort, setSort] = useState({ key: 'date', dir: 1 });

  function showTransactions(filter) {
    setQuery('');
    setDirection(filter.direction || 'out');
    setMonth(filter.month || 'all');
    setCategory(filter.category || 'all');
    setDrill(filter.channel ? { channel: filter.channel } : filter.merchant ? { merchant: filter.merchant } : null);
    setSort({ key: 'date', dir: 1 }); // a drill-down always reads oldest to newest
    setTab('transactions');
    window.scrollTo({ top: 0 });
  }

  const summary = useMemo(() => summarize(transactions), [transactions]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = transactions.filter((t) => {
      if (direction === 'in' && t.amount <= 0) return false;
      if (direction === 'out' && t.amount >= 0) return false;
      if (month !== 'all' && monthKey(t.date) !== month) return false;
      if (category !== 'all' && t.category !== category) return false;
      if (drill?.channel && t.channel !== drill.channel) return false;
      if (drill?.merchant && t.merchantKey !== drill.merchant) return false;
      return !q || t.description.toLowerCase().includes(q) || t.category.toLowerCase().includes(q);
    });
    const val = (t) => (sort.key === 'date' ? t.date.getTime() : sort.key === 'amount' ? t.amount : t.description);
    return [...list].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (x < y ? -1 : x > y ? 1 : a.id - b.id) * sort.dir;
    });
  }, [transactions, query, direction, month, category, drill, sort]);

  const visibleTotal = visible.reduce((s, t) => s + t.amount, 0);
  const maxMonth = Math.max(...summary.months.map((m) => Math.max(m.moneyIn, m.moneyOut)), 1);

  function download() {
    const blob = new Blob([toCsv(visible)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName.replace(/\.[^.]+$/, '') + '-transactions.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const sortBy = (key) => setSort((s) => ({ key, dir: s.key === key ? -s.dir : key === 'amount' ? -1 : 1 }));
  const arrow = (key) => (sort.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : '');
  const ariaSort = (key) => (sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none');

  return (
    <>
      <section className="stats">
        <Stat label="Money in" value={fmtMoney(summary.moneyIn)} tone="in" />
        <Stat label="Money out" value={fmtMoney(summary.moneyOut)} tone="out" />
        <Stat label="Net" value={fmtMoney(summary.net)} tone={summary.net >= 0 ? 'in' : 'out'} />
        <Stat
          label="Period"
          value={summary.from ? `${dateFmt.format(summary.from)} – ${dateFmt.format(summary.to)}` : '—'}
          small
        />
        {summary.closingBalance !== null && <Stat label="Last balance" value={fmtMoney(summary.closingBalance)} />}
      </section>

      <div className="tabs" role="tablist" aria-label="View">
        {[['spending', 'Spending'], ['transactions', 'Transactions']].map(([v, l]) => (
          <button key={v} role="tab" aria-selected={tab === v} onClick={() => setTab(v)}>{l}</button>
        ))}
      </div>

      {tab === 'spending' && (
        <Spending
          transactions={transactions}
          prefs={prefs}
          onPrefs={onPrefs}
          ownerName={detectedOwner}
          onDrill={showTransactions}
        />
      )}

      {tab === 'transactions' && summary.months.length > 0 && (
        <section className="panel">
          <h2>By Month</h2>
          <div className="table-wrap">
            <table className="months cards">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="num">In</th>
                  <th className="num">Out</th>
                  <th className="num">Net</th>
                  <th className="num">Count</th>
                  <th className="bars-col" aria-hidden="true"></th>
                </tr>
              </thead>
              <tbody>
                {summary.months.map((m) => {
                  const [y, mo] = m.key.split('-').map(Number);
                  return (
                    <tr key={m.key}>
                      <td>
                        <button className="link" onClick={() => setMonth(month === m.key ? 'all' : m.key)}>
                          {monthFmt.format(new Date(y, mo - 1, 1))}
                        </button>
                      </td>
                      <td className="num in">{fmtMoney(m.moneyIn)}</td>
                      <td className="num out">{fmtMoney(m.moneyOut)}</td>
                      <td className={`num ${m.moneyIn - m.moneyOut >= 0 ? 'in' : 'out'}`}>
                        {fmtMoney(m.moneyIn - m.moneyOut)}
                      </td>
                      <td className="num">{m.count}</td>
                      <td className="bars-col" aria-hidden="true">
                        <div className="bar in" style={{ width: `${(m.moneyIn / maxMonth) * 100}%` }} />
                        <div className="bar out" style={{ width: `${(m.moneyOut / maxMonth) * 100}%` }} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'transactions' && (
      <section className="panel">
        <div className="toolbar">
          <input
            type="search"
            name="q"
            placeholder="Search descriptions…"
            aria-label="Search descriptions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="segmented" role="group" aria-label="Direction">
            {[['all', 'All'], ['in', 'Money in'], ['out', 'Money out']].map(([v, l]) => (
              <button key={v} aria-pressed={direction === v} onClick={() => setDirection(v)}>{l}</button>
            ))}
          </div>
          <select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="all">All months</option>
            {summary.months.map((m) => {
              const [y, mo] = m.key.split('-').map(Number);
              return <option key={m.key} value={m.key}>{monthFmt.format(new Date(y, mo - 1, 1))}</option>;
            })}
          </select>
          <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="all">All categories</option>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <button onClick={download}>Download CSV</button>
        </div>
        {drill && (
          <p className="chip">
            Only {drill.channel ? CHANNELS[drill.channel] : visible[0]?.merchant || drill.merchant}
            <button className="link" onClick={() => setDrill(null)}>Show all</button>
          </p>
        )}
        <p className="count">
          Showing {visible.length} of {transactions.length} · total {fmtMoney(visibleTotal)}
        </p>
        <div className="table-wrap tall">
          <table className="tx cards">
            <thead>
              <tr>
                <th aria-sort={ariaSort('date')}><button onClick={() => sortBy('date')}>Date{arrow('date')}</button></th>
                <th aria-sort={ariaSort('description')}>
                  <button onClick={() => sortBy('description')}>Description{arrow('description')}</button>
                </th>
                <th className="num" aria-sort={ariaSort('amount')}>
                  <button onClick={() => sortBy('amount')}>Amount{arrow('amount')}</button>
                </th>
                <th>Category</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((t) => (
                <tr key={t.id}>
                  <td className="nowrap">{dateFmt.format(t.date)}</td>
                  <td>{t.description || <span className="muted">(no description)</span>}</td>
                  <td className={`num ${t.amount >= 0 ? 'in' : 'out'}`}>
                    {t.amount > 0 ? '+' : ''}{fmtMoney(t.amount)}
                  </td>
                  <td className="nowrap">
                    {t.category}
                    <span className="sub">{CHANNELS[t.channel]}</span>
                  </td>
                  <td className="num muted">{t.balance !== null ? fmtMoney(t.balance) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      )}
    </>
  );
}

function Stat({ label, value, tone, small }) {
  return (
    <div className={`stat ${tone || ''}`}>
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${small ? 'small' : ''}`}>{value}</span>
    </div>
  );
}
