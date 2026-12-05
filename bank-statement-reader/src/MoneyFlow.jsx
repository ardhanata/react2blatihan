import { useEffect, useMemo, useRef, useState } from 'react';
import { sankey, sankeyLinkHorizontal } from 'd3-sankey';
import { buildFlow } from './flow.js';
import { CHANNELS, INCOME_CATEGORIES, SPENDING_CATEGORIES } from './categorize.js';

const moneyFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const monthFmt = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const compactFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const fmt = (n) => moneyFmt.format(Math.round(n));
const pct = (n, total) => (total ? `${Math.round((n / total) * 100)}%` : '');
const clip = (s, max) => (s.length > max ? `${s.slice(0, Math.max(max - 1, 1))}…` : s);

const NODE_WIDTH = 12;
const ROW = 48; // vertical room per node in the busiest column (sizes in this file follow the 4px grid)
const column = (n) => (n.kind === 'source' ? 0 : n.kind === 'account' ? 1 : n.kind === 'target' ? 2 : 3);

/** Pushes nodes in each column apart so their two-line labels never overlap. */
function spreadLabels(nodes, minGap) {
  const cols = new Map();
  for (const n of nodes) {
    if (!cols.has(column(n))) cols.set(column(n), []);
    cols.get(column(n)).push(n);
  }
  let bottom = 0;
  for (const list of cols.values()) {
    list.sort((a, b) => a.y0 - b.y0);
    let prevCenter = -Infinity;
    let prevBottom = -Infinity;
    for (const n of list) {
      const h = n.y1 - n.y0;
      const y0 = Math.max(n.y0, prevBottom + 4, prevCenter + minGap - h / 2);
      n.y0 = y0;
      n.y1 = y0 + h;
      prevCenter = y0 + h / 2;
      prevBottom = n.y1;
    }
    bottom = Math.max(bottom, prevBottom);
  }
  return bottom;
}

/**
 * The money-flow (Sankey) diagram.
 * onDrill({ category | channel | merchant }) opens matching transactions; omit it for a read-only preview.
 * onRecategorize({ scope: 'shop' | 'payment', items, category }) moves payments to another category
 * and returns a function that undoes it.
 */
