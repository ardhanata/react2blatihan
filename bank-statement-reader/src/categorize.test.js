import { describe, it, expect } from 'vitest';
import { parseDescription, categorize, applySubcategories, groupSpending, groupBySubcategory, combineSubcategories, filterSubcategories, normalizeTags, mentionsOwner, recategorize, setSubcategory, listSubcategories, txKey, DEFAULT_NOT_SPENDING } from './categorize.js';
import { detectAccountName } from './parser.js';

describe('parseDescription', () => {
  it.each([
    ['Pembayaran QR ke Shopee Indonesia - QRIS 624817782904', 'qris', 'Shopee Indonesia'],
    ['Pembayaran QR ke WARUNG BU SRI 609224202445', 'qris', 'WARUNG BU SRI'],
    ['Pembayaran QR ke IDM QRIS LIVIN 628901134680', 'qris', 'IDM QRIS LIVIN'],
    ['QRIS PAYMENT KOPI SENJA JAKARTA', 'qris', 'KOPI SENJA JAKARTA'],
    ['Transfer BI Fast Ke BRI BUDI SANTOSO 21701059750508 arisan', 'transfer', 'BUDI SANTOSO'],
    ['Transfer ke Bank lain BSI 1400000/SITI AMINAH 900357100224400100', 'transfer', 'SITI AMINAH'],
    ['Transfer antar Mandiri RINA WATI', 'transfer', 'RINA WATI'],
    ['Pembayaran kartu kredit 4111111111111111', 'card', 'Credit card'],
    ['Penarikan tunai ATM 123456', 'cash', 'Cash'],
    ['Biaya transfer ke Bank lain', 'fee', 'Biaya transfer ke Bank lain'],
    ['Pembayaran GoPay Customer 081200000000', 'ewallet', 'GoPay'],
    ['Pembayaran ShopeePay 89381200000000', 'ewallet', 'ShopeePay'],
    ['Top-up e-money 6032000000001234', 'ewallet', 'E-money card …1234'],
    ['Pembayaran Tokopedia 8870881200000000', 'va', 'Tokopedia'],
    ['Pembayaran Midtrans 140447247238', 'va', 'Midtrans (shop not shown)'],
    ['Pembayaran Xendit 88908 88908014861317094', 'va', 'Xendit (shop not shown)'],
    ['Pembayaran Klik Indomaret Perkasa, PT 7000181200000000', 'va', 'Klik Indomaret'],
    ['BRIVA 12345678901234 SEKOLAH CERIA', 'va', 'SEKOLAH CERIA'],
    ['9511 00777Andi Wijaya KoperasidllSeptember Kantor Pusat', 'auto', 'Payroll deduction: Koperasi'],
  ])('%s', (description, channel, merchant) => {
    expect(parseDescription(description)).toMatchObject({ channel, merchant });
  });
});

describe('parseDescription with separate lines', () => {
  const lines = (s) => s.split('\n');
  it.each([
    ['Transfer ke BANK MANDIRI\nDEWI LESTARI 1234567890123\npelunasan', 'transfer', 'DEWI LESTARI'],
    ['Transfer BI Fast\nKe BRI\nBUDI SANTOSO 217010597505\narisan', 'transfer', 'BUDI SANTOSO'],
    ['Transfer ke Bank lain\nBSI 1400000/SITI AMINAH 900357100224400100', 'transfer', 'SITI AMINAH'],
    ['Transfer antar Mandiri\nDARI KLINIK SEHAT\nPengembalian deposit', 'transfer', 'KLINIK SEHAT'],
    ['Transfer otomatis\nDARI 1110001234567 KE 1110007654321', 'auto', 'Auto transfer to account …4321'],
    ['Transfer dari\nBANK BNI\nSITI AMINAH 1234567890', 'transfer', 'SITI AMINAH'],
    ['Transfer BI Fast\nDari BANK BNI\nSITI AMINAH 1234567890', 'transfer', 'SITI AMINAH'],
    ['Transfer dari\nOCBC NISP\nTOKO DIGITAL 1234567890\n-', 'transfer', 'TOKO DIGITAL'],
  ])('%s', (raw, channel, merchant) => {
    expect(parseDescription(raw.replace(/\n/g, ' '), lines(raw))).toMatchObject({ channel, merchant });
  });
});

