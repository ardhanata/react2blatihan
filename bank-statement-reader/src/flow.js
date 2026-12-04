// Builds the nodes and links of the money-flow (Sankey) diagram:
//   where money came from  →  the account  →  where it went  (→ shops, when one is opened)
import { CHANNELS, groupSpending } from './categorize.js';

const ACCOUNT = 'acct';
const MAX_SOURCES = 4;
const MAX_TARGETS = 8;
const MAX_DETAILS = 6;

const sum = (list) => list.reduce((s, t) => s + Math.abs(t.amount), 0);

function topWithRest(groups, max, restLabel) {
  if (groups.length <= max) return groups;
  const top = groups.slice(0, max - 1);
  const rest = groups.slice(max - 1);
  return [
    ...top,
    {
      key: `__rest:${restLabel}`,
      label: restLabel,
      total: rest.reduce((s, g) => s + g.total, 0),
      count: rest.reduce((s, g) => s + g.count, 0),
      items: rest.flatMap((g) => g.items),
      folded: rest.map((g) => g.label ?? g.key),
    },
  ];
}

/**
 * transactions: categorized transactions for the period.
 * options.notSpending: categories that are not spending.
 * options.groupBy: 'category' | 'channel' for the "where it went" column.
 * options.focus: id of a "where it went" node to open into shops and people.
 */
export function buildFlow(transactions, { notSpending, groupBy = 'category', focus = null }) {
  const nodes = [];
  const links = [];
  const add = (node) => nodes.push({ value: 0, ...node });

  // ---- Money in
  const incoming = transactions.filter((t) => t.amount > 0);
  const fromOwn = incoming.filter((t) => t.category === 'Between my accounts');
  const fromInvest = incoming.filter((t) => t.category === 'Savings & investment');
  const income = incoming.filter((t) => !fromOwn.includes(t) && !fromInvest.includes(t));
  const incomeGroups = [...groupBy_(income, 'merchantKey').values()]
    .map((items) => ({ key: items[0].merchantKey, label: items[0].merchant, total: sum(items), count: items.length, items }))
    .sort((a, b) => b.total - a.total);
  const sources = topWithRest(incomeGroups, MAX_SOURCES, 'Other income');
  for (const g of sources) {
    add({ id: `src:${g.key}`, label: g.label, kind: 'source', items: g.items, folded: g.folded });
    links.push({ source: `src:${g.key}`, target: ACCOUNT, value: g.total, kind: 'in' });
  }
  if (fromOwn.length) {
    add({ id: 'src:own', label: 'From my other accounts', kind: 'source', items: fromOwn, muted: true });
    links.push({ source: 'src:own', target: ACCOUNT, value: sum(fromOwn), kind: 'in' });
  }
  if (fromInvest.length) {
    add({ id: 'src:invest', label: 'From investments', kind: 'source', items: fromInvest, muted: true });
    links.push({ source: 'src:invest', target: ACCOUNT, value: sum(fromInvest), kind: 'in' });
  }

  // ---- Money out
  const outgoing = transactions.filter((t) => t.amount < 0);
  const totalIn = sum(incoming);
  const totalOut = sum(outgoing);
  if (totalOut > totalIn) {
    add({ id: 'src:balance', label: 'Taken from balance', kind: 'source', muted: true, items: [] });
    links.push({ source: 'src:balance', target: ACCOUNT, value: totalOut - totalIn, kind: 'in' });
  }
  add({ id: ACCOUNT, label: 'Your account', kind: 'account' });

  const spendGroups = groupSpending(outgoing, groupBy, notSpending).map((g) => ({
    ...g,
    label: groupBy === 'channel' ? CHANNELS[g.key] : g.key,
  }));
  // "Other" always joins the folded group, so the diagram never shows both "Other" and "Everything else".
  const ordered = spendGroups.length > MAX_TARGETS
    ? [...spendGroups.filter((g) => g.key !== 'Other'), ...spendGroups.filter((g) => g.key === 'Other')]
    : spendGroups;
  const targets = topWithRest(ordered, MAX_TARGETS, 'Everything else');
  for (const g of targets) {
    add({ id: `tgt:${g.key}`, label: g.label, kind: 'target', items: g.items, folded: g.folded, groupKey: g.key });
    links.push({ source: ACCOUNT, target: `tgt:${g.key}`, value: g.total, kind: 'spend' });
  }
  for (const category of notSpending) {
    const items = outgoing.filter((t) => t.category === category);
    if (!items.length) continue;
    add({ id: `tgt:${category}`, label: category, kind: 'target', items, muted: true, groupKey: category });
    links.push({ source: ACCOUNT, target: `tgt:${category}`, value: sum(items), kind: 'other' });
  }
  if (totalIn > totalOut) {
    add({ id: 'tgt:kept', label: 'Kept in account', kind: 'target', muted: true, items: [] });
    links.push({ source: ACCOUNT, target: 'tgt:kept', value: totalIn - totalOut, kind: 'other' });
  }

  // ---- Shops and people behind one opened node
  const opened = focus && nodes.find((n) => n.id === focus && n.kind === 'target' && n.items.length);
  if (opened) {
    const merchants = groupSpending(opened.items, 'merchantKey', []).map((g) => ({ ...g, label: g.items[0].merchant }));
    for (const g of topWithRest(merchants, MAX_DETAILS, 'Others')) {
      const id = `det:${g.key}`;
      add({ id, label: g.label, kind: 'detail', items: g.items, folded: g.folded, merchantKey: g.folded ? null : g.key });
      links.push({ source: opened.id, target: id, value: g.total, kind: opened.muted ? 'other' : 'spend' });
    }
  }

  return { nodes, links, totalIn, totalOut, focus: opened ? opened.id : null };
}

function groupBy_(list, field) {
  const map = new Map();
  for (const t of list) {
    if (!map.has(t[field])) map.set(t[field], []);
    map.get(t[field]).push(t);
  }
  return map;
}
