import { useMemo, useState } from 'react';
import { CHANNELS, CHANNEL_HINTS, INCOME_CATEGORIES, SPENDING_CATEGORIES, groupIncome, groupSpending, recategorize } from './categorize.js';
import MoneyFlow from './MoneyFlow.jsx';

const moneyFmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const monthFmt = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short' });
const longMonthFmt = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long' });
const fmt = (n) => moneyFmt.format(Math.round(n));
const pct = (n, total) => (total ? `${Math.round((n / total) * 100)}%` : '');
export const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthLabel = (key, f = monthFmt) => {
  const [y, m] = key.split('-').map(Number);
  return f.format(new Date(y, m - 1, 1));
};

function describeOverrides(overrides) {
  const keys = Object.keys(overrides);
  const payments = keys.filter((k) => k.startsWith('tx:')).length;
  const names = keys.length - payments;
  return [
    names && `${names} ${names === 1 ? 'name' : 'names'}`,
    payments && `${payments} single ${payments === 1 ? 'payment' : 'payments'}`,
  ].filter(Boolean).join(' and ');
}

export default function Spending({ transactions, prefs, onPrefs, ownerName, onDrill }) {
  const [month, setMonth] = useState('all');
  const [flowBy, setFlowBy] = useState('category');
  const [undo, setUndo] = useState(null); // categories before the last reset
  const { notSpending, overrides } = prefs;

  const months = useMemo(() => [...new Set(transactions.map((t) => monthKey(t.date)))].sort(), [transactions]);
  const inPeriod = useMemo(
    () => (month === 'all' ? transactions : transactions.filter((t) => monthKey(t.date) === month)),
    [transactions, month],
  );
  const byCategory = useMemo(() => groupSpending(inPeriod, 'category', notSpending), [inPeriod, notSpending]);
  const byChannel = useMemo(() => groupSpending(inPeriod, 'channel', notSpending), [inPeriod, notSpending]);
  const byMerchant = useMemo(() => groupSpending(inPeriod, 'merchantKey', notSpending), [inPeriod, notSpending]);
  const total = byCategory.reduce((s, g) => s + g.total, 0);
  const excluded = useMemo(() => {
    const out = new Map();
    for (const t of inPeriod) {
      if (t.amount < 0 && notSpending.includes(t.category)) out.set(t.category, (out.get(t.category) || 0) - t.amount);
    }
    return [...out.entries()];
  }, [inPeriod, notSpending]);
  const qris = byChannel.find((g) => g.key === 'qris');
  const incomeByCategory = useMemo(() => groupIncome(inPeriod, 'category', ['Between my accounts', 'Savings & investment']), [inPeriod]);
  const work = incomeByCategory.find((g) => g.key === 'Salary & work income');
  const travel = incomeByCategory.find((g) => g.key === 'Business travel reimbursement');

  const setOverride = (key, category, guessed) => {
    const next = { ...overrides };
    if (category === guessed) delete next[key];
    else next[key] = category;
    onPrefs({ ...prefs, overrides: next });
  };

  return (
    <div className="spending">
      <div className="toolbar">
        <label className="inline">
          Period{' '}
          <select value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="all">All months</option>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m, longMonthFmt)}</option>)}
          </select>
        </label>
      </div>

      <MoneyFlow
        transactions={inPeriod}
        notSpending={notSpending}
        groupBy={flowBy}
        onGroupBy={setFlowBy}
        onDrill={(filter) => onDrill({ ...filter, month })}
        onRecategorize={(change) => {
          const before = overrides;
          onPrefs((p) => ({ ...p, overrides: recategorize(p.overrides, change) }));
          return () => onPrefs((p) => ({ ...p, overrides: before }));
        }}
      />

      <section className="stats">
        <Tile label="Spending" value={fmt(total)} note={`${byCategory.reduce((s, g) => s + g.count, 0)} payments`} />
        {month === 'all' && months.length > 1 && (
          <Tile label="Average per month" value={fmt(total / months.length)} note={`over ${months.length} months`} />
        )}
        {byCategory[0] && (
          <Tile label="Biggest category" value={byCategory[0].key} note={`${fmt(byCategory[0].total)} · ${pct(byCategory[0].total, total)}`} small />
        )}
 {work && (
          <Tile
            label="Salary & work income"
            value={fmt(work.total)}
            note={travel ? `+ ${fmt(travel.total)} travel reimbursed` : `${work.count} payments`}
          />
        )}
        {qris && <Tile label="Paid by QRIS" value={fmt(qris.total)} note={`${qris.count} payments · ${pct(qris.total, total)}`} />}
      </section>
      {excluded.length > 0 && (
        <p className="count">
          Not counted as spending:{' '}
          {excluded.map(([c, v], i) => (
            <span key={c}>{i > 0 && ' · '}{c} {fmt(v)}</span>
          ))}
          . Change this under “Settings” below.
        </p>
      )}

      <div className="two-col">
        <section className="panel">
          <h2>Where Your Money Went</h2>
          <BarList groups={byCategory} total={total} label={(g) => g.key} onDrill={(g) => onDrill({ category: g.key, month })} />
        </section>
        <section className="panel">
          <h2>How You Paid</h2>
          <p className="hint">Click a payment method to see where the money went.</p>
          <BarList
            groups={byChannel}
            total={total}
            label={(g) => CHANNELS[g.key]}
            onDrill={(g) => onDrill({ channel: g.key, month })}
            expand={(g) => groupSpending(g.items, 'merchantKey', [])}
            hints={CHANNEL_HINTS}
          />
        </section>
      </div>

      <MoneyIn
        transactions={inPeriod}
        byCategory={incomeByCategory}
        onOverride={(key, category, guessed) => setOverride(`in:${key}`, category, guessed)}
        onDrill={(filter) => onDrill({ ...filter, month, direction: 'in' })}
      />

      <Merchants groups={byMerchant} total={total} onOverride={setOverride} onDrill={(merchant) => onDrill({ merchant, month })} />

      {month === 'all' && months.length > 1 && <MonthByCategory transactions={transactions} months={months} notSpending={notSpending} />}

      <details className="panel">
        <summary><h2>Settings</h2></summary>
        <label className="stacked">
          Your name as it appears on the statement
          <input
            value={prefs.ownerName ?? ownerName}
            name="ownerName"
            autoComplete="off"
            placeholder="BUDI SANTOSO…"
            onChange={(e) => onPrefs({ ...prefs, ownerName: e.target.value })}
          />
          <span className="hint">
            Transfers to and from this name count as “Between my accounts”, not spending.
            {ownerName && prefs.ownerName == null && ' Read from the statement header.'}
          </span>
        </label>
        <fieldset>
          <legend>Count as spending</legend>
          <div className="checks">
            {SPENDING_CATEGORIES.map((c) => (
              <label key={c}>
                <input
                  type="checkbox"
                  name="countAsSpending"
                  value={c}
                  checked={!notSpending.includes(c)}
                  onChange={(e) =>
                    onPrefs({
                      ...prefs,
                      notSpending: e.target.checked ? notSpending.filter((x) => x !== c) : [...notSpending, c],
                    })
                  }
                />{' '}
                {c}
              </label>
            ))}
          </div>
        </fieldset>
        {Object.keys(overrides).length > 0 && (
          <p>
            You’ve re-categorized {describeOverrides(overrides)}.{' '}
            <button
              className="link"
              onClick={() => {
                setUndo(overrides);
                onPrefs({ ...prefs, overrides: {} });
              }}
            >
              Reset Categories
            </button>
          </p>
        )}
        {undo && Object.keys(overrides).length === 0 && (
          <p role="status">
            Your categories were reset.{' '}
            <button
              className="link"
              onClick={() => {
                onPrefs({ ...prefs, overrides: undo });
                setUndo(null);
              }}
            >
              Undo
            </button>
          </p>
        )}
        <p className="hint">These settings are saved in this browser only.</p>
      </details>
    </div>
  );
}