describe('categorize', () => {
  const tx = (description, amount) => ({ id: Math.random(), date: new Date(2026, 8, 1), description, amount, balance: null });
  const run = (list, opts) => categorize(list, { ownerName: 'ANDI WIJAYA KUSUMA', ...opts });

  it('categorizes QRIS payments by merchant', () => {
    const out = run([
      tx('Pembayaran QR ke Shopee Indonesia - QRIS 6248177', -150000),
      tx('Pembayaran QR ke RS SEHAT SENTOSA - QRIS 625394069043', -500000),
      tx('Pembayaran QR ke Sate Taichan Mas Roni - QRIS 625394069043', -40000),
      tx('Pembayaran QR ke Access By KAI - QRIS 625394069043', -250000),
      tx('Pembayaran QR ke IDM QRIS LIVIN 628901134680', -56000),
      tx('Pembayaran QR ke ANEKA JAYA 628901134680', -10000),
    ]);
    expect(out.map((t) => t.category)).toEqual([
      'Online shopping', 'Health', 'Food & drink', 'Transport', 'Groceries', 'Other',
    ]);
  });

  it('sorts e-wallet top-ups and VA payments', () => {
    const out = run([
      tx('Pembayaran GoPay Customer 081200000000', -100000),
      tx('Pembayaran OVO 081200000000', -50000),
      tx('Pembayaran GoPay Customer 089900005678', -20000),
      tx('Pembayaran Tokopedia 8870881200000000', -250000),
      tx('Pembayaran Alfagift 8833681200000000', -70000),
      tx('Pembayaran Xendit 88908 88908014861317094', -410000),
    ]);
    expect(out.map((t) => [t.channel, t.merchant, t.category])).toEqual([
      ['ewallet', 'GoPay', 'E-wallet top-up'],
      ['ewallet', 'OVO', 'E-wallet top-up'],
      ['ewallet', 'GoPay to another number …5678', 'Transfers to others'],
      ['va', 'Tokopedia', 'Online shopping'],
      ['va', 'Alfagift', 'Groceries'],
      ['va', 'Xendit (shop not shown)', 'Online payment (unknown shop)'],
    ]);
  });

  it('recognises transfers between my own accounts', () => {
    expect(mentionsOwner('Transfer BI Fast Ke BRI ANDI WIJAYA KUSUM', 'ANDI WIJAYA KUSUMA')).toBe(true);
    expect(mentionsOwner('Transfer BI Fast Ke BRI ANDI SAPUTRA', 'ANDI WIJAYA KUSUMA')).toBe(false);
    const out = run([
      tx('Transfer BI Fast Ke BRI ANDI WIJAYA KUSUM 21701059750508', -5000000),
      tx('Transfer BI Fast Ke BRI SITI AMINAH 78401003238507', -2000000),
      tx('Transfer BI Fast Dari BCA ANDI WIJAYA KUSUM 2302866296', 4000000),
      tx('Transfer dari PT. MAJU JAYA GAJI', 9000000),
    ]);
    expect(out.map((t) => t.category)).toEqual(['Between my accounts', 'Transfers to others', 'Between my accounts', 'Salary & work income']);
  });

  it('sorts money in by what it was for', () => {
    const lines = (t, raw) => ({ ...t, lines: raw.split('\n') });
    const out = run([
      lines(tx('Transfer dari BANK MANDIRI KAS NEGARA 1234567890 Pembayaran tunjangan kinerja bulan Mei', 18000000),
        'Transfer dari BANK MANDIRI\nKAS NEGARA 1234567890\nPembayaran tunjangan kinerja bulan Mei'),
      lines(tx('Transfer dari BANK MANDIRI BUDI SANTOSO 1234567890 DL Bogor 5 sd 7 Agst', 1414500),
        'Transfer dari BANK MANDIRI\nBUDI SANTOSO 1234567890\nDL Bogor 5 sd 7 Agst'),
      tx('Transfer dari BANK BRI BENDAHARA 1234567890 Perjadin Pelatihan Cloud', 1189500),
      tx('Transfer antar Mandiri DARI RS SEHAT Pengembalian Kelebihan DEPOSIT', 4317300),
      tx('Bunga rekening', 5211),
      tx('Transfer dari BANK BNI SITI AMINAH 1234567890', 2000000),
    ]);
    expect(out.map((t) => t.category)).toEqual([
      'Salary & work income',
      'Business travel reimbursement',
      'Business travel reimbursement',
      'Refunds',
      'Interest',
      'Other income',
    ]);
  });

  it('gives a travel payer’s unexplained payments the travel type', () => {
    const out = run([
      tx('Transfer dari BANK MANDIRI BENDAHARA SATKER 1234567890 Perjadin Rapat Koordinasi', 1500000),
      tx('Transfer dari BANK MANDIRI BENDAHARA SATKER 1234567890 Migrasi Database', 1900000),
      tx('Transfer dari BANK MANDIRI RKK KANTOR CONTOH 1234567890', 900000),
      tx('Transfer dari BANK MANDIRI BPP 001 CONTOH 1234567890 Honorarium narasumber', 750000),
      tx('Transfer dari BANK BNI SITI AMINAH 1234567890', 300000),
    ]);
    expect(out.map((t) => t.category)).toEqual([
      'Business travel reimbursement',
      'Business travel reimbursement',
      'Business travel reimbursement',
      'Salary & work income',
      'Other income',
    ]);
  });

  it('spots refunds that match an earlier payment', () => {
    const out = run([
      { ...tx('Pembayaran GAPURA 8757000000000000', -1392795), date: new Date(2026, 8, 1) },
      { ...tx('Transfer dari BANK OCBC TOKO DIGITAL 1234567890', 1392795), date: new Date(2026, 8, 11) },
      { ...tx('Transfer dari BANK BNI SITI AMINAH 1234567890', 50000), date: new Date(2026, 8, 12) },
      { ...tx('Pembayaran QR ke WARUNG BU SRI 609224202445', -50000), date: new Date(2026, 8, 2) },
    ]);
    expect(out.map((t) => t.category)).toEqual(['Online payment (unknown shop)', 'Refunds', 'Other income', 'Food & drink']);
  });

  it('keeps separate overrides for money in and money out', () => {
    const list = [
      tx('Transfer BI Fast Ke BRI SITI AMINAH 78401003238507', -2000000),
      tx('Transfer BI Fast Dari BRI SITI AMINAH 78401003238507', 3000000),
    ];
    const out = run(list, { overrides: { 'in:SITI AMINAH': 'Salary & work income' } });
    expect(out.map((t) => t.category)).toEqual(['Transfers to others', 'Salary & work income']);
  });

  it('applies user overrides to money out only', () => {
    const out = run([tx('Pembayaran QR ke ANEKA JAYA 628901134680', -10000)], { overrides: { 'ANEKA JAYA': 'Groceries' } });
    expect(out[0]).toMatchObject({ category: 'Groceries', guessed: 'Other' });
  });

  it('groups spending and leaves out non-spending categories', () => {
    const out = run([
      tx('Pembayaran QR ke Kopi Kita - QRIS 1234567', -20000),
      tx('Pembayaran QR ke Kopi Kita - QRIS 7654321', -30000),
      tx('Transaksi investasi', -700000),
      tx('Transfer dari PT. MAJU JAYA GAJI', 9000000),
    ]);
    const groups = groupSpending(out, 'merchant', DEFAULT_NOT_SPENDING);
    expect(groups.map((g) => [g.key, g.total, g.count])).toEqual([['Kopi Kita', 50000, 2]]);
  });
});

