import { useMemo, useRef, useState } from 'react';
import { CHANNELS, CHANNEL_HINTS, INCOME_CATEGORIES, SPENDING_CATEGORIES, combineSubcategories, filterSubcategories, groupBySubcategory, groupIncome, groupSpending, recategorize, setSubcategory } from './categorize.js';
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

export default function Spending({
  transactions,
  prefs,
  onPrefs,
  ownerName,
  onDrill,
  subcategories = [],
  section = 'flow',
  onSection,
}) {
  const [month, setMonth] = useState('all');
  const [flowBy, setFlowBy] = useState('category');
  const [localSection, setLocalSection] = useState('flow');
  const [c2Direction, setC2Direction] = useState('all');
  const [c2ShowUnlabeled, setC2ShowUnlabeled] = useState(false);
  const [c2Query, setC2Query] = useState('');
  const [c2Sort, setC2Sort] = useState('activity');
  const [undo, setUndo] = useState(null); // categories before the last reset
  const [undoSub, setUndoSub] = useState(null); // tags before the last reset
  const cardRefs = useRef({});
  const { notSpending, overrides, subcategories: subMap = {} } = prefs;
  const pickSection = onSection || setLocalSection;
  const chosenSection = onSection ? section : localSection;

  const months = useMemo(() => [...new Set(transactions.map((t) => monthKey(t.date)))].sort(), [transactions]);
  const inPeriod = useMemo(
    () => (month === 'all' ? transactions : transactions.filter((t) => monthKey(t.date) === month)),
    [transactions, month],
  );
  const byCategory = useMemo(() => groupSpending(inPeriod, 'category', notSpending), [inPeriod, notSpending]);
  const byChannel = useMemo(() => groupSpending(inPeriod, 'channel', notSpending), [inPeriod, notSpending]);
  const byMerchant = useMemo(() => groupSpending(inPeriod, 'merchantKey', notSpending), [inPeriod, notSpending]);
  const payers = useMemo(() => groupIncome(inPeriod, 'merchantKey'), [inPeriod]);
  const allMonthsTotal = useMemo(
    () => groupSpending(transactions, 'category', notSpending).reduce((s, g) => s + g.total, 0),
    [transactions, notSpending],
  );
  const total = byCategory.reduce((s, g) => s + g.total, 0);
  const paymentCount = byCategory.reduce((s, g) => s + g.count, 0);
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
  const payersTotal = payers.reduce((s, g) => s + g.total, 0);
  const customCount = Object.keys(overrides).length + Object.keys(subMap).length;
  const c2Out = useMemo(
    () => groupBySubcategory(inPeriod, { direction: 'out', exclude: notSpending }),
    [inPeriod, notSpending],
  );
  const c2In = useMemo(
    () => groupBySubcategory(inPeriod, { direction: 'in', exclude: ['Between my accounts', 'Savings & investment'] }),
    [inPeriod],
  );
  const c2Labels = new Set([...c2Out.labeled, ...c2In.labeled].map((g) => g.key)).size;
  // The tag filter applies to all three tag views.
  const c2OutShown = useMemo(() => filterSubcategories(c2Out, c2Query), [c2Out, c2Query]);
  const c2InShown = useMemo(() => filterSubcategories(c2In, c2Query), [c2In, c2Query]);
  const c2Both = useMemo(() => combineSubcategories(c2OutShown, c2InShown), [c2OutShown, c2InShown]);

  const setOverride = (key, category, guessed) => {
    const next = { ...overrides };
    if (category === guessed) delete next[key];
    else next[key] = category;
    onPrefs({ ...prefs, overrides: next });
  };

  const sections = [
    {
      id: 'flow',
      title: 'Money flow',
      value: fmt(total),
      meta: `${paymentCount} ${paymentCount === 1 ? 'payment' : 'payments'}`,
      primary: true,
    },
    {
      id: 'breakdown',
      title: 'Breakdown',
      value: byCategory[0]?.key || 'No spending',
      meta: byCategory[0]
        ? `${pct(byCategory[0].total, total)} top${qris ? ` · ${pct(qris.total, total)} QRIS` : ''}`
        : 'Categories & methods',
    },
    ...(payers.length > 0
      ? [
          {
            id: 'income',
            title: 'Money in',
            value: fmt(payersTotal),
            meta: work
              ? `Salary ${fmt(work.total)}${travel ? ' + travel' : ''}`
              : `${payers.length} ${payers.length === 1 ? 'source' : 'sources'}`,
            tone: 'in',
          },
        ]
      : []),
    {
      id: 'shops',
      title: 'Shops & people',
      value: `${byMerchant.length} ${byMerchant.length === 1 ? 'name' : 'names'}`,
      meta: byMerchant[0] ? `Top: ${byMerchant[0].items[0].merchant}` : 'Merchants you paid',
    },
    {
      id: 'category2',
      title: 'Tags',
      value: c2Labels > 0 ? `${c2Labels} ${c2Labels === 1 ? 'tag' : 'tags'}` : 'Not set yet',
      meta:
        c2Out.labeled.length > 0
          ? `Top spend: ${c2Out.labeled[0].key}`
          : c2In.labeled.length > 0
            ? `Top earning: ${c2In.labeled[0].key}`
            : 'Tag payments to see totals',
    },
    ...(months.length > 1
      ? [
          {
            id: 'monthly',
            title: 'Month by month',
            value: `${fmt(allMonthsTotal / months.length)} / mo`,
            meta: `Across ${months.length} months`,
          },
        ]
      : []),
    {
      id: 'settings',
      title: 'Settings',
      value: customCount > 0 ? `${customCount} custom` : 'Defaults',
      meta: excluded.length > 0 ? `${excluded.length} excluded` : 'Owner & spending rules',
    },
  ];

  const activeSection = sections.some((s) => s.id === chosenSection) ? chosenSection : 'flow';

  const onDeckKeyDown = (e, idx) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const nextIdx =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? sections.length - 1
          : (idx + (e.key === 'ArrowRight' ? 1 : -1) + sections.length) % sections.length;
    const nextId = sections[nextIdx].id;
    pickSection(nextId);
    cardRefs.current[nextId]?.focus();
  };

  return (
    <div className="spending">
      <div className="deck-bar">
        <p className="deck-hint">Select a card to inspect one section at a time</p>
        {months.length > 1 && (
          <label className="field-inline">
            <span>Period</span>
            <select value={month} onChange={(e) => setMonth(e.target.value)}>
              <option value="all">All months</option>
              {months.map((m) => <option key={m} value={m}>{monthLabel(m, longMonthFmt)}</option>)}
            </select>
          </label>
        )}
      </div>

      <div className="section-deck" role="tablist" aria-label="Spending sections">
        {sections.map((s, idx) => (
          <button
            key={s.id}
            id={`sec-tab-${s.id}`}
            ref={(el) => {
              cardRefs.current[s.id] = el;
            }}
            role="tab"
            className={`section-card${s.primary ? ' primary-card' : ''}${s.tone ? ` ${s.tone}` : ''}`}
            aria-selected={activeSection === s.id}
            aria-controls={`sec-panel-${s.id}`}
            tabIndex={activeSection === s.id ? 0 : -1}
            onClick={() => pickSection(s.id)}
            onKeyDown={(e) => onDeckKeyDown(e, idx)}
          >
            <span className="section-card-title">{s.title}</span>
            <span className="section-card-value" title={s.value}>{s.value}</span>
            <span className="section-card-meta" title={s.meta}>{s.meta}</span>
          </button>
        ))}
      </div>

      <div
        id="sec-panel-flow"
        className="sec-tabpanel"
        role="tabpanel"
        aria-labelledby="sec-tab-flow"
        hidden={activeSection !== 'flow'}
      >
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
          onSubcategorize={(change) => {
            const before = subMap;
            onPrefs((p) => ({ ...p, subcategories: setSubcategory(p.subcategories, change) }));
            return () => onPrefs((p) => ({ ...p, subcategories: before }));
          }}
          subcategories={subcategories}
        />
        {excluded.length > 0 && (
          <p className="count">
            Not counted as spending:{' '}
            {excluded.map(([c, v], i) => (
              <span key={c}>{i > 0 && ' · '}{c} {fmt(v)}</span>
            ))}
            .{' '}
            <button className="link" onClick={() => pickSection('settings')}>
              Change in settings
            </button>
          </p>
        )}
      </div>

      {activeSection === 'breakdown' && (
        <div id="sec-panel-breakdown" className="sec-tabpanel two-col" role="tabpanel" aria-labelledby="sec-tab-breakdown">
          <section className="panel">
            <h2>Where your money went</h2>
            <div className="card-scroll">
              <BarList groups={byCategory} total={total} label={(g) => g.key} onDrill={(g) => onDrill({ category: g.key, month })} />
            </div>
          </section>
          <section className="panel">
            <h2>How you paid</h2>
            <p className="hint">Click a payment method to see where the money went.</p>
            <div className="card-scroll">
              <BarList
                groups={byChannel}
                total={total}
                label={(g) => CHANNELS[g.key]}
                onDrill={(g) => onDrill({ channel: g.key, month })}
                expand={(g) => groupSpending(g.items, 'merchantKey', [])}
                hints={CHANNEL_HINTS}
              />
            </div>
          </section>
        </div>
      )}

      {activeSection === 'income' && (
        <div id="sec-panel-income" className="sec-tabpanel" role="tabpanel" aria-labelledby="sec-tab-income">
          <MoneyIn
            payers={payers}
            byCategory={incomeByCategory}
            onOverride={(key, category, guessed) => setOverride(`in:${key}`, category, guessed)}
            onDrill={(filter) => onDrill({ ...filter, month, direction: 'in' })}
          />
        </div>
      )}

      {activeSection === 'shops' && (
        <div id="sec-panel-shops" className="sec-tabpanel" role="tabpanel" aria-labelledby="sec-tab-shops">
          <Merchants
            groups={byMerchant}
            total={total}
            onOverride={setOverride}
            onDrill={(merchant, merchantLabel) => onDrill({ merchant, merchantLabel, month })}
          />
        </div>
      )}

      {activeSection === 'category2' && (
        <div id="sec-panel-category2" className="sec-tabpanel" role="tabpanel" aria-labelledby="sec-tab-category2">
          <Category2Summary
            direction={c2Direction}
            onDirection={setC2Direction}
            summary={c2Direction === 'in' ? c2InShown : c2OutShown}
            query={c2Query}
            onQuery={setC2Query}
            sort={c2Sort}
            onSort={setC2Sort}
            labelCount={c2Direction === 'in' ? c2In.labeled.length : c2Direction === 'out' ? c2Out.labeled.length : c2Labels}
            both={c2Both}
            showUnlabeled={c2ShowUnlabeled}
            onShowUnlabeled={setC2ShowUnlabeled}
            otherCount={(c2Direction === 'in' ? c2Out : c2In).labeled.length}
            onDrill={(label, direction = c2Direction) =>
              onDrill({
                category2: label === '' ? '__unlabeled' : label,
                direction,
                month,
              })
            }
          />
        </div>
      )}

      {activeSection === 'monthly' && months.length > 1 && (
        <div id="sec-panel-monthly" className="sec-tabpanel" role="tabpanel" aria-labelledby="sec-tab-monthly">
          <MonthByCategory transactions={transactions} months={months} notSpending={notSpending} />
        </div>
      )}

      {activeSection === 'settings' && (
        <section id="sec-panel-settings" className="panel sec-tabpanel" role="tabpanel" aria-labelledby="sec-tab-settings">
          <h2>Settings</h2>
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
                Reset categories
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
          {Object.keys(subMap).length > 0 && (
            <p>
              You’ve tagged {Object.keys(subMap).length} {Object.keys(subMap).length === 1 ? 'payment' : 'payments'}.{' '}
              <button
                className="link"
                onClick={() => {
                  setUndoSub(subMap);
                  onPrefs({ ...prefs, subcategories: {} });
                }}
              >
                Clear tags
              </button>
            </p>
          )}
          {undoSub && Object.keys(subMap).length === 0 && (
            <p role="status">
              Your tags were cleared.{' '}
              <button
                className="link"
                onClick={() => {
                  onPrefs({ ...prefs, subcategories: undoSub });
                  setUndoSub(null);
                }}
              >
                Undo
              </button>
            </p>
          )}
          <p className="hint">These settings are saved in this browser only.</p>
        </section>
      )}
    </div>
  );
}