export default function MoneyFlow({ transactions, notSpending, groupBy, onGroupBy, onDrill, onRecategorize, title = 'Where your money flows' }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(0);
  const [focus, setFocus] = useState(null);
  const [hover, setHover] = useState(null); // { id, x, y, text }
  const [asTable, setAsTable] = useState(false);
  const [selected, setSelected] = useState(null); // node whose payments are listed under the chart
  // Changing a category gives new transaction objects; only a different statement or period resets the view.
  const dataset = `${transactions.length}:${transactions[0]?.id}:${transactions.at(-1)?.id}`;

  // Measure in an effect, never during render.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    setFocus(null);
    setSelected(null);
  }, [groupBy, dataset]);

  const flow = useMemo(
    () => buildFlow(transactions, { notSpending, groupBy, focus }),
    [transactions, notSpending, groupBy, focus],
  );
  const scale = flow.totalOut || 1;

  const layout = useMemo(() => {
    if (!width || !flow.links.length) return null;
    const narrow = width < 560;
    // A phone has no room for four columns: an opened box zooms in to just it and its shops.
    const zoom = narrow && !!flow.focus;
    const columns = zoom ? 2 : flow.focus ? 4 : 3;
    const colOf = zoom ? (n) => (n.kind === 'detail' ? 1 : 0) : column;
    const shown = zoom ? flow.nodes.filter((n) => n.id === flow.focus || n.kind === 'detail') : flow.nodes;
    const ids = new Set(shown.map((n) => n.id));
    // On a phone, income labels sit inside the chart (over the grey bands) instead of in a margin.
    const inside = narrow && columns === 3;
    const left = inside ? 0 : zoom ? Math.round(width * 0.36) : narrow ? Math.round(width * 0.29) : Math.min(190, width * 0.2);
    const right = narrow ? Math.round(width * (inside ? 0.38 : 0.41)) : Math.min(230, width * 0.24);
    const perColumn = [0, 1, 2, 3].map((d) => shown.filter((n) => colOf(n) === d).length);
    const minGap = narrow ? 40 : 32; // room for two label lines and a finger
    const height = Math.max(narrow ? 300 : 360, Math.max(...perColumn) * (narrow ? 44 : ROW));
    const gen = sankey()
      .nodeId((n) => n.id)
      .nodeWidth(NODE_WIDTH)
      .nodePadding(narrow ? 16 : 20)
      .nodeAlign(colOf)
      .nodeSort(null)
      .extent([
        [left, 8],
        [width - right, height - 8],
      ]);
    const graph = gen({
      nodes: shown.map((n) => ({ ...n })),
      links: flow.links.filter((l) => ids.has(l.source) && ids.has(l.target)).map((l) => ({ ...l })),
    });
    const bottom = spreadLabels(graph.nodes, minGap);
    const charWidth = narrow ? 6.4 : 7; // average glyph width of the 12px labels
    let leftChars = Math.floor((left - 10) / charWidth);
    if (inside) {
      // Move the account right so the income labels have room between it and the left edge.
      const acctX = Math.round((width - right) * 0.72);
      for (const n of graph.nodes) {
        if (n.kind === 'account') {
          n.x0 = acctX;
          n.x1 = acctX + NODE_WIDTH;
        }
      }
      leftChars = Math.floor((acctX - NODE_WIDTH - 16) / charWidth);
    }
    gen.update(graph); // re-route links to the moved nodes
    return {
      ...graph,
      height: Math.max(height, Math.ceil(bottom + 20)),
      narrow,
      inside,
      zoom,
      columns,
      minGap,
      charWidth,
      leftChars,
      rightChars: Math.floor((right - 10) / charWidth),
    };
  }, [flow, width]);

  const related = useMemo(() => {
    if (!hover || !layout) return null;
    const ids = new Set([hover.id]);
    for (const l of layout.links) {
      if (l.source.id === hover.id || l.target.id === hover.id || `${l.source.id}>${l.target.id}` === hover.id) {
        ids.add(l.source.id);
        ids.add(l.target.id);
        ids.add(`${l.source.id}>${l.target.id}`);
      }
    }
    return ids;
  }, [hover, layout]);

  const activate = (node) => {
    if (!onDrill) return;
    if (node.kind === 'target' && node.items.length) {
      setFocus(focus === node.id ? null : node.id);
      setSelected(null);
    }
    // Shops, people and income types list their payments right under the chart.
    if (node.kind === 'detail' || (node.kind === 'source' && node.groupKey)) {
      const parent = flow.nodes.find((n) => n.id === flow.focus);
      setSelected(
        selected?.id === node.id
          ? null
          : {
              id: node.id,
              label: node.label,
              ids: new Set(node.items.map((t) => t.id)),
              direction: node.kind === 'source' ? 'in' : 'out',
              // what "Open in Transactions" filters on
              filter:
                node.kind === 'source'
                  ? { category: node.groupKey, direction: 'in' }
                  : node.merchantKey
                    ? { merchant: node.merchantKey }
                    : groupBy === 'channel'
                      ? { channel: parent.groupKey }
                      : { category: parent.groupKey },
              context: node.kind === 'detail' ? parent?.label : null,
            },
      );
    }
  };

  const showTip = (e, id, text) => {
    if (e.pointerType && e.pointerType !== 'mouse') return; // a tap opens the box; no tooltip left over
    const box = wrap.current.getBoundingClientRect(); // read in an event handler, not during render
    const p = e.touches?.[0] || e;
    setHover({ id, text, x: (p.clientX ?? box.left + box.width / 2) - box.left, y: (p.clientY ?? box.top) - box.top });
  };
  const focusTip = (node) =>
    setHover({ id: node.id, text: tipFor(node), x: node.x0 < width / 2 ? node.x1 + 12 : node.x0 - 12, y: (node.y0 + node.y1) / 2, flip: node.x0 >= width / 2 });
  // Money in is a share of everything that came in; money out of everything that went out.
  const shareOf = (node) =>
    node.kind === 'source' || node.id === 'tgt:kept'
      ? pct(node.value, Math.max(flow.totalIn, flow.totalOut))
      : pct(node.value, scale);
  const tipFor = (node) => {
    const share = shareOf(node);
    const extra = node.folded ? `\nIncludes ${node.folded.length}: ${node.folded.slice(0, 4).join(', ')}${node.folded.length > 4 ? '…' : ''}` : '';
    const hint =
      onDrill && node.kind === 'target' && node.items.length
        ? `\n${flow.focus === node.id ? 'Click to close' : 'Click to see shops & people'}`
        : onDrill && (node.kind === 'detail' || (node.kind === 'source' && node.groupKey))
          ? `\n${selected?.id === node.id ? 'Click to hide payments' : 'Click to list every payment'}`
          : '';
    return `${node.label}\n${fmt(node.value)} · ${share}${extra}${hint}`;
  };

  const summary =
    `Money in ${fmt(flow.totalIn)}, money out ${fmt(flow.totalOut)}. ` +
    flow.nodes
      .filter((n) => n.kind === 'target')
      .slice(0, 5)
      .map((n) => `${n.label} ${pct(flow.links.find((l) => l.target === n.id)?.value || 0, scale)}`)
      .join(', ');

  return (
    <section className="panel flow" aria-labelledby="flow-title">
      <div className="flow-head">
        <div>
          <h2 id="flow-title">{title}</h2>
          <p className="hint">
            {onDrill
              ? 'Click a box on the right to follow the money to shops and people, then a shop to list every payment and fix its category. Boxes on the left list that income.'
              : 'Example with a fictional statement.'}
          </p>
        </div>
        <div className="flow-controls">
          {onGroupBy && (
            <div className="segmented" role="group" aria-label="Show money going to">
              {[['category', 'Categories'], ['channel', 'Payment Methods']].map(([v, l]) => (
                <button key={v} aria-pressed={groupBy === v} onClick={() => onGroupBy(v)}>{l}</button>
              ))}
            </div>
          )}
          <button onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>{asTable ? 'Show Diagram' : 'Show as Table'}</button>
        </div>
      </div>

      {asTable ? (
        <FlowTable flow={flow} scale={scale} />
      ) : (
        <div ref={wrap} className="flow-canvas" onPointerLeave={() => setHover(null)}>
          {layout && (
            <svg
              width={width}
              height={layout.height}
              role="img"
              aria-label={summary}
              className={`${hover ? 'is-hovering' : ''} ${layout.narrow ? 'narrow' : ''}`}
            >
              <g className="links">
                {layout.links.map((l) => {
                  const id = `${l.source.id}>${l.target.id}`;
                  return (
                    <path
                      key={id}
                      d={sankeyLinkHorizontal()(l)}
                      className={`link ${l.kind} ${related?.has(id) ? 'on' : ''}`}
                      strokeWidth={Math.max(1, l.width)}
                      onPointerMove={(e) => showTip(e, id, `${l.source.label} → ${l.target.label}\n${fmt(l.value)} · ${pct(l.value, scale)} of money out`)}
                    />
                  );
                })}
              </g>
              <g className="nodes">
                {layout.nodes.map((n) => {
                  const interactive =
                    onDrill && (n.kind === 'detail' || (n.kind === 'target' && n.items.length > 0) || (n.kind === 'source' && !!n.groupKey));
                  const labelLeft =
                    (n.kind === 'source' && !layout.inside) ||
                    (n.kind === 'target' && (layout.zoom || (layout.columns === 4 && n.id !== flow.focus)));
                  const labelRight = !labelLeft && n.kind !== 'account';
                  const x = labelLeft ? n.x0 - 8 : n.x1 + 8;
                  const cy = (n.y0 + n.y1) / 2;
                  const chars = labelLeft || n.kind === 'source' ? layout.leftChars : layout.rightChars;
                  const share = shareOf(n);
                  // The tap area covers the box and its label, at least a finger tall.
                  const labelW = n.kind === 'account' ? 0 : Math.min(chars, Math.max(n.label.length, 12)) * layout.charWidth + 8;
                  const hitX = labelLeft ? n.x0 - labelW - 8 : n.x0 - 8;
                  const hitW = n.x1 - n.x0 + 16 + labelW;
                  const hitH = Math.max(n.y1 - n.y0 + 8, layout.minGap - 4);
                  return (
                    <g
                      key={n.id}
                      className={`node ${n.kind} ${n.muted ? 'muted' : ''} ${interactive ? 'interactive' : ''} ${related?.has(n.id) ? 'on' : ''} ${flow.focus === n.id || selected?.id === n.id ? 'open' : ''}`}
                      tabIndex={interactive ? 0 : -1}
                      role={interactive ? 'button' : undefined}
                      aria-label={interactive ? tipFor(n).replace(/\n/g, '. ') : undefined}
                      aria-expanded={interactive ? (n.kind === 'target' ? flow.focus === n.id : selected?.id === n.id) : undefined}
                      onClick={() => activate(n)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          activate(n);
                        }
                      }}
                      onFocus={(e) => e.currentTarget.matches(':focus-visible') && focusTip(n)}
                      onBlur={() => setHover(null)}
                      onPointerMove={(e) => showTip(e, n.id, tipFor(n))}
                    >
                      <rect x={n.x0} y={n.y0} width={n.x1 - n.x0} height={Math.max(2, n.y1 - n.y0)} rx="3" />
                      {/* larger invisible hit area */}
                      <rect className="hit" x={hitX} y={cy - hitH / 2} width={hitW} height={hitH} />
                      {n.kind === 'account' ? (
                        // On a phone the income labels use the space above the account bar, so its name goes below.
                        <text x={(n.x0 + n.x1) / 2} y={layout.inside ? n.y1 + 4 : n.y0 - 2} dy={layout.inside ? '0.9em' : '-0.35em'} textAnchor="middle" className="label strong">
                          {layout.narrow ? 'Account' : 'Your account'}
                        </text>
                      ) : (
                        (labelLeft || labelRight) && (
                          <text x={x} y={cy} textAnchor={labelLeft ? 'end' : 'start'} className={`label ${n.kind === 'source' && layout.inside ? 'halo' : ''}`}>
                            <tspan x={x} dy="-0.25em" className="name">{clip(n.label, chars)}</tspan>
                            <tspan x={x} dy="1.2em" className="value">
                              {layout.narrow ? compactFmt.format(n.value) : fmt(n.value)} · {share}
                            </tspan>
                          </text>
                        )
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
          )}
          {!flow.links.length && <p className="muted">No money moved in this period.</p>}
          {hover && (
            <div className="flow-tip" role="tooltip" style={{ left: hover.x, top: hover.y }} data-flip={hover.flip || hover.x > width * 0.6}>
              {hover.text.split('\n').map((line, i) => (
                <div key={i} className={i === 0 ? 'tip-title' : i === 1 ? 'tip-value' : 'tip-note'}>{line}</div>
              ))}
            </div>
          )}
        </div>
      )}
      {flow.focus && !asTable && (
        <p className="flow-focus" aria-live="polite">
          Showing shops & people for <strong>{flow.nodes.find((n) => n.id === flow.focus).label}</strong>.{' '}
          <button
            className="link"
            onClick={() => {
              setFocus(null);
              setSelected(null);
            }}
          >
            Close
          </button>
        </p>
      )}
      {selected && (
        <Payments
          selection={selected}
          // the same payments, with their current categories
          items={transactions.filter((t) => selected.ids.has(t.id))}
          onClose={() => setSelected(null)}
          onOpenAll={() => onDrill(selected.filter)}
          onRecategorize={onRecategorize}
        />
      )}
    </section>
  );
}

/** Every payment behind one box, by date, with a subtotal per month; each can be re-categorized here. */
function Payments({ selection, items, onClose, onOpenAll, onRecategorize }) {
  const [newestFirst, setNewestFirst] = useState(false);
  const [status, setStatus] = useState(null); // { text, undo }
  const ref = useRef(null);
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    ref.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    setStatus(null);
  }, [selection.id]);

  const sorted = [...items].sort((a, b) => (a.date - b.date || a.id - b.id) * (newestFirst ? -1 : 1));
  const total = sorted.reduce((s, t) => s + Math.abs(t.amount), 0);
  const months = [];
  for (const t of sorted) {
    const key = `${t.date.getFullYear()}-${t.date.getMonth()}`;
    if (months.at(-1)?.key !== key) months.push({ key, date: t.date, items: [], total: 0 });
    months.at(-1).items.push(t);
    months.at(-1).total += Math.abs(t.amount);
  }
  const multiPayee = new Set(sorted.map((t) => t.merchantKey)).size > 1;
  const choices = selection.direction === 'in' ? INCOME_CATEGORIES : SPENDING_CATEGORIES;
  const categories = new Set(sorted.map((t) => t.category));
  const shared = categories.size === 1 ? sorted[0]?.category : '';
  const name = sorted[0]?.merchant ?? selection.label;

  const move = (scope, list, category) => {
    if (!onRecategorize || !category) return;
    const undo = onRecategorize({ scope, items: list, category });
    const what = scope === 'shop' ? `All ${list.length} ${list.length === 1 ? 'payment' : 'payments'} from ${name}` : `${list[0].merchant} on ${dayFmt.format(list[0].date)}`;
    setStatus({ text: `${what} now in ${category}. The chart is updated.`, undo });
  };

  // On phones the picker sits under the description (CSS shows one of the two).
  const picker = (t) => (
    <select
      name="paymentCategory"
      aria-label={`Category for ${t.merchant}, ${dayFmt.format(t.date)}, ${fmt(Math.abs(t.amount))}`}
      value={t.category}
      className={t.category !== t.guessed ? 'changed' : ''}
      onChange={(e) => move('payment', [t], e.target.value)}
    >
      {choices.map((c) => <option key={c}>{c}</option>)}
    </select>
  );

  return (
    <section className="payments" ref={ref} aria-labelledby="payments-title">
      <div className="payments-head">
        <div>
          <h3 id="payments-title">
            {selection.label}
            {!multiPayee && shared ? (
              <span className="muted"> in {shared}</span>
            ) : (
              selection.context && <span className="muted"> in {selection.context}</span>
            )}
          </h3>
          <p className="muted">
            {sorted.length} {sorted.length === 1 ? 'payment' : 'payments'} · {selection.direction === 'in' ? 'received' : 'paid'}{' '}
            <strong className="num">{fmt(total)}</strong>
          </p>
        </div>
        <div className="flow-controls">
          <button onClick={() => setNewestFirst(!newestFirst)} aria-pressed={newestFirst}>
            {newestFirst ? 'Newest First' : 'Oldest First'}
          </button>
          <button onClick={onOpenAll}>Open in Transactions</button>
          <button onClick={onClose} aria-label={`Close payments for ${selection.label}`}>Close</button>
        </div>
      </div>

      {onRecategorize && sorted.length > 0 && (
        <div className="recat">
          {!multiPayee ? (
            <label className="inline">
              {selection.direction === 'in' ? 'Type of all money from' : 'Category for all payments to'} <strong>{name}</strong>{' '}
              <select
                name="shopCategory"
                value={shared}
                className={sorted.some((t) => t.category !== t.guessed) ? 'changed' : ''}
                onChange={(e) => move('shop', sorted, e.target.value)}
              >
                {!shared && <option value="" disabled>Mixed</option>}
                {choices.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
          ) : (
            <span className="muted">Wrong category? Change it on any payment below. To move a whole shop, click it in the chart.</span>
          )}
          <p className="recat-status" role="status" aria-live="polite">
            {status && (
              <>
                {status.text}{' '}
                <button
                  className="link"
                  onClick={() => {
                    status.undo?.();
                    setStatus(null);
                  }}
                >
                  Undo
                </button>
              </>
            )}
          </p>
        </div>
      )}

      <div className="table-wrap payments-list">
        <table>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">{multiPayee ? 'Paid to / from' : 'Description'}</th>
              <th scope="col" className="method-col">Method</th>
              {onRecategorize && <th scope="col" className="cat-col">Category</th>}
              <th scope="col" className="num">Amount</th>
            </tr>
          </thead>
          {months.map((m) => (
            <tbody key={m.key}>
              <tr className="month-row">
                <th scope="rowgroup" colSpan={2}>{monthFmt.format(m.date)} · {m.items.length}×</th>
                <td className="method-col" />
                {onRecategorize && <td className="cat-col" />}
                <td className="num">{fmt(m.total)}</td>
              </tr>
              {m.items.map((t) => (
                <tr key={t.id}>
                  <td className="nowrap">{dayFmt.format(t.date)}</td>
                  <td>
                    {multiPayee && <span className="strong">{t.merchant}</span>}
                    <span className={multiPayee ? 'sub' : ''} title={t.description}>
                      {multiPayee ? t.lines?.slice(2).join(' ') || '' : t.description}
                    </span>
                    {onRecategorize && <span className="cat-inline">{picker(t)}</span>}
                  </td>
                  <td className="muted nowrap method-col">{CHANNELS[t.channel]}</td>
                  {onRecategorize && <td className="cat-col">{picker(t)}</td>}
                  <td className={`num ${t.amount > 0 ? 'in' : 'out'}`}>{fmt(Math.abs(t.amount))}</td>
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>Total</th>
              <td className="method-col" />
              {onRecategorize && <td className="cat-col" />}
              <td className="num">{fmt(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function FlowTable({ flow, scale }) {
  const label = (id) => flow.nodes.find((n) => n.id === id)?.label;
  return (
    <div className="table-wrap">
      <table>
        <caption className="sr-only">Money flow, from each source to each destination</caption>
        <thead>
          <tr>
            <th scope="col">From</th>
            <th scope="col">To</th>
            <th scope="col" className="num">Amount</th>
            <th scope="col" className="num">Share of Money Out</th>
          </tr>
        </thead>
        <tbody>
          {flow.links.map((l) => (
            <tr key={`${l.source}>${l.target}`}>
              <td>{label(l.source)}</td>
              <td>{label(l.target)}</td>
              <td className="num">{fmt(l.value)}</td>
              <td className="num muted">{pct(l.value, scale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