describe('detectAccountName', () => {
  it('reads "Nama/Name : …" above the header', () => {
    const rows = [
      ['e-Statement'],
      ['Nama/Name', ':', 'ANDI WIJAYA KUSUMA ', 'Periode/Period', ':', '01 Sep 2026 - 30 Sep 2026'],
      ['No', 'Tanggal', 'Keterangan', 'Dana Masuk (IDR)', 'Dana Keluar (IDR)', 'Saldo (IDR)'],
    ];
    expect(detectAccountName(rows, 2)).toBe('ANDI WIJAYA KUSUMA');
    expect(detectAccountName(rows, 0)).toBe('');
  });
});

describe('recategorize from the money flow', () => {
  const tx = (id, day, description, amount) => ({ id, date: new Date(2026, 9, day), description, amount });
  const list = [
    tx(1, 3, 'Pembayaran QR ke Shopee Indonesia 609400000001', -110000),
    tx(2, 9, 'Pembayaran QR ke Shopee Indonesia 609400000002', -45000),
    tx(3, 12, 'Pembayaran QR ke KOPI SENJA 609400000003', -30000),
  ];
  const shop = (o) => categorize(list, { overrides: o });

  it('moves one payment on its own and leaves the rest of the shop', () => {
    const before = shop({});
    const o = recategorize({}, { scope: 'payment', items: [before[1]], category: 'Food & drink' });
    const after = shop(o);
    expect(after[1].category).toBe('Food & drink');
    expect(after[0].category).toBe(before[0].category);
    expect(Object.keys(o)).toEqual([txKey(list[1])]);
  });

  it('moves a whole shop and forgets single-payment choices for it', () => {
    let o = recategorize({}, { scope: 'payment', items: [shop({})[1]], category: 'Food & drink' });
    const shopee = shop(o).filter((t) => t.merchant === 'Shopee Indonesia');
    o = recategorize(o, { scope: 'shop', items: shopee, category: 'Groceries' });
    expect(shop(o).map((t) => t.category).slice(0, 2)).toEqual(['Groceries', 'Groceries']);
    expect(o).toEqual({ 'SHOPEE INDONESIA': 'Groceries' });
  });

  it('drops the choice when it matches the guess again', () => {
    const t = shop({})[0];
    let o = recategorize({}, { scope: 'payment', items: [t], category: 'Food & drink' });
    o = recategorize(o, { scope: 'payment', items: [shop(o)[0]], category: t.category });
    expect(o).toEqual({});
    o = recategorize({}, { scope: 'shop', items: [t], category: 'Shopping' });
    o = recategorize(o, { scope: 'shop', items: [shop(o)[0]], category: t.guessed });
    expect(o).toEqual({});
  });

  it('sets, lists and clears Category 2 per payment', () => {
    const base = shop({});
    let subs = setSubcategory({}, { items: [base[0]], category2: '  Cat food  ' });
    subs = setSubcategory(subs, { items: [base[1]], category2: 'Gadgets' });
    subs = setSubcategory(subs, { items: [base[2]], category2: 'Cat food' });
    const tagged = categorize(list, { subcategories: subs });
    expect(tagged.map((t) => t.category2)).toEqual(['Cat food', 'Gadgets', 'Cat food']);
    expect(listSubcategories(subs)).toEqual(['Cat food', 'Gadgets']);

    subs = setSubcategory(subs, { items: [tagged[1]], category2: '   ' });
    expect(applySubcategories(base, subs)[1].category2).toBe('');
    expect(categorize(list, { subcategories: subs })[1].category2).toBe('');
    expect(listSubcategories(subs)).toEqual(['Cat food']);
  });

  it('summarizes Category 2 for both spending and earning', () => {
    const mixed = [
      ...list,
      tx(4, 15, 'Transfer dari PT. MAJU JAYA Freelance Oktober', 2500000),
      tx(5, 20, 'Transfer dari BANK BNI SITI AMINAH Bonus proyek', 1000000),
    ];
    const base = categorize(mixed);
    let subs = setSubcategory({}, { items: [base[0], base[2]], category2: 'Office supplies' });
    subs = setSubcategory(subs, { items: [base[3]], category2: 'Client project' });
    const tagged = applySubcategories(base, subs);

    const outSummary = groupBySubcategory(tagged, { direction: 'out', exclude: DEFAULT_NOT_SPENDING });
    expect(outSummary.labeled.map((g) => [g.key, g.total, g.count, g.merchants])).toEqual([
      ['Office supplies', 140000, 2, ['Shopee Indonesia', 'KOPI SENJA']],
    ]);
    expect(outSummary.unlabeled).toMatchObject({ total: 45000, count: 1 });
    expect(outSummary.grandTotal).toBe(185000);

    const inSummary = groupBySubcategory(tagged, { direction: 'in', exclude: DEFAULT_NOT_SPENDING });
    expect(inSummary.labeled.map((g) => [g.key, g.total, g.count])).toEqual([['Client project', 2500000, 1]]);
    expect(inSummary.unlabeled).toMatchObject({ total: 1000000, count: 1 });

    // Both directions side by side
    const both = combineSubcategories(outSummary, inSummary);
    expect(both.rows.map((r) => [r.key, r.spent, r.earned, r.net])).toEqual([
      ['Client project', 0, 2500000, 2500000],
      ['Office supplies', 140000, 0, -140000],
    ]);
    expect(both.unlabeled).toMatchObject({ spent: 45000, earned: 1000000 });
    expect(both).toMatchObject({ labeledSpent: 140000, labeledEarned: 2500000, labeledNet: 2360000, totalSpent: 185000, totalEarned: 3500000 });
  });

  it('puts one label that has both spending and earning on a single row', () => {
    const base = categorize([
      tx(1, 3, 'Pembayaran QR ke Shopee Indonesia 609400000001', -100000),
      tx(2, 9, 'Transfer dari PT. MAJU JAYA Refund proyek', 30000),
    ]);
    const subs = setSubcategory(setSubcategory({}, { items: [base[0]], category2: 'Project X' }), { items: [base[1]], category2: 'Project X' });
    const tagged = applySubcategories(base, subs);
    const both = combineSubcategories(
      groupBySubcategory(tagged, { direction: 'out' }),
      groupBySubcategory(tagged, { direction: 'in' }),
    );
    expect(both.rows).toHaveLength(1);
    expect(both.rows[0]).toMatchObject({ key: 'Project X', spent: 100000, spentCount: 1, earned: 30000, earnedCount: 1, net: -70000 });
    expect(both.rows[0].merchants).toContain('Shopee Indonesia');
  });

  it('filters Category 2 labels by label name or shop, and drops unlabeled while filtering', () => {
    const base = categorize([
      tx(1, 3, 'Pembayaran QR ke Shopee Indonesia 609400000001', -100000),
      tx(2, 5, 'Pembayaran QR ke KOPI SENJA 609400000002', -30000),
      tx(3, 7, 'Pembayaran QR ke WARUNG BU SRI 609400000003', -20000),
    ]);
    let subs = setSubcategory({}, { items: [base[0]], category2: 'Project Alpha' });
    subs = setSubcategory(subs, { items: [base[1]], category2: 'Team lunch' });
    const sum = groupBySubcategory(applySubcategories(base, subs), { direction: 'out' });

    expect(filterSubcategories(sum, '')).toBe(sum);
    expect(filterSubcategories(sum, '  ')).toBe(sum);
    const alpha = filterSubcategories(sum, 'ALPHA');
    expect(alpha.labeled.map((g) => g.key)).toEqual(['Project Alpha']);
    expect(alpha).toMatchObject({ labeledTotal: 100000, grandTotal: 100000, totalCount: 1 });
    expect(alpha.unlabeled).toMatchObject({ total: 0, count: 0 });
    // by shop, and every word has to match
    expect(filterSubcategories(sum, 'kopi').labeled.map((g) => g.key)).toEqual(['Team lunch']);
    expect(filterSubcategories(sum, 'team kopi').labeled).toHaveLength(1);
    expect(filterSubcategories(sum, 'team shopee').labeled).toHaveLength(0);
  });

  it('treats Category 2 as tags: several per payment, added, removed, deduplicated', () => {
    expect(normalizeTags(['  Gift ', 'gift', 'Home  office', ''])).toEqual(['Gift', 'Home office']);
    expect(normalizeTags('Legacy label, with comma')).toEqual(['Legacy label, with comma']); // old saved value
    expect(normalizeTags(undefined)).toEqual([]);

    const base = categorize([
      tx(1, 3, 'Pembayaran QR ke Shopee Indonesia 609400000001', -100000),
      tx(2, 9, 'Pembayaran QR ke Shopee Indonesia 609400000002', -50000),
    ]);
    let subs = setSubcategory({}, { items: [base[0]], category2: ['Gift', 'Project X'] });
    subs = setSubcategory(subs, { items: base, add: ['gift', 'Home'] }); // adds to every payment, no duplicates
    expect(subs[base[0].txKey]).toEqual(['Gift', 'Project X', 'Home']);
    expect(subs[base[1].txKey]).toEqual(['gift', 'Home']);
    subs = setSubcategory(subs, { items: [base[0]], remove: ['PROJECT x'] });
    expect(subs[base[0].txKey]).toEqual(['Gift', 'Home']);
    subs = setSubcategory(subs, { items: base, remove: ['gift', 'home'] });
    expect(subs).toEqual({});

    // an old saved string still works
    const tagged = applySubcategories(base, { [base[0].txKey]: 'Old label' });
    expect(tagged[0].tags).toEqual(['Old label']);
    expect(tagged[0].category2).toBe('Old label');
    expect(tagged[1].tags).toEqual([]);
  });

  it('counts a payment under each of its tags but once in the totals', () => {
    const base = categorize([
      tx(1, 3, 'Pembayaran QR ke Shopee Indonesia 609400000001', -100000),
      tx(2, 9, 'Pembayaran QR ke KOPI SENJA 609400000002', -40000),
      tx(3, 12, 'Pembayaran QR ke WARUNG BU SRI 609400000003', -10000),
    ]);
    let subs = setSubcategory({}, { items: [base[0]], category2: ['Gift', 'Birthday'] });
    subs = setSubcategory(subs, { items: [base[1]], category2: ['Gift'] });
    const sum = groupBySubcategory(applySubcategories(base, subs), { direction: 'out' });
    expect(sum.labeled.map((g) => [g.key, g.total, g.count])).toEqual([
      ['Gift', 140000, 2],
      ['Birthday', 100000, 1],
    ]);
    expect(sum).toMatchObject({ labeledTotal: 140000, labeledCount: 2, grandTotal: 150000, overlap: true });
    expect(sum.unlabeled).toMatchObject({ total: 10000, count: 1 });
    const none = groupBySubcategory(applySubcategories(base, setSubcategory({}, { items: [base[0], base[1]], category2: ['Gift'] })), { direction: 'out' });
    expect(none.overlap).toBe(false);
    // filtering keeps totals unique
    const f = filterSubcategories(sum, 'gift birthday');
    expect(f.labeled.map((g) => g.key)).toEqual([]);
    const g = filterSubcategories(sum, 'gift');
    expect(g).toMatchObject({ labeledTotal: 140000, totalCount: 2 });
    const both = combineSubcategories(sum, groupBySubcategory([], { direction: 'in' }));
    expect(both).toMatchObject({ labeledSpent: 140000, overlap: true });
    expect(both.rows.map((r) => r.spent)).toEqual([140000, 100000]);
  });
});
