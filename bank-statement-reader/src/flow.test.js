import { describe, it, expect } from 'vitest';
import { buildFlow } from './flow.js';
import { categorize, setSubcategory, DEFAULT_NOT_SPENDING } from './categorize.js';

const tx = (description, amount) => ({ id: Math.random(), date: new Date(2026, 8, 1), description, amount, balance: null });
const data = categorize(
  [
    tx('Transfer dari PT. MAJU JAYA GAJI', 10000000),
    tx('Transfer BI Fast Dari BCA ANDI WIJAYA 2302866296', 2000000),
    tx('Pembayaran QR ke Kopi Kita - QRIS 1234567', -50000),
    tx('Pembayaran QR ke Shopee Indonesia - QRIS 7654321', -450000),
    tx('Pembayaran QR ke Shopee Indonesia - QRIS 7654322', -500000),
    tx('Transaksi investasi', -1000000),
  ],
  { ownerName: 'ANDI WIJAYA' },
);
const opts = { notSpending: DEFAULT_NOT_SPENDING };
const flowsInto = (flow, id) => flow.links.filter((l) => l.target === id).reduce((s, l) => s + l.value, 0);
const flowsOutOf = (flow, id) => flow.links.filter((l) => l.source === id).reduce((s, l) => s + l.value, 0);

describe('buildFlow', () => {
  it('balances money in and out of the account', () => {
    const flow = buildFlow(data, opts);
    expect(flowsInto(flow, 'acct')).toBe(12000000);
    expect(flowsOutOf(flow, 'acct')).toBe(12000000);
    expect(flow.nodes.map((n) => n.label)).toEqual([
      'Salary & work income',
      'From my other accounts',
      'Your account',
      'Online shopping',
      'Food & drink',
      'Savings & investment',
      'Kept in account',
    ]);
  });

  it('adds "Taken from balance" when more goes out than comes in', () => {
    const flow = buildFlow(data.filter((t) => t.amount < 0), opts);
    expect(flow.nodes[0]).toMatchObject({ id: 'src:balance', label: 'Taken from balance' });
    expect(flowsInto(flow, 'acct')).toBe(flowsOutOf(flow, 'acct'));
  });

  it('groups by payment method', () => {
    const flow = buildFlow(data, { ...opts, groupBy: 'channel' });
    expect(flow.nodes.find((n) => n.id === 'tgt:qris')).toMatchObject({ label: 'QRIS (scan to pay)' });
  });

  it('opens a node into shops', () => {
    const flow = buildFlow(data, { ...opts, groupBy: 'channel', focus: 'tgt:qris' });
    const details = flow.nodes.filter((n) => n.kind === 'detail');
    expect(details.map((n) => n.label)).toEqual(['Shopee Indonesia', 'Kopi Kita']);
    expect(flowsOutOf(flow, 'tgt:qris')).toBe(1000000);
  });

  it('folds small groups into one node', () => {
    const many = categorize(
      Array.from({ length: 12 }, (_, i) => tx(`Pembayaran QR ke TOKO NOMOR ${String.fromCharCode(65 + i)} - QRIS 1234567`, -(i + 1) * 1000)),
    );
    const flow = buildFlow(many, { ...opts, groupBy: 'channel', focus: 'tgt:qris' });
    const details = flow.nodes.filter((n) => n.kind === 'detail');
    expect(details).toHaveLength(6);
    expect(details.at(-1)).toMatchObject({ label: 'Others', merchantKey: null });
    expect(details.at(-1).folded).toHaveLength(7);
  });

  it('breaks down an opened shop by Category 2', () => {
    const subs = setSubcategory({}, { items: [data[3]], category2: 'Gadgets' });
    const tagged = categorize(data, { ownerName: 'ANDI WIJAYA', subcategories: subs });
    const flow = buildFlow(tagged, {
      ...opts,
      groupBy: 'category',
      focus: 'tgt:Online shopping',
      detailFocus: 'det:SHOPEE INDONESIA',
    });
    const subNodes = flow.nodes.filter((n) => n.kind === 'sub');
    expect(subNodes.map((n) => [n.label, n.subKey, n.muted])).toEqual([
      ['Gadgets', 'Gadgets', false],
      ['Untagged', '', true],
    ]);
    expect(flowsOutOf(flow, 'det:SHOPEE INDONESIA')).toBe(950000);
  });

  it('follows the first tag when a payment has several, so the boxes still add up', () => {
    const subs = setSubcategory({}, { items: [data[3]], category2: ['Gadgets', 'Gift'] });
    const tagged = categorize(data, { ownerName: 'ANDI WIJAYA', subcategories: subs });
    const flow = buildFlow(tagged, { ...opts, groupBy: 'category', focus: 'tgt:Online shopping', detailFocus: 'det:SHOPEE INDONESIA' });
    const subNodes = flow.nodes.filter((n) => n.kind === 'sub');
    expect(subNodes.map((n) => n.subKey)).toEqual(['Gadgets', '']); // no separate "Gift" box
    expect(flowsOutOf(flow, 'det:SHOPEE INDONESIA')).toBe(950000); // every payment counted once
  });
});