function Tile({ label, value, note, small }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${small ? 'small' : ''}`}>{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </div>
  );
}

function BarList({ groups, total, label, onDrill, expand, hints = {} }) {
  const [open, setOpen] = useState(null);
  const max = groups[0]?.total || 1;
  if (!groups.length) return <p className="muted">No spending in this period.</p>;
  return (
    <ul className="barlist">
      {groups.map((g) => {
        const isOpen = open === g.key;
        const sub = isOpen && expand ? expand(g) : null;
        return (
          <li key={g.key}>
            <button
              className="barrow"
              onClick={() => (expand ? setOpen(isOpen ? null : g.key) : onDrill(g))}
              aria-expanded={expand ? isOpen : undefined}
              title={`${label(g)}: ${fmt(g.total)} in ${g.count} payments (${pct(g.total, total)})`}
            >
              <span className="barrow-label">{label(g)}</span>
              <span className="barrow-value">{fmt(g.total)}</span>
              <span className="barrow-meta">{pct(g.total, total)} · {g.count}×</span>
              <span className="barrow-track" aria-hidden="true">
                <span className="barrow-bar" style={{ width: `${Math.max((g.total / max) * 100, 0.5)}%` }} />
              </span>
            </button>
            {sub && (
              <div className="sublist">
                {hints[g.key] && <p className="hint">{hints[g.key]}</p>}
                <ol>
                  {sub.slice(0, 10).map((m) => (
                    <li key={m.key}>
                      <span>{m.items[0].merchant}</span>
                      <span className="muted">{m.count}×</span>
                      <span className="num">{fmt(m.total)}</span>
                    </li>
                  ))}
                </ol>
                {sub.length > 10 && <p className="muted">…and {sub.length - 10} more</p>}
                <button className="link" onClick={() => onDrill(g)}>See all {g.count} transactions</button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function MoneyIn({ transactions, byCategory, onOverride, onDrill }) {
  const payers = useMemo(() => groupIncome(transactions, 'merchantKey'), [transactions]);
  const [showAll, setShowAll] = useState(false);
  if (!payers.length) return null;
  const total = payers.reduce((s, g) => s + g.total, 0);
  const shown = showAll ? payers : payers.slice(0, 12);
  return (
    <section className="panel">
      <h2>Money In</h2>
      <p className="hint">
        Sorted by the note on each payment: salary and allowances, business travel (perjadin, dinas
        luar), refunds and interest. Change the type for a payer if it’s wrong; the app remembers it.
      </p>
      <ul className="chips">
        {byCategory.map((g) => (
          <li key={g.key}>
            <button className="chip-button" onClick={() => onDrill({ category: g.key })}>
              {g.key} <strong>{fmt(g.total)}</strong>
            </button>
          </li>
        ))}
      </ul>
      <div className="table-wrap">
        <table className="merchants payers cards">
          <thead>
            <tr>
              <th>From</th>
              <th className="num">Times</th>
              <th className="num">Total</th>
              <th className="num">Share</th>
              <th>Type</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => {
              const t = g.items[0];
              const mixed = new Set(g.items.map((i) => i.category)).size > 1;
              return (
                <tr key={g.key}>
                  <td><button className="link left" onClick={() => onDrill({ merchant: g.key })}>{t.merchant}</button></td>
                  <td className="num">{g.count}</td>
                  <td className="num">{fmt(g.total)}</td>
                  <td className="num muted">{pct(g.total, total)}</td>
                  <td>
                    <select
                      aria-label={`Type of money from ${t.merchant}`}
                      value={mixed ? '' : t.category}
                      className={t.category !== t.guessed ? 'changed' : ''}
                      onChange={(e) => onOverride(g.key, e.target.value, mixed ? null : t.guessed)}
                    >
                      {mixed && <option value="" disabled>Mixed (by note)</option>}
                      {INCOME_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {payers.length > 12 && (
        <button className="link" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show Top 12' : `Show All ${payers.length}`}
        </button>
      )}
    </section>
  );
}

function Merchants({ groups, total, onOverride, onDrill }) {
  const [query, setQuery] = useState('');
  const [channel, setChannel] = useState('all');
  const [showAll, setShowAll] = useState(false);
  const channels = [...new Set(groups.map((g) => g.items[0].channel))];
  const q = query.trim().toLowerCase();
  const list = groups.filter(
    (g) => (channel === 'all' || g.items[0].channel === channel) && (!q || g.key.toLowerCase().includes(q) || g.items[0].category.toLowerCase().includes(q)),
  );
  const shown = showAll ? list : list.slice(0, 25);
  return (
    <section className="panel">
      <h2>Shops & People You Paid</h2>
      <p className="hint">
        The category is a guess from the name. If it’s wrong, change it here; the app
        remembers your choice for that name.
      </p>
      <div className="toolbar">
        <input type="search" name="merchantQuery" placeholder="Search names or categories…" aria-label="Search names or categories" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Payment method" value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="all">All payment methods</option>
          {channels.map((c) => <option key={c} value={c}>{CHANNELS[c]}</option>)}
        </select>
      </div>
      <div className="table-wrap">
        <table className="merchants shops cards">
          <thead>
            <tr>
              <th>Name</th>
              <th>Paid by</th>
              <th className="num">Times</th>
              <th className="num">Total</th>
              <th className="num">Share</th>
              <th>Category</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => {
              const t = g.items[0];
              return (
                <tr key={g.key}>
                  <td><button className="link left" onClick={() => onDrill(g.key)}>{t.merchant}</button></td>
                  <td className="muted nowrap">{CHANNELS[t.channel]}</td>
                  <td className="num">{g.count}</td>
                  <td className="num">{fmt(g.total)}</td>
                  <td className="num muted">{pct(g.total, total)}</td>
                  <td>
                    <select
                      aria-label={`Category for ${t.merchant}`}
                      value={t.category}
                      className={t.category !== t.guessed ? 'changed' : ''}
                      onChange={(e) => onOverride(g.key, e.target.value, t.guessed)}
                    >
                      {SPENDING_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {list.length > 25 && (
        <button className="link" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show top 25' : `Show all ${list.length}`}
        </button>
      )}
    </section>
  );
}

function MonthByCategory({ transactions, months, notSpending }) {
  const rows = useMemo(() => {
    const groups = groupSpending(transactions, 'category', notSpending);
    return groups.map((g) => {
      const per = Object.fromEntries(months.map((m) => [m, 0]));
      for (const t of g.items) per[monthKey(t.date)] -= t.amount;
      return { key: g.key, per, total: g.total };
    });
  }, [transactions, months, notSpending]);
  const monthTotals = months.map((m) => rows.reduce((s, r) => s + r.per[m], 0));
  return (
    <section className="panel">
      <h2>Month by Month</h2>
      <div className="table-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th>Category</th>
              {months.map((m) => <th key={m} className="num">{monthLabel(m)}</th>)}
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="nowrap">{r.key}</td>
                {months.map((m) => <td key={m} className="num">{r.per[m] ? fmt(r.per[m]) : <span className="muted">–</span>}</td>)}
                <td className="num strong">{fmt(r.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              {monthTotals.map((v, i) => <td key={months[i]} className="num">{fmt(v)}</td>)}
              <td className="num">{fmt(monthTotals.reduce((a, b) => a + b, 0))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