/** Search (and, in the summary, sort) for when there are many tags. */
function C2Filter({ query, onQuery, sort, onSort, shown, total, showSort }) {
  const filtering = query.trim() !== '';
  return (
    <div className="c2-filter">
      <div className="toolbar">
        <label className="field-inline search-field">
          <span className="sr-only">Filter tags</span>
          <input
            type="search"
            name="c2Query"
            autoComplete="off"
            placeholder="Filter tags or shops…"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
          />
        </label>
        {showSort && (
          <label className="field-inline">
            <span>Sort by</span>
            <select name="c2Sort" value={sort} onChange={(e) => onSort(e.target.value)}>
              <option value="activity">Most money moved</option>
              <option value="spent">Most spent</option>
              <option value="earned">Most earned</option>
              <option value="net">Best net</option>
              <option value="name">Name A–Z</option>
            </select>
          </label>
        )}
      </div>
      <p className="hint" role="status" aria-live="polite">
        {filtering ? `${shown} of ${total} ${total === 1 ? 'tag' : 'tags'} match.` : `${total} ${total === 1 ? 'tag' : 'tags'}.`}
      </p>
    </div>
  );
}

function C2NoMatch({ query, onQuery }) {
  return (
    <div className="c2-empty">
      <p>No tag or shop matches “{query.trim()}”.</p>
      <button className="link" onClick={() => onQuery('')}>Clear Filter</button>
    </div>
  );
}

