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
import {
  CATEGORIES,
  CHANNELS,
  DEFAULT_NOT_SPENDING,
  INCOME_CATEGORIES,
  SPENDING_CATEGORIES,
  applySubcategories,
  categorize,
  listSubcategories,
  recategorize,
  setSubcategory,
} from './categorize.js';
import Spending, { monthKey } from './Spending.jsx';
import MoneyFlow from './MoneyFlow.jsx';
import TagInput from './TagInput.jsx';
import { DEFAULT_PASSWORD, WrongPasswordError, decryptOoxml, detectEncryption } from './decrypt.js';
import { clearSession, loadSession, saveSession } from './session.js';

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
    if (saved) return { notSpending: DEFAULT_NOT_SPENDING, overrides: {}, subcategories: {}, ...saved };
  } catch {
    // ignore unreadable settings
  }
  return { notSpending: DEFAULT_NOT_SPENDING, overrides: {}, subcategories: {}, ownerName: null };
}

export default function App() {
  const [fileName, setFileName] = useState('');
  const [workbook, setWorkbook] = useState(null);
  const [sheetName, setSheetName] = useState('');
  const [rows, setRows] = useState([]);
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const [locked, setLocked] = useState(null); // { file, bytes } waiting for a password
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(''); // file name while parsing/decrypting
  const [restoring, setRestoring] = useState(true);
  const [closedSession, setClosedSession] = useState(null); // in-tab undo after "Close statement"
  const [prefs, setPrefs] = useState(loadPrefs);
  const [preview, setPreview] = useState(null); // sample statement shown on the start page
  const [tab, setTab] = useState(() => (typeof window !== 'undefined' && decodeView(window.location.hash)?.tab) || 'spending');
  const [columnsOpen, setColumnsOpen] = useState(false);
  const fileInput = useRef(null);
  const sessionBytesRef = useRef(null);
  const tabRefs = useRef({});
  const selectTabRef = useRef(null);
  const goOverviewRef = useRef(null);
  const pickFile = () => fileInput.current?.click();

  useEffect(() => {
    let cancelled = false;
    loadSession()
      .then((saved) => {
        if (cancelled || !saved) return;
        const wb = readWorkbook(saved.bytes);
        const sheet = wb.Sheets[saved.sheetName]
          ? saved.sheetName
          : wb.SheetNames.find((n) => sheetToRows(wb.Sheets[n]).length > 1) || wb.SheetNames[0];
        const r = sheetToRows(wb.Sheets[sheet]);
        const det = autoDetect(r);
        const restoredSettings =
          saved.settings && sheet === saved.sheetName
            ? saved.settings
            : {
                ...det,
                fallbackYear: new Date().getFullYear(),
                ownerName: detectAccountName(r, det.headerRow),
              };
        sessionBytesRef.current = saved.bytes;
        setWorkbook(wb);
        setFileName(saved.fileName);
        setSheetName(sheet);
        setRows(r);
        setSettings(restoredSettings);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!workbook || !fileName || !sheetName || !settings || !sessionBytesRef.current) return;
    saveSession({ fileName, bytes: sessionBytesRef.current, sheetName, settings });
  }, [workbook, fileName, sheetName, settings]);
  useEffect(() => {
    let cancelled = false;
    fetch('./sample-statement.xlsx')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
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
  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      setStorageWarning('');
    } catch {
      setStorageWarning('Could not save your categories in browser storage (storage may be full or restricted). Changes still apply in this tab.');
    }
  }, [prefs]);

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

  function showWorkbook(wb, name, plainBytes) {
    // Prefer the first sheet that actually has data.
    const sheet = wb.SheetNames.find((n) => sheetToRows(wb.Sheets[n]).length > 1) || wb.SheetNames[0];
    sessionBytesRef.current = plainBytes;
    setClosedSession(null);
    setWorkbook(wb);
    setFileName(name);
    setLocked(null);
    loadSheet(wb, sheet);
  }

  async function openFile(file) {
    setError('');
    setLocked(null);
    setOpening(file.name);
    try {
      // Yield a frame so "Opening…" renders before synchronous crypto/Excel parsing.
      await new Promise((r) => setTimeout(r, 0));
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
          const plain = await decryptOoxml(bytes, DEFAULT_PASSWORD);
          showWorkbook(readWorkbook(plain), file.name, plain);
        } catch (e) {
          if (!(e instanceof WrongPasswordError)) throw e;
          setLocked({ file, bytes });
        }
        return;
      }
      showWorkbook(readWorkbook(bytes), file.name, bytes);
    } catch (e) {
      console.error(e);
      setError(`Couldn’t read “${file.name}”. Choose the Excel (.xlsx, .xls) or CSV file you downloaded from your bank.`);
    } finally {
      setOpening('');
    }
  }

  async function unlock(password) {
    setBusy(true);
    try {
      await new Promise((r) => setTimeout(r, 0));
      const plain = await decryptOoxml(locked.bytes, password);
      showWorkbook(readWorkbook(plain), locked.file.name, plain);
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
    setError('');
    setOpening(name);
    try {
      const res = await fetch(`./${name}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      await openFile(new File([blob], name));
    } catch (e) {
      console.error(e);
      setOpening('');
      setError(`Couldn’t load the sample file “${name}”. Check your connection or choose a statement file from your device.`);
    }
  }

  function closeStatement() {
    if (workbook && sessionBytesRef.current) {
      setClosedSession({
        fileName,
        bytes: sessionBytesRef.current,
        sheetName,
        settings,
      });
    }
    sessionBytesRef.current = null;
    clearSession();
    setWorkbook(null);
    setRows([]);
    setSettings(null);
    setFileName('');
    setLocked(null);
    setColumnsOpen(false);
    setTab('spending');
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#view=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }

  function reopenClosed() {
    if (!closedSession) return;
    const wb = readWorkbook(closedSession.bytes);
    sessionBytesRef.current = closedSession.bytes;
    setWorkbook(wb);
    setFileName(closedSession.fileName);
    setSheetName(closedSession.sheetName);
    setRows(sheetToRows(wb.Sheets[closedSession.sheetName]));
    setSettings(closedSession.settings);
    setClosedSession(null);
  }

  function onBrandClick() {
    if (locked) {
      setLocked(null);
      return;
    }
    if (goOverviewRef.current) goOverviewRef.current();
    else setTab('spending');
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
  }

  const ownerName = prefs.ownerName ?? settings?.ownerName ?? '';
  const subcategories = useMemo(() => listSubcategories(prefs.subcategories), [prefs.subcategories]);
  const rawTransactions = useMemo(
    () => (settings ? buildTransactions(rows, settings) : []),
    [rows, settings],
  );
  const baseCategorized = useMemo(
    () => categorize(rawTransactions, { ownerName, overrides: prefs.overrides }),
    [rawTransactions, ownerName, prefs.overrides],
  );
  const transactions = useMemo(
    () => applySubcategories(baseCategorized, prefs.subcategories),
    [baseCategorized, prefs.subcategories],
  );

  const navTabs = [
    ['spending', 'Spending'],
    ['transactions', 'Transactions'],
  ];
  const switchTab = (nextTab) => {
    if (selectTabRef.current) selectTabRef.current(nextTab);
    else setTab(nextTab);
  };
  const onNavTabKeyDown = (e, idx) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const nextIdx =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? navTabs.length - 1
          : (idx + (e.key === 'ArrowRight' ? 1 : -1) + navTabs.length) % navTabs.length;
    const [nextId] = navTabs[nextIdx];
    switchTab(nextId);
    tabRefs.current[nextId]?.focus();
  };
  const isLanding = !restoring && !workbook && !locked;

  return (
    <div className="app">
      <a className="skip-link" href="#main">Skip to content</a>
      <input
        ref={fileInput}
        type="file"
        name="statement"
        accept=".xlsx,.xls,.xlsm,.csv,.ods"
        hidden
        onChange={(e) => {
          if (e.target.files[0]) openFile(e.target.files[0]);
          e.target.value = '';
        }}
      />
      <header className={`topbar${isLanding ? ' is-landing' : ''}`}>
        <div className="topbar-inner">
          <div className="brand">
            {workbook || locked ? (
              <button
                className="brand-button"
                onClick={onBrandClick}
                aria-label={locked ? 'Bank Statement Reader, cancel password prompt' : 'Bank Statement Reader, go to overview'}
              >
                <h1>Bank Statement Reader</h1>
              </button>
            ) : (
              <div className="brand-lockup">
                <h1>Bank Statement Reader</h1>
              </div>
            )}
          </div>

          {workbook && !locked && transactions.length > 0 && (
            <div className="nav-tabs" role="tablist" aria-label="View">
              {navTabs.map(([v, l], idx) => (
                <button
                  key={v}
                  id={`tab-${v}`}
                  ref={(el) => {
                    tabRefs.current[v] = el;
                  }}
                  role="tab"
                  aria-selected={tab === v}
                  aria-controls={`panel-${v}`}
                  tabIndex={tab === v ? 0 : -1}
                  onClick={() => switchTab(v)}
                  onKeyDown={(e) => onNavTabKeyDown(e, idx)}
                >
                  {l}
                </button>
              ))}
            </div>
          )}

          <nav className="topbar-actions" aria-label="Primary">
            {locked ? (
              <div className="file-info">
                <span className="file-pill" title={locked.file.name}>{locked.file.name}</span>
                <button className="nav-glass" onClick={() => setLocked(null)}>Cancel</button>
              </div>
            ) : workbook ? (
              <div className="file-info">
                <span className="file-pill" title={`Saved in this browser: ${fileName}`}>{fileName}</span>
                <button className="nav-glass" disabled={!!opening} onClick={pickFile}>
                  {opening ? 'Opening…' : 'Switch file'}
                </button>
                <button className="nav-link close-session" onClick={closeStatement}>
                  Close
                </button>
              </div>
            ) : !restoring ? (
              <>
                <button className="nav-link" disabled={!!opening} onClick={() => openSample('sample-statement.xlsx')}>
                  Try sample
                </button>
                <button className="nav-glass" disabled={!!opening} onClick={pickFile}>
                  {opening ? 'Opening…' : 'Open file'}
                </button>
              </>
            ) : null}
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1} className={isLanding ? 'is-landing' : ''}>
        {restoring ? (
          <div className="page-container">
            <p className="muted" role="status">Restoring saved statement…</p>
          </div>
        ) : isLanding ? (
          <>
            <StartHero
              onPick={pickFile}
              onFile={openFile}
              onSample={openSample}
              opening={opening}
              error={error}
              closedSession={closedSession}
              onReopen={reopenClosed}
            />
            <div className="page-container">
              {storageWarning && <p className="notice" role="status">{storageWarning}</p>}
              {preview && (
                <MoneyFlow
                  transactions={preview}
                  notSpending={DEFAULT_NOT_SPENDING}
                  groupBy="category"
                  title="Live preview"
                />
              )}
            </div>
          </>
        ) : (
          <div className="page-container">
            {storageWarning && <p className="notice" role="status">{storageWarning}</p>}
            {error && <p className="error left" role="alert">{error}</p>}
            {locked ? (
              <PasswordPrompt
                fileName={locked.file.name}
                busy={busy}
                onSubmit={unlock}
                onCancel={() => setLocked(null)}
              />
            ) : transactions.length === 0 ? (
              <>
                <Settings
                  workbook={workbook}
                  sheetName={sheetName}
                  onSheet={(n) => loadSheet(workbook, n)}
                  rows={rows}
                  settings={settings}
                  onChange={setSettings}
                  found={transactions.length}
                  open={columnsOpen}
                  onToggle={() => setColumnsOpen((o) => !o)}
                />
                <p className="empty">
                  No transactions found with these settings. Check the header row and that
                  the date and amount columns are mapped.
                </p>
              </>
            ) : (
              <Results
                transactions={transactions}
                fileName={fileName}
                prefs={prefs}
                onPrefs={setPrefs}
                detectedOwner={settings.ownerName}
                subcategories={subcategories}
                tab={tab}
                setTab={setTab}
                selectTabRef={selectTabRef}
                goOverviewRef={goOverviewRef}
                columnSettings={
                  <Settings
                    workbook={workbook}
                    sheetName={sheetName}
                    onSheet={(n) => loadSheet(workbook, n)}
                    rows={rows}
                    settings={settings}
                    onChange={setSettings}
                    found={transactions.length}
                    open={columnsOpen}
                    onToggle={() => setColumnsOpen((o) => !o)}
                    embedded
                  />
                }
              />
            )}
          </div>
        )}
      </main>
      <footer>
        <div className="footer-inner">
          <span className="footer-brand">Bank Statement Reader</span>
          <p className="footer-note">
            Files are decrypted and parsed locally in your browser. Nothing is uploaded.
          </p>
        </div>
      </footer>
    </div>
  );
}

function StartHero({ onPick, onFile, onSample, opening, error, closedSession, onReopen }) {
  const [over, setOver] = useState(false);
  return (
    <section className="night-hero" aria-label="Open a bank statement">
      <div className="night-hero-inner">
        <div className="night-hero-copy">
          {closedSession && (
            <p className="closed-banner" role="status">
              Closed “{closedSession.fileName}”.{' '}
              <button className="nav-tint btn-sm" onClick={onReopen}>
                Reopen statement
              </button>
            </p>
          )}
          <h2>See where every rupiah goes.</h2>
          <p className="lead">
            Drop an Excel or CSV bank export to trace money from salary through your account to
            shops, payment methods, and your own tags.
          </p>
          <div className="hero-actions">
            <button className="primary" disabled={!!opening} onClick={onPick}>
              {opening ? 'Opening…' : 'Choose statement'}
            </button>
            <button className="nav-glass" disabled={!!opening} onClick={() => onSample('sample-statement.xlsx')}>
              Try sample
            </button>
            <button className="nav-tint" disabled={!!opening} onClick={() => onSample('sample-statement-encrypted.xlsx')}>
              Encrypted sample (rahasia123)
            </button>
          </div>
          {error && <p className="error hero-error" role="alert">{error}</p>}
        </div>

        <div
          className={`night-drop${over ? ' over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            if (!opening && e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]);
          }}
        >
          <p className="night-drop-title">Drop statement file here</p>
          <ul className="night-drop-list">
            <li>Excel statements (.xlsx, .xls)</li>
            <li>Password-protected .xlsx (decrypted locally)</li>
            <li>CSV exports with auto-detected columns</li>
          </ul>
          <button className="nav-glass" disabled={!!opening} onClick={onPick}>
            {opening ? 'Opening…' : 'Browse device'}
          </button>
        </div>
      </div>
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
      <h2>This file is password-protected</h2>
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
        <button type="button" onClick={onCancel}>Choose a different file</button>
      </div>
    </form>
  );
}

function Settings({ workbook, sheetName, onSheet, rows, settings, onChange, found, open, onToggle, embedded = false }) {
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

  const body = (
    <>
      <div className="panel-head">
        <div className="sheet-meta">
          <strong>{found}</strong> transactions from{' '}
          {workbook.SheetNames.length > 1 ? (
            <label className="field-inline">
              <span>Sheet</span>
              <select value={sheetName} onChange={(e) => onSheet(e.target.value)}>
                {workbook.SheetNames.map((n) => <option key={n}>{n}</option>)}
              </select>
            </label>
          ) : (
            <span>sheet “{sheetName}”</span>
          )}
        </div>
        <button className="btn-sm" onClick={onToggle} aria-expanded={open}>
          {open ? 'Hide columns' : 'Adjust columns'}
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
                  <option value={-1}>(none)</option>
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
    </>
  );

  return embedded ? <div className="ledger-settings">{body}</div> : <section className="panel">{body}</section>;
}

const PAGE_SIZE = 200;
const VALID_SECTIONS = ['flow', 'breakdown', 'income', 'shops', 'category2', 'monthly', 'settings'];
const DEFAULT_VIEW = {
  tab: 'spending',
  section: 'flow',
  txView: 'list',
  direction: 'all',
  month: 'all',
  category: 'all',
  category2: 'all',
  drill: null,
};

function encodeView(v) {
  const p = new URLSearchParams();
  p.set('tab', v.tab);
  if (v.tab === 'spending' && v.section && v.section !== 'flow') {
    p.set('sec', v.section);
  }
  if (v.tab === 'transactions') {
    if (v.txView === 'months') p.set('txv', 'months');
    if (v.direction !== 'all') p.set('dir', v.direction);
    if (v.month !== 'all') p.set('month', v.month);
    if (v.category !== 'all') p.set('cat', v.category);
    if (v.category2 !== 'all') p.set('cat2', v.category2);
    if (v.drill?.primaryTag !== undefined) p.set('ptag', v.drill.primaryTag);
    if (v.drill?.channel) p.set('channel', v.drill.channel);
    if (v.drill?.merchant) {
      p.set('merchant', v.drill.merchant);
      if (v.drill.label) p.set('mlabel', v.drill.label);
    }
  }
  return `#view=${p.toString()}`;
}

function decodeView(hash) {
  if (!hash || !hash.startsWith('#view=')) return null;
  const p = new URLSearchParams(hash.slice(6));
  const tab = p.get('tab') === 'transactions' ? 'transactions' : 'spending';
  const sec = p.get('sec');
  const section = VALID_SECTIONS.includes(sec) ? sec : 'flow';
  const txView = p.get('txv') === 'months' ? 'months' : 'list';
  const channel = p.get('channel');
  const merchant = p.get('merchant');
  const base = channel
    ? { channel, label: CHANNELS[channel] || channel }
    : merchant
      ? { merchant, label: p.get('mlabel') || merchant }
      : null;
  const ptag = p.get('ptag');
  const drill = ptag === null ? base : { ...base, primaryTag: ptag, label: [base?.label, ptag || 'Untagged'].filter(Boolean).join(' · ') };
  return {
    tab,
    section,
    txView,
    direction: p.get('dir') || 'all',
    month: p.get('month') || 'all',
    category: p.get('cat') || 'all',
    category2: p.get('cat2') || 'all',
    drill,
  };
}

function Results({ transactions, fileName, prefs, onPrefs, detectedOwner, subcategories, tab, setTab, selectTabRef, goOverviewRef, columnSettings }) {
  const initial = (typeof window !== 'undefined' && decodeView(window.location.hash)) || DEFAULT_VIEW;
  const [section, setSection] = useState(initial.section);
  const [txView, setTxView] = useState(initial.txView);
  const [query, setQuery] = useState('');
  const [direction, setDirection] = useState(initial.direction);
  const [month, setMonth] = useState(initial.month);
  const [category, setCategory] = useState(initial.category);
  const [category2, setCategory2] = useState(initial.category2);
  const [drill, setDrill] = useState(initial.drill); // { channel, label } or { merchant, label }
  const [sort, setSort] = useState({ key: 'date', dir: 1 });
  const [limit, setLimit] = useState(PAGE_SIZE);
  const txCardRefs = useRef({});

  // Seed initial history entry and restore view state on browser Back/Forward.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const seed = decodeView(window.location.hash) || DEFAULT_VIEW;
    setTab(seed.tab);
    window.history.replaceState(seed, '', encodeView(seed));
    const onPop = (e) => {
      const next = e.state?.tab ? e.state : decodeView(window.location.hash) || DEFAULT_VIEW;
      setTab(next.tab);
      setSection(next.section || 'flow');
      setTxView(next.txView || 'list');
      setDirection(next.direction);
      setMonth(next.month);
      setCategory(next.category);
      setCategory2(next.category2);
      setDrill(next.drill);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [setTab]);

  const pushView = (next) => {
    if (typeof window !== 'undefined') window.history.pushState(next, '', encodeView(next));
  };

  function selectTab(nextTab) {
    if (nextTab === tab) return;
    const next = { tab: nextTab, section, txView, direction, month, category, category2, drill };
    setTab(nextTab);
    pushView(next);
  }
  selectTabRef.current = selectTab;

  if (goOverviewRef) {
    goOverviewRef.current = () => {
      if (tab === 'spending' && section === 'flow') return;
      const next = { tab: 'spending', section: 'flow', txView, direction, month, category, category2, drill };
      setTab('spending');
      setSection('flow');
      pushView(next);
    };
  }

  function selectSection(nextSection) {
    if (nextSection === section) return;
    const next = { tab: 'spending', section: nextSection, txView, direction, month, category, category2, drill };
    setSection(nextSection);
    pushView(next);
  }

  function selectTxView(nextTxView) {
    if (nextTxView === txView) return;
    const next = { tab: 'transactions', section, txView: nextTxView, direction, month, category, category2, drill };
    setTxView(nextTxView);
    pushView(next);
  }

  function showTransactions(filter) {
    let nextDrill = filter.channel
      ? { channel: filter.channel, label: CHANNELS[filter.channel] || filter.channel }
      : filter.merchant
        ? { merchant: filter.merchant, label: filter.merchantLabel || filter.merchant }
        : null;
    // a slice of the diagram groups by first tag, so it opens the payments whose first tag it is
    if (filter.primaryTag !== undefined) {
      nextDrill = { ...nextDrill, primaryTag: filter.primaryTag, label: [nextDrill?.label, filter.primaryTag || 'Untagged'].filter(Boolean).join(' · ') };
    }
    const next = {
      tab: 'transactions',
      section,
      txView: 'list',
      direction: filter.direction || 'out',
      month: filter.month || 'all',
      category: filter.category || 'all',
      category2: filter.category2 || 'all',
      drill: nextDrill,
    };
    setQuery('');
    setTxView('list');
    setDirection(next.direction);
    setMonth(next.month);
    setCategory(next.category);
    setCategory2(next.category2);
    setDrill(next.drill);
    setSort({ key: 'date', dir: 1 }); // a drill-down always reads oldest to newest
    setLimit(PAGE_SIZE);
    setTab('transactions');
    pushView(next);
    window.scrollTo({ top: 0 });
  }

  function resetFilters() {
    setQuery('');
    setDirection('all');
    setMonth('all');
    setCategory('all');
    setCategory2('all');
    setDrill(null);
    setLimit(PAGE_SIZE);
  }

  useEffect(() => {
    setLimit(PAGE_SIZE);
    if (typeof window !== 'undefined' && tab === 'transactions') {
      const cur = { tab, section, txView, direction, month, category, category2, drill };
      window.history.replaceState(cur, '', encodeView(cur));
    }
  }, [tab, section, txView, query, direction, month, category, category2, drill]);

  const summary = useMemo(() => summarize(transactions), [transactions]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = transactions.filter((t) => {
      if (direction === 'in' && t.amount <= 0) return false;
      if (direction === 'out' && t.amount >= 0) return false;
      if (month !== 'all' && monthKey(t.date) !== month) return false;
      if (category !== 'all' && t.category !== category) return false;
      if (category2 === '__unlabeled' && t.tags?.length) return false;
      if (category2 !== 'all' && category2 !== '__unlabeled' && !t.tags?.some((x) => x.toLowerCase() === category2.toLowerCase())) return false;
      if (drill?.primaryTag !== undefined && (t.tags?.[0] || '') !== drill.primaryTag) return false;
      if (drill?.channel && t.channel !== drill.channel) return false;
      if (drill?.merchant && t.merchantKey !== drill.merchant) return false;
      return (
        !q ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.category2.toLowerCase().includes(q)
      );
    });
    const val = (t) => (sort.key === 'date' ? t.date.getTime() : sort.key === 'amount' ? t.amount : t.description);
    return [...list].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (x < y ? -1 : x > y ? 1 : a.id - b.id) * sort.dir;
    });
  }, [transactions, query, direction, month, category, category2, drill, sort]);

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

  const hasFilters = Boolean(
    query.trim() || direction !== 'all' || month !== 'all' || category !== 'all' || category2 !== 'all' || drill,
  );
  const renderedRows = visible.slice(0, limit);

  return (
    <>
      <section className="ledger-head" aria-label="Statement overview">
        <div className="ledger-top">
          <div>
            <p className="ledger-eyebrow">Statement period</p>
            <h2 className="ledger-period">
              {summary.from ? `${dateFmt.format(summary.from)} – ${dateFmt.format(summary.to)}` : fileName}
            </h2>
          </div>
          {columnSettings}
        </div>
        <dl className="ledger-strip">
          <Stat label="Money in" value={fmtMoney(summary.moneyIn)} tone="in" />
          <Stat label="Money out" value={fmtMoney(summary.moneyOut)} tone="out" />
          <Stat label="Net flow" value={fmtMoney(summary.net)} tone={summary.net >= 0 ? 'in' : 'out'} />
          {summary.closingBalance !== null && <Stat label="Last balance" value={fmtMoney(summary.closingBalance)} />}
        </dl>
      </section>

      <div id="panel-spending" role="tabpanel" aria-labelledby="tab-spending" hidden={tab !== 'spending'}>
        <Spending
          transactions={transactions}
          prefs={prefs}
          onPrefs={onPrefs}
          ownerName={detectedOwner}
          onDrill={showTransactions}
          subcategories={subcategories}
          section={section}
          onSection={selectSection}
        />
      </div>

      <div id="panel-transactions" className="tx-panel" role="tabpanel" aria-labelledby="tab-transactions" hidden={tab !== 'transactions'}>
        {tab === 'transactions' && summary.months.length > 0 && (
          <div className="section-deck tx-deck" role="tablist" aria-label="Transaction views">
            {[
              {
                id: 'list',
                title: 'Ledger',
                value: `${visible.length} rows`,
                meta: hasFilters ? `Filtered from ${transactions.length}` : `Total ${fmtMoney(visibleTotal)}`,
                primary: true,
              },
              {
                id: 'months',
                title: 'By month',
                value: `${summary.months.length} ${summary.months.length === 1 ? 'month' : 'months'}`,
                meta: 'Click a month to filter the ledger',
              },
            ].map((card, idx, arr) => (
              <button
                key={card.id}
                id={`tx-tab-${card.id}`}
                ref={(el) => {
                  txCardRefs.current[card.id] = el;
                }}
                role="tab"
                className={`section-card${card.primary ? ' primary-card' : ''}`}
                aria-selected={txView === card.id}
                aria-controls={`tx-subpanel-${card.id}`}
                tabIndex={txView === card.id ? 0 : -1}
                onClick={() => selectTxView(card.id)}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
                  e.preventDefault();
                  const nextIdx =
                    e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? arr.length - 1
                        : (idx + (e.key === 'ArrowRight' ? 1 : -1) + arr.length) % arr.length;
                  const nextId = arr[nextIdx].id;
                  selectTxView(nextId);
                  txCardRefs.current[nextId]?.focus();
                }}
              >
                <span className="section-card-title">{card.title}</span>
                <span className="section-card-value">{card.value}</span>
                <span className="section-card-meta">{card.meta}</span>
              </button>
            ))}
          </div>
        )}

        {tab === 'transactions' && summary.months.length > 0 && txView === 'months' && (
          <section id="tx-subpanel-months" role="tabpanel" aria-labelledby="tx-tab-months" className="panel">
            <h2>By month</h2>
            <p className="hint">Select a month to open its transactions in the ledger.</p>
            <div className="table-wrap card-scroll">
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
                          <button
                            className="link"
                            onClick={() => {
                              setMonth(month === m.key ? 'all' : m.key);
                              selectTxView('list');
                            }}
                          >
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

        {tab === 'transactions' && (summary.months.length === 0 || txView === 'list') && (
          <section
            id="tx-subpanel-list"
            role={summary.months.length > 0 ? 'tabpanel' : undefined}
            aria-labelledby={summary.months.length > 0 ? 'tx-tab-list' : undefined}
            className="panel"
          >
            <div className="toolbar">
              <label className="field-inline search-field">
                <span>Search</span>
                <input
                  type="search"
                  name="q"
                  placeholder="Descriptions, categories…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <div className="segmented" role="group" aria-label="Direction">
                {[['all', 'All'], ['in', 'Money in'], ['out', 'Money out']].map(([v, l]) => (
                  <button key={v} aria-pressed={direction === v} onClick={() => setDirection(v)}>{l}</button>
                ))}
              </div>
              <label className="field-inline">
                <span>Month</span>
                <select value={month} onChange={(e) => setMonth(e.target.value)}>
                  <option value="all">All months</option>
                  {summary.months.map((m) => {
                    const [y, mo] = m.key.split('-').map(Number);
                    return <option key={m.key} value={m.key}>{monthFmt.format(new Date(y, mo - 1, 1))}</option>;
                  })}
                </select>
              </label>
              <label className="field-inline">
                <span>Category</span>
                <select value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="all">All categories</option>
                  {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="field-inline">
                <span>Tag</span>
                <select value={category2} onChange={(e) => setCategory2(e.target.value)}>
                  <option value="all">All tags</option>
                  <option value="__unlabeled">Untagged</option>
                  {subcategories.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              {hasFilters && <button onClick={resetFilters}>Reset filters</button>}
              <button onClick={download}>Download CSV</button>
            </div>
            <datalist id="cat2-tx-options">
              {subcategories.map((s) => <option key={s} value={s} />)}
            </datalist>
            {drill && (
              <p className="chip">
                Only {drill.label || (drill.channel ? CHANNELS[drill.channel] : drill.merchant)}
                <button className="link" onClick={() => setDrill(null)}>Remove filter</button>
              </p>
            )}
            <p className="count">
              Showing {renderedRows.length < visible.length ? `${renderedRows.length} of ${visible.length} matching` : visible.length} of{' '}
              {transactions.length} · total {fmtMoney(visibleTotal)}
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
                    <th>Tags</th>
                    <th className="num">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="tx-empty">
                        No transactions match these filters.{' '}
                        {hasFilters && (
                          <button className="link" onClick={resetFilters}>Reset filters</button>
                        )}
                      </td>
                    </tr>
                  ) : (
                    renderedRows.map((t) => {
                      const choices = t.amount > 0 ? INCOME_CATEGORIES : SPENDING_CATEGORIES;
                      return (
                        <tr key={t.id}>
                          <td className="nowrap">{dateFmt.format(t.date)}</td>
                          <td>{t.description || <span className="muted">(no description)</span>}</td>
                          <td className={`num ${t.amount >= 0 ? 'in' : 'out'}`}>
                            {t.amount > 0 ? '+' : ''}{fmtMoney(t.amount)}
                          </td>
                          <td className="nowrap">
                            <span className="card-field-label">Category</span>
                            <select
                              className={`tx-cat-select${t.category !== t.guessed ? ' changed' : ''}`}
                              aria-label={`Category for ${t.description || t.merchant}, ${dateFmt.format(t.date)}`}
                              value={t.category}
                              onChange={(e) =>
                                onPrefs((p) => ({
                                  ...p,
                                  overrides: recategorize(p.overrides, {
                                    scope: 'payment',
                                    items: [t],
                                    category: e.target.value,
                                  }),
                                }))
                              }
                            >
                              {choices.map((c) => <option key={c}>{c}</option>)}
                            </select>
                            <span className="sub">{CHANNELS[t.channel]}</span>
                          </td>
                          <td>
                            <span className="card-field-label">Tags</span>
                            <TagInput
                              tags={t.tags}
                              listId="cat2-tx-options"
                              ariaLabel={`Tags for ${t.description || t.merchant}, ${dateFmt.format(t.date)}`}
                              onCommit={(next) =>
                                onPrefs((p) => ({
                                  ...p,
                                  subcategories: setSubcategory(p.subcategories, { items: [t], category2: next }),
                                }))
                              }
                            />
                          </td>
                          <td className="num muted">{t.balance !== null ? fmtMoney(t.balance) : ''}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {visible.length > limit && (
              <div className="tx-more">
                <button onClick={() => setLimit((n) => n + PAGE_SIZE)}>
                  Show {Math.min(PAGE_SIZE, visible.length - limit)} more
                </button>
                <button className="link" onClick={() => setLimit(visible.length)}>
                  Show all {visible.length}
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}

function Stat({ label, value, tone }) {
  return (
    <div className={`ledger-cell ${tone || ''}`}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
