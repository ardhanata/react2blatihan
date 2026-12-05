import { useEffect, useMemo, useRef, useState } from 'react';
import { sankey, sankeyLinkHorizontal } from 'd3-sankey';
import { buildFlow } from './flow.js';
import { CHANNELS, INCOME_CATEGORIES, SPENDING_CATEGORIES } from './categorize.js';
import TagInput from './TagInput.jsx';

const moneyFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const monthFmt = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const compactFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const fmt = (n) => moneyFmt.format(Math.round(n));
const pct = (n, total) => (total ? `${Math.round((n / total) * 100)}%` : '');
const clip = (s, max) => (s.length > max ? `${s.slice(0, Math.max(max - 1, 1))}…` : s);

const NODE_WIDTH = 12;
const ROW = 48; // vertical room per node in the busiest column (sizes in this file follow the 4px grid)
const column = (n) =>
  n.kind === 'source' ? 0 : n.kind === 'account' ? 1 : n.kind === 'target' ? 2 : n.kind === 'detail' ? 3 : 4;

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
 * onSubcategorize({ items, category2 | add | remove }) sets, adds or removes tags (Category 2) on
 * payments and returns a function that undoes it.
 */
export default function MoneyFlow({
  transactions,
  notSpending,
  groupBy,
  onGroupBy,
  onDrill,
  onRecategorize,
  onSubcategorize,
  subcategories = [],
  periodControl = null,
  title = 'Where your money flows',
}) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(0);
  const [focus, setFocus] = useState(null);
  const [detailFocus, setDetailFocus] = useState(null);
  const [hover, setHover] = useState(null); // { id, x, y, text }
  const [asTable, setAsTable] = useState(false);
  const [selected, setSelected] = useState(null); // node whose payments are listed under the chart
  // Changing a category gives new transaction objects; only a different statement or period resets the view.
  const dataset = `${transactions.length}:${transactions[0]?.id}:${transactions.at(-1)?.id}`;

  // Measure in an effect, never during render. Re-attach when returning from table view.
  useEffect(() => {
    if (asTable) return undefined;
    const el = wrap.current;
    if (!el) return undefined;
    const initial = Math.floor(el.getBoundingClientRect().width);
    if (initial > 0) setWidth(initial);
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.floor(entry.contentRect.width);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [asTable]);
  useEffect(() => {
    setFocus(null);
    setDetailFocus(null);
    setSelected(null);
  }, [groupBy, dataset]);

  const flow = useMemo(
    () => buildFlow(transactions, { notSpending, groupBy, focus, detailFocus }),
    [transactions, notSpending, groupBy, focus, detailFocus],
  );
  const scale = flow.totalOut || 1;

  const layout = useMemo(() => {
    if (!width || !flow.links.length) return null;
    const narrow = width < 560;
    const medium = width < 780;
    // On smaller screens zoom into the active branch so columns stay legible.
    const zoom = narrow && flow.detailFocus
      ? 'detail'
      : narrow && flow.focus
        ? 'target'
        : medium && flow.detailFocus
          ? 'branch'
          : null;
    const columns =
      zoom === 'detail' || zoom === 'target' ? 2 : zoom === 'branch' ? 3 : flow.detailFocus ? 5 : flow.focus ? 4 : 3;
    const colOf =
      zoom === 'detail'
        ? (n) => (n.kind === 'sub' ? 1 : 0)
        : zoom === 'target'
          ? (n) => (n.kind === 'detail' ? 1 : 0)
          : zoom === 'branch'
            ? (n) => (n.kind === 'sub' ? 2 : n.kind === 'detail' ? 1 : 0)
            : column;
    const shown =
      zoom === 'detail'
        ? flow.nodes.filter((n) => n.id === flow.detailFocus || n.kind === 'sub')
        : zoom === 'target'
          ? flow.nodes.filter((n) => n.id === flow.focus || n.kind === 'detail')
          : zoom === 'branch'
            ? flow.nodes.filter((n) => n.id === flow.focus || n.kind === 'detail' || n.kind === 'sub')
            : flow.nodes;
    const ids = new Set(shown.map((n) => n.id));
    // On a phone, income labels sit inside the chart (over the grey bands) instead of in a margin.
    const inside = narrow && columns === 3;
    const left = inside
      ? 0
      : zoom === 'detail' || zoom === 'target'
        ? Math.round(width * 0.36)
        : narrow
          ? Math.round(width * 0.29)
          : Math.min(flow.detailFocus ? 168 : 190, Math.round(width * (flow.detailFocus ? 0.17 : 0.2)));
    const right = narrow
      ? Math.round(width * (inside ? 0.38 : 0.41))
      : Math.min(flow.detailFocus ? 200 : 230, Math.round(width * (flow.detailFocus ? 0.2 : 0.24)));
    const perColumn = [0, 1, 2, 3, 4].map((d) => shown.filter((n) => colOf(n) === d).length);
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

  const selectDetail = (node, parent) => ({
    id: node.id,
    label: node.label,
    ids: new Set(node.items.map((t) => t.id)),
    direction: 'out',
    filter: node.merchantKey
      ? { merchant: node.merchantKey, merchantLabel: node.label }
      : groupBy === 'channel'
        ? { channel: parent?.groupKey }
        : { category: parent?.groupKey },
    context: parent?.label,
  });

  const activate = (node) => {
    if (!onDrill) return;
    if (node.kind === 'target' && node.items.length) {
      setFocus(focus === node.id ? null : node.id);
      setDetailFocus(null);
      setSelected(null);
      return;
    }
    if (node.kind === 'detail') {
      const parent = flow.nodes.find((n) => n.id === flow.focus);
      if (detailFocus === node.id && selected?.id === node.id) {
        setDetailFocus(null);
        setSelected(null);
      } else {
        setDetailFocus(node.id);
        setSelected(selectDetail(node, parent));
      }
      return;
    }
    if (node.kind === 'sub') {
      const parent = flow.nodes.find((n) => n.id === flow.focus);
      const shop = flow.nodes.find((n) => n.id === flow.detailFocus);
      if (selected?.id === node.id) {
        setSelected(shop ? selectDetail(shop, parent) : null);
      } else {
        const baseFilter = shop?.merchantKey
          ? { merchant: shop.merchantKey, merchantLabel: shop.label }
          : groupBy === 'channel'
            ? { channel: parent?.groupKey }
            : { category: parent?.groupKey };
        setSelected({
          id: node.id,
          label: node.label,
          ids: new Set(node.items.map((t) => t.id)),
          direction: 'out',
          isSubSlice: true,
          filter: node.subKey !== null ? { ...baseFilter, primaryTag: node.subKey } : baseFilter,
          context: shop?.label,
        });
      }
      return;
    }
    // Income types list their payments right under the chart.
    if (node.kind === 'source' && node.groupKey) {
      setSelected(
        selected?.id === node.id
          ? null
          : {
              id: node.id,
              label: node.label,
              ids: new Set(node.items.map((t) => t.id)),
              direction: 'in',
              filter: { category: node.groupKey, direction: 'in' },
              context: null,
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
        : onDrill && node.kind === 'detail'
          ? `\n${flow.detailFocus === node.id && selected?.id === node.id ? 'Click to hide breakdown & payments' : 'Click to break down by Category 2 & list payments'}`
          : onDrill && node.kind === 'sub'
            ? `\n${selected?.id === node.id ? 'Click to show all payments for this shop' : 'Click to filter payments below'}`
            : onDrill && node.kind === 'source' && node.groupKey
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
              ? 'Click a box on the right to see shops and people, then click a shop to break it down by Category 2 and label each payment below. Boxes on the left list that income.'
              : 'Example with a fictional statement.'}
          </p>
        </div>
        <div className="flow-controls">
          {periodControl}
          {onGroupBy && (
            <div className="segmented" role="group" aria-label="Show money going to">
              {[['category', 'Categories'], ['channel', 'Payment methods']].map(([v, l]) => (
                <button key={v} aria-pressed={groupBy === v} onClick={() => onGroupBy(v)}>{l}</button>
              ))}
            </div>
          )}
          <button onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>{asTable ? 'Show diagram' : 'Show as table'}</button>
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
              role={onDrill ? 'group' : 'img'}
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
                    onDrill &&
                    (n.kind === 'sub' || n.kind === 'detail' || (n.kind === 'target' && n.items.length > 0) || (n.kind === 'source' && !!n.groupKey));
                  const labelLeft =
                    (n.kind === 'source' && !layout.inside) ||
                    (n.kind === 'target' &&
                      (layout.zoom === 'target' || layout.zoom === 'branch' || (layout.columns >= 4 && n.id !== flow.focus))) ||
                    (n.kind === 'detail' &&
                      (layout.zoom === 'detail' || (!!flow.detailFocus && n.id !== flow.detailFocus)));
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
                  const isOpen = flow.focus === n.id || flow.detailFocus === n.id || selected?.id === n.id;
                  return (
                    <g
                      key={n.id}
                      className={`node ${n.kind} ${n.muted ? 'muted' : ''} ${interactive ? 'interactive' : ''} ${related?.has(n.id) ? 'on' : ''} ${isOpen ? 'open' : ''}`}
                      tabIndex={interactive ? 0 : -1}
                      role={interactive ? 'button' : undefined}
                      aria-label={interactive ? tipFor(n).replace(/\n/g, '. ') : undefined}
                      aria-expanded={
                        interactive
                          ? n.kind === 'target'
                            ? flow.focus === n.id
                            : n.kind === 'detail'
                              ? flow.detailFocus === n.id
                              : selected?.id === n.id
                          : undefined
                      }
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
          {flow.detailFocus ? (
            <>
              Showing Category 2 for <strong>{flow.nodes.find((n) => n.id === flow.detailFocus)?.label}</strong> in{' '}
              <strong>{flow.nodes.find((n) => n.id === flow.focus)?.label}</strong>.{' '}
              <button
                className="link"
                onClick={() => {
                  setDetailFocus(null);
                  setSelected(null);
                }}
              >
                Back to {flow.nodes.find((n) => n.id === flow.focus)?.label}
              </button>
              {' · '}
            </>
          ) : (
            <>
              Showing shops & people for <strong>{flow.nodes.find((n) => n.id === flow.focus)?.label}</strong>.{' '}
            </>
          )}
          <button
            className="link"
            onClick={() => {
              setFocus(null);
              setDetailFocus(null);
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
          onSubcategorize={onSubcategorize}
          subcategories={subcategories}
        />
      )}
    </section>
  );
}

/** Every payment behind one box, by date, with a subtotal per month; each can be re-categorized here. */
function Payments({ selection, items, onClose, onOpenAll, onRecategorize, onSubcategorize, subcategories = [] }) {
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

  const tag = (t, tags) => {
    if (!onSubcategorize) return;
    const undo = onSubcategorize({ items: [t], category2: tags });
    const label = `${t.merchant} on ${dayFmt.format(t.date)}`;
    setStatus({
      text: tags.length ? `${label} tagged ${tags.map((x) => `“${x}”`).join(', ')}. The chart is updated.` : `Tags cleared for ${label}. The chart is updated.`,
      undo,
    });
  };

  // One tap or one entry tags every payment in the list.
  const tagAll = (tags) => {
    if (!onSubcategorize || !tags.length) return;
    const undo = onSubcategorize({ items: sorted, add: tags });
    setStatus({
      text: `Added ${tags.map((x) => `“${x}”`).join(', ')} to all ${sorted.length} ${sorted.length === 1 ? 'payment' : 'payments'}. The chart is updated.`,
      undo,
    });
  };
  const quickTags = subcategories.slice(0, 6);

  // On phones the pickers sit under the description (CSS shows one of the two).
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

  const subPicker = (t) => (
    <TagInput
      tags={t.tags}
      listId="cat2-flow-options"
      ariaLabel={`Tags for ${t.merchant}, ${dayFmt.format(t.date)}, ${fmt(Math.abs(t.amount))}`}
      onCommit={(next) => tag(t, next)}
    />
  );

  return (
    <section className="payments" ref={ref} aria-labelledby="payments-title">
      {onSubcategorize && (
        <datalist id="cat2-flow-options">
          {subcategories.map((s) => <option key={s} value={s} />)}
        </datalist>
      )}
      <div className="payments-head">
        <div>
          <h3 id="payments-title">
            {selection.label}
            {selection.context ? (
              <span className="muted"> in {selection.context}</span>
            ) : (
              !multiPayee && shared && <span className="muted"> in {shared}</span>
            )}
          </h3>
          <p className="muted">
            {sorted.length} {sorted.length === 1 ? 'payment' : 'payments'} · {selection.direction === 'in' ? 'received' : 'paid'}{' '}
            <strong className="num">{fmt(total)}</strong>
          </p>
        </div>
        <div className="flow-controls">
          <button onClick={() => setNewestFirst(!newestFirst)} aria-pressed={newestFirst}>
            {newestFirst ? 'Newest first' : 'Oldest first'}
          </button>
          <button onClick={onOpenAll}>Open in transactions</button>
          <button onClick={onClose} aria-label={`Close payments for ${selection.label}`}>Close</button>
        </div>
      </div>

      {onRecategorize && sorted.length > 0 && (
        <div className="recat">
          {!multiPayee && !selection.isSubSlice ? (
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
          ) : selection.isSubSlice ? (
            <span className="muted">
              Showing {selection.label} in {selection.context}. Change any payment below, or click {selection.context} in the chart to move all of its payments.
            </span>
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

      {onSubcategorize && sorted.length > 0 && (
        <div className="bulk-tags">
          <div className="bulk-tags-row">
            <span className="bulk-label" id="bulk-tags-label">Tag all {sorted.length} {sorted.length === 1 ? 'payment' : 'payments'}</span>
            <TagInput tags={[]} listId="cat2-flow-options" ariaLabel={`Add a tag to all ${sorted.length} payments`} placeholder="Type a tag, press Enter…" onCommit={tagAll} />
          </div>
          {quickTags.length > 0 && (
            <ul className="tag-suggest" aria-label="Tags you already use">
              {quickTags.map((x) => (
                <li key={x}>
                  <button type="button" className="tag tag-add" onClick={() => tagAll([x])} aria-label={`Add tag ${x} to all payments`}>
                    <span aria-hidden="true">+</span> {x}
                  </button>
                </li>
              ))}
            </ul>
          )}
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
              {onSubcategorize && <th scope="col" className="cat2-col">Tags</th>}
              <th scope="col" className="num">Amount</th>
            </tr>
          </thead>
          {months.map((m) => (
            <tbody key={m.key}>
              <tr className="month-row">
                <th scope="rowgroup" colSpan={2}>{monthFmt.format(m.date)} · {m.items.length}×</th>
                <td className="method-col" />
                {onRecategorize && <td className="cat-col" />}
                {onSubcategorize && <td className="cat2-col" />}
                <td className="num">{fmt(m.total)}</td>
              </tr>
              {m.items.map((t) => (
                <tr key={t.id}>
                  <td className="nowrap">{dayFmt.format(t.date)}</td>
                  <td>
                    <span className="pay-desc">
                      {multiPayee && <span className="strong">{t.merchant}</span>}
                      <span className={multiPayee ? 'sub' : ''} title={t.description}>
                        {multiPayee ? t.lines?.slice(2).join(' ') || '' : t.description}
                      </span>
                    </span>
                    {(onRecategorize || onSubcategorize) && (
                      <span className="cat-inline">
                        {onRecategorize && (
                          <>
                            <span className="card-field-label">Category</span>
                            {picker(t)}
                          </>
                        )}
                        {onSubcategorize && (
                          <>
                            <span className="card-field-label">Tags</span>
                            {subPicker(t)}
                          </>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="muted nowrap method-col">{CHANNELS[t.channel]}</td>
                  {onRecategorize && <td className="cat-col">{picker(t)}</td>}
                  {onSubcategorize && <td className="cat2-col">{subPicker(t)}</td>}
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
              {onSubcategorize && <td className="cat2-col" />}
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