function C2Toggle({ direction, onDirection }) {
  return (
    <div className="segmented" role="group" aria-label="Category 2 view">
      {[['all', 'Summary'], ['out', 'Spending'], ['in', 'Earning']].map(([v, l]) => (
        <button key={v} aria-pressed={direction === v} onClick={() => onDirection(v)}>{l}</button>
      ))}
    </div>
  );
}

/** What was spent and what was earned under each tag, side by side. */
function Category2Overview({ direction, onDirection, both, onDrill, showUnlabeled, onShowUnlabeled, filter }) {
  const [showAll, setShowAll] = useState(false);
  const { rows: allRows, unlabeled, labeledSpent, labeledEarned, labeledNet, totalSpent, totalEarned } = both;
  const filtering = filter.query.trim() !== '';
  const hasUnlabeled = showUnlabeled && unlabeled.spentCount + unlabeled.earnedCount > 0;
  const SORTS = {
    activity: (a, b) => b.spent + b.earned - (a.spent + a.earned),
    spent: (a, b) => b.spent - a.spent,
    earned: (a, b) => b.earned - a.earned,
    net: (a, b) => b.net - a.net,
    name: (a, b) => a.key.localeCompare(b.key),
  };
  const sorted = [...allRows].sort((a, b) => SORTS[filter.sort](a, b) || a.key.localeCompare(b.key));
  const LIMIT = 20;
  const rows = showAll ? sorted : sorted.slice(0, LIMIT);
  const netClass = (n) => (n > 0 ? 'in' : n < 0 ? 'out' : '');
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
  // A zero is shown as a dash and can't be opened.
  const amount = (n, count, onClick, label, tone) =>
    n ? (
      <>
        <button className={`link ${tone}`} onClick={onClick} aria-label={`${label}: ${fmt(n)} in ${count} payments`}>
          {fmt(n)}
        </button>
        <span className="c2-count" aria-hidden="true">{count}×</span>
      </>
    ) : (
      <span className="muted" aria-label={`${label}: none`}>–</span>
    );

  return (
    <section className="panel c2-summary">
      <div className="c2-head">
        <div>
          <h2>What you spent and earned by tag</h2>
          <p className="hint">
            Each tag you added, with the money that went out and came in under it. A payment can have several tags. Select an
            amount to list those payments.
          </p>
        </div>
        <C2Toggle direction={direction} onDirection={onDirection} />
      </div>
      {filter.labelCount > 0 && <C2Filter {...filter} shown={allRows.length} total={filter.labelCount} showSort />}
      <label className="switch">
        <input
          type="checkbox"
          role="switch"
          name="showUnlabeled"
          checked={showUnlabeled}
          onChange={(e) => onShowUnlabeled(e.target.checked)}
        />
        <span className="switch-track" aria-hidden="true" />
        <span className="switch-text">Show untagged payments</span>
      </label>

      {filter.labelCount > 0 && allRows.length === 0 ? (
        <C2NoMatch query={filter.query} onQuery={filter.onQuery} />
      ) : rows.length === 0 ? (
        <div className="c2-empty">
          <p>No payment has a tag yet.</p>
          <p className="hint">
            Open Money flow, pick a shop or an income source, and add a tag such as the item or project in the
            Tags column, or tag every payment in the list at once. It appears here as soon as you press Enter.
          </p>
        </div>
      ) : (
        <>
          <dl className="c2-totals">
            <div>
              <dt>{filtering ? `Spent on ${allRows.length} ${allRows.length === 1 ? 'tag' : 'tags'}` : 'Spent on tags'}</dt>
              <dd className="out">{fmt(labeledSpent)}</dd>
            </div>
            <div>
              <dt>{filtering ? `Earned from ${allRows.length} ${allRows.length === 1 ? 'tag' : 'tags'}` : 'Earned from tags'}</dt>
              <dd className="in">{fmt(labeledEarned)}</dd>
            </div>
            <div>
              <dt>{filtering ? 'Net of these tags' : 'Net of tags'}</dt>
              <dd className={netClass(labeledNet)}>{signed(labeledNet)}</dd>
            </div>
          </dl>

          <div className="table-wrap">
            <table className="c2-table cards">
              <caption className="sr-only">Spending and earning for each tag</caption>
              <thead>
                <tr>
                  <th scope="col">Tag</th>
                  <th scope="col" className="num">Spent</th>
                  <th scope="col" className="num">Earned</th>
                  <th scope="col" className="num">Net</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <th scope="row">
                      <span className="c2-label"><span className="tag tag-static">{r.key}</span></span>
                      <span className="c2-merchants">
                        {r.merchants.slice(0, 3).join(', ')}{r.merchants.length > 3 ? ` +${r.merchants.length - 3}` : ''}
                      </span>
                    </th>
                    <td className="num" data-label="Spent">{amount(r.spent, r.spentCount, () => onDrill(r.key, 'out'), `Spent on ${r.key}`, 'out')}</td>
                    <td className="num" data-label="Earned">{amount(r.earned, r.earnedCount, () => onDrill(r.key, 'in'), `Earned from ${r.key}`, 'in')}</td>
                    <td className={`num ${netClass(r.net)}`} data-label="Net">{signed(r.net)}</td>
                  </tr>
                ))}
                {hasUnlabeled && (
                  <tr className="unlabeled">
                    <th scope="row">
                      <span className="c2-label">Untagged</span>
                      <span className="c2-merchants">No tag yet. Select an amount to tag these.</span>
                    </th>
                    <td className="num" data-label="Spent">{amount(unlabeled.spent, unlabeled.spentCount, () => onDrill('', 'out'), 'Unlabeled spending', 'out')}</td>
                    <td className="num" data-label="Earned">{amount(unlabeled.earned, unlabeled.earnedCount, () => onDrill('', 'in'), 'Unlabeled earning', 'in')}</td>
                    <td className="num muted" data-label="Net">{signed(unlabeled.earned - unlabeled.spent)}</td>
                  </tr>
                )}
              </tbody>
              {showUnlabeled && (
              <tfoot>
                <tr>
                  <th scope="row">All payments</th>
                  <td className="num out" data-label="Spent">{fmt(totalSpent)}</td>
                  <td className="num in" data-label="Earned">{fmt(totalEarned)}</td>
                  <td className={`num ${netClass(totalEarned - totalSpent)}`} data-label="Net">{signed(totalEarned - totalSpent)}</td>
                </tr>
              </tfoot>
              )}
            </table>
          </div>
          {sorted.length > LIMIT && (
            <button className="link" onClick={() => setShowAll(!showAll)}>
              {showAll ? `Show Top ${LIMIT}` : `Show All ${sorted.length} Tags`}
            </button>
          )}
          {both.overlap && (
            <p className="hint">A payment with several tags counts under each of its tags, so the rows can add up to more than the totals above.</p>
          )}
          {showUnlabeled && filtering && <p className="hint">Untagged payments are hidden while you filter tags.</p>}
          {showUnlabeled && !filtering && (
            <p className="hint">
              Not counted: moves between your own accounts and savings, unless you tagged them.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Category2Summary({ direction, onDirection, summary, both, onDrill, otherCount, showUnlabeled, onShowUnlabeled, query, onQuery, sort, onSort, labelCount }) {
  const filter = { query, onQuery, sort, onSort, labelCount };
  if (direction === 'all') return <Category2Overview direction={direction} onDirection={onDirection} both={both} onDrill={onDrill} showUnlabeled={showUnlabeled} onShowUnlabeled={onShowUnlabeled} filter={filter} />;
  const isOut = direction === 'out';
  const verb = isOut ? 'spent' : 'earned';
  const { labeled, unlabeled, labeledTotal, grandTotal, totalCount } = summary;
  const max = Math.max(labeled[0]?.total || 0, unlabeled.total, 1);
  const coverage = grandTotal ? Math.round((labeledTotal / grandTotal) * 100) : 0;

  return (
    <section className="panel c2-summary">
      <div className="c2-head">
        <div>
          <h2>{isOut ? 'What you spent it on' : 'Where you earned it from'}</h2>
          <p className="hint">
            Totals grouped by the tags you added. A payment with several tags counts under each. Select a row to list its payments.
          </p>
        </div>
        <C2Toggle direction={direction} onDirection={onDirection} />
      </div>
      {labelCount > 0 && <C2Filter {...filter} shown={labeled.length} total={labelCount} showSort={false} />}

      {labelCount > 0 && labeled.length === 0 ? (
        <C2NoMatch query={query} onQuery={onQuery} />
      ) : labeled.length === 0 ? (
        <div className="c2-empty">
          <p>
            No {isOut ? 'spending' : 'earning'} has a tag yet.
            {otherCount > 0 && ` You have tags on ${isOut ? 'earning' : 'spending'}: switch above to see them.`}
          </p>
          <p className="hint">
            Open Money flow, pick a shop, and add a tag such as the item or project in the Tags column. It
            appears here as soon as you press Enter.
          </p>
        </div>
      ) : (
        <>
          <dl className="c2-totals">
            <div>
              <dt>Tagged {verb}</dt>
              <dd className={isOut ? 'out' : 'in'}>{fmt(labeledTotal)}</dd>
            </div>
            <div>
              <dt>Payments tagged</dt>
              <dd>{totalCount - unlabeled.count} of {totalCount}</dd>
            </div>
            <div>
              <dt>Coverage</dt>
              <dd>{coverage}%</dd>
            </div>
          </dl>

          {summary.overlap && (
            <p className="hint">A payment with several tags counts under each of its tags, so the rows can add up to more than the total.</p>
          )}
          <ul className="barlist c2-list">
            {labeled.map((g) => (
              <li key={g.key}>
                <button
                  className="barrow"
                  onClick={() => onDrill(g.key)}
                  title={`${g.key}: ${fmt(g.total)} in ${g.count} payments (${pct(g.total, grandTotal)})`}
                >
                  <span className="barrow-label">
                    {g.key}
                    <span className="c2-merchants">
                      {g.merchants.slice(0, 3).join(', ')}{g.merchants.length > 3 ? ` +${g.merchants.length - 3}` : ''}
                    </span>
                  </span>
                  <span className="barrow-value">{fmt(g.total)}</span>
                  <span className="barrow-meta">{pct(g.total, grandTotal)} · {g.count}×</span>
                  <span className="barrow-track" aria-hidden="true">
                    <span className="barrow-bar" style={{ width: `${Math.max((g.total / max) * 100, 0.5)}%` }} />
                  </span>
                </button>
              </li>
            ))}
            {unlabeled.count > 0 && (
              <li>
                <button
                  className="barrow unlabeled"
                  onClick={() => onDrill('')}
                  title={`Untagged: ${fmt(unlabeled.total)} in ${unlabeled.count} payments`}
                >
                  <span className="barrow-label">
                    Untagged
                    <span className="c2-merchants">No tag yet. Select to tag these.</span>
                  </span>
                  <span className="barrow-value">{fmt(unlabeled.total)}</span>
                  <span className="barrow-meta">{pct(unlabeled.total, grandTotal)} · {unlabeled.count}×</span>
                  <span className="barrow-track" aria-hidden="true">
                    <span className="barrow-bar" style={{ width: `${Math.max((unlabeled.total / max) * 100, 0.5)}%` }} />
                  </span>
                </button>
              </li>
            )}
          </ul>
        </>
      )}
    </section>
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

function MoneyIn({ payers, byCategory, onOverride, onDrill }) {
  const [showAll, setShowAll] = useState(false);
  if (!payers.length) return <section className="panel"><p className="muted">No money in during this period.</p></section>;
  const total = payers.reduce((s, g) => s + g.total, 0);
  const shown = showAll ? payers : payers.slice(0, 12);
  return (
    <section className="panel">
      <h2>Money in</h2>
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
      <div className="table-wrap card-scroll">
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
                  <td><button className="link left" onClick={() => onDrill({ merchant: g.key, merchantLabel: t.merchant })}>{t.merchant}</button></td>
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
          {showAll ? 'Show top 12' : `Show all ${payers.length}`}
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
      <h2>Shops and people you paid</h2>
      <p className="hint">
        The category is a guess from the name. If it’s wrong, change it here; the app
        remembers your choice for that name.
      </p>
      <div className="toolbar">
        <label className="field-inline search-field">
          <span>Search</span>
          <input type="search" name="merchantQuery" placeholder="Names or categories…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <label className="field-inline">
          <span>Method</span>
          <select value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="all">All payment methods</option>
            {channels.map((c) => <option key={c} value={c}>{CHANNELS[c]}</option>)}
          </select>
        </label>
      </div>
      <div className="table-wrap card-scroll">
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
                  <td><button className="link left" onClick={() => onDrill(g.key, t.merchant)}>{t.merchant}</button></td>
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
      <h2>Month by month</h2>
      <div className="table-wrap card-scroll">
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
