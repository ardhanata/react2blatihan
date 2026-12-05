// Turns a bank description into { channel, merchant, category }.
// Rules are tuned for Indonesian bank exports (Mandiri, BCA, BRI, BNI, BSI…)
// and fall back to sensible guesses for others. Users can override the
// category of any merchant in the UI.

export const CATEGORIES = [
  'Food & drink',
  'Groceries',
  'Online shopping',
  'Shopping',
  'Transport',
  'Health',
  'Bills & phone',
  'Entertainment',
  'Education',
  'Credit card bill',
  'E-wallet top-up',
  'Cash withdrawal',
  'Transfers to others',
  'Scheduled transfers',
  'Dues & deductions',
  'Fees & tax',
  'Online payment (unknown shop)',
  'Other',
  'Between my accounts',
  'Savings & investment',
  ...['Salary & work income', 'Business travel reimbursement', 'Refunds', 'Interest', 'Other income'],
];

/** Categories for money coming in. */
export const INCOME_CATEGORIES = [
  'Salary & work income',
  'Business travel reimbursement',
  'Refunds',
  'Interest',
  'Other income',
  'Between my accounts',
  'Savings & investment',
];

/** Categories for money going out. */
export const SPENDING_CATEGORIES = CATEGORIES.filter(
  (c) => !INCOME_CATEGORIES.includes(c) || c === 'Between my accounts' || c === 'Savings & investment',
);

// Rules for money coming in, checked in order against the description and note.
const INCOME_RULES = [
  ['Interest', /^(bunga|interest|jasa giro)\b/i],
  // perjalanan dinas, dinas luar ("DL Bogor 5 sd 7 Agst"), SPPD, travel claims
  ['Business travel reimbursement', /\b(perjadin|perjalanan dinas|dinas luar|dl|sppd|spd|uang harian|uang transport|reimburse(ment)?|reimbursement|klaim|rampung|travel claim)\b/i],
  ['Refunds', /\b(pengembalian|refund|cashback|cash back|retur|return|kelebihan|reversal|pembatalan|cancel)/i],
  ['Salary & work income', /\b(gaji|salary|payroll|tunjangan|tukin|honor|honorarium|lembur|overtime|uang makan|insentif|incentive|bonus|thr|kegiatan|fee proyek|komisi|commission|span)\b/i],
];

/** Categories left out of "spending" until the user says otherwise. */
export const DEFAULT_NOT_SPENDING = ['Between my accounts', 'Savings & investment'];

export const CHANNELS = {
  qris: 'QRIS (scan to pay)',
  transfer: 'Bank transfer',
  ewallet: 'E-wallet top-up',
  va: 'Virtual account (online shop)',
  card: 'Credit card bill',
  cash: 'Cash withdrawal',
  debit: 'Debit card',
  auto: 'Auto debit / payroll',
  fee: 'Fee',
  other: 'Other',
};

/** What each payment method means, shown in the Spending tab. */
export const CHANNEL_HINTS = {
  qris: "Scan-to-pay QR code. The bank records the shop’s name, so these are sorted by shop.",
  ewallet:
    "Money moved into an e-wallet or e-money card. What you bought with it is only in the wallet app’s history. " +
    "Top-ups to a phone number that isn’t yours count as transfers to others.",
  va:
    'Virtual account (VA) payments for online orders. Midtrans, Xendit and similar are payment companies used by ' +
    "many shops, so the shop isn’t named: match the VA number in the transaction with your order emails.",
};

const EWALLETS = [
  [/gopay/i, 'GoPay'],
  [/shopee ?pay/i, 'ShopeePay'],
  [/\bovo\b/i, 'OVO'],
  [/\bdana\b/i, 'DANA'],
  [/link ?aja/i, 'LinkAja'],
  [/kaspro/i, 'KasPro'],
  [/i\.?saku/i, 'i.saku'],
  [/astra ?pay/i, 'AstraPay'],
  [/sakuku/i, 'Sakuku'],
  [/\bdoku\b/i, 'DOKU'],
  [/\bflip\b/i, 'Flip'],
];
const EMONEY_CARDS = /(e-?money|flazz|brizzi|tap ?cash|jakcard)/i;
const SHOPS = [
  [/tokopedia/i, 'Tokopedia'],
  [/shopee(?! ?pay)/i, 'Shopee'],
  [/lazada/i, 'Lazada'],
  [/blibli/i, 'Blibli'],
  [/bukalapak/i, 'Bukalapak'],
  [/tiktok/i, 'TikTok Shop'],
  [/zalora/i, 'Zalora'],
  [/sociolla/i, 'Sociolla'],
  [/alfagift/i, 'Alfagift'],
  [/klik ?indomaret/i, 'Klik Indomaret'],
  [/traveloka/i, 'Traveloka'],
  [/tiket\.?com/i, 'tiket.com'],
  [/agoda/i, 'Agoda'],
  [/\bkai\b/i, 'KAI (train tickets)'],
  [/jd\.id/i, 'JD.ID'],
];
const GATEWAYS = /\b(midtrans|xendit|duitku|ipaymu|faspay|espay|nicepay|finpay|winpay|tripay|gapura|durianpay|oy indonesia)\b/i;
const PAYMENT_START = /^(Pembayaran|Bayar|Payment|Top ?-?up|Topup|Isi saldo|Isi ulang|VA|Virtual Account|BRIVA|Pembelian)\b/i;

/** The customer, VA or card number: the second line of the cell, or the last long number. */
const refNumber = (d, lines) => {
  const fromLine = lines && lines.length > 1 && lines[1].match(/^\d{6,}$/) ? lines[1] : null;
  return fromLine || (d.match(/(\d{8,})(?!.*\d{8,})/) || [])[1] || '';
};

const clean = (s) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/\b\d{6,}\b/g, '') // reference and account numbers
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s,\-/]+$/, '')
    .trim();

const titleCase = (s) =>
  s.toLowerCase().replace(/(^|[\s(./-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

const BANK_LINE =
  /^(PT\.?\s*)?(BANK\s+)?(BCA|BRI|BNI|BSI|BTN|BJB|BPD\b.*|MANDIRI|CIMB( NIAGA)?|NIAGA|OCBC( NISP)?|NISP|PERMATA|DANAMON|JAGO|SEABANK|JENIUS|BTPN|MEGA|PANIN|MAYBANK|HSBC|UOB|DBS|KB BUKOPIN|BUKOPIN|MUAMALAT|SINARMAS|NEO ?COMMERCE|ALLO|BLU)(\s*\(PERSERO\).*)?$/i;

const last4 = (s) => (s ? `…${s.slice(-4)}` : '');

/**
 * Multi-line transfer cells, e.g. Mandiri:
 *   "Transfer ke BANK MANDIRI\nNAME 1234567890\nnote"
 *   "Transfer BI Fast\nKe BRI\nNAME 1234567890"
 *   "Transfer ke Bank lain\nBSI 1400000/NAME 9003571002244"
 *   "Transfer otomatis\nDARI 1110001234567 KE 1110007654321"
 */
function parseTransferLines(lines) {
  const [type, ...rest] = lines;
  if (/^Transfer otomatis/i.test(type)) {
    const to = rest.join(' ').match(/\bKE\s+(\d{4,})/i);
    return { channel: 'auto', merchant: `Auto transfer to account ${last4(to?.[1])}`.trim() };
  }
  // Skip lines that only name the bank: "Ke BRI", "Dari BANK BNI", "OCBC NISP"
  const bankOnly = (l) => {
    const bare = l.replace(/^(ke|dari|to|from)\s+/i, '');
    return !/\d/.test(l) && (BANK_LINE.test(bare) || (bare !== l && !/\s/.test(bare)));
  };
  let body = rest;
  while (body.length > 1 && bankOnly(body[0])) body = body.slice(1);
  if (!body.length) return null;
  const name = clean(
    body[0]
      .replace(/^(ke|dari|to|from)\s+/i, '')
      .replace(/^\S+\s+[\d.,]+\//, '') // "BSI 1400000/NAME"
      .replace(/\s+\d{6,}.*$/, ''),
  );
  if (!name) return null;
  return { channel: 'transfer', merchant: name, note: body.slice(1).join(' ') };
}

/** Splits a description into the payment channel and the merchant or counterparty. */
export function parseDescription(description, lines = null) {
  const d = description.replace(/\s+/g, ' ').trim();
  let m;

  if (lines && lines.length >= 2 && /^(Transfer|Trsf|TRF)\b/i.test(lines[0])) {
    const parsed = parseTransferLines(lines);
    if (parsed) return parsed;
  }

  // QRIS: "Pembayaran QR ke SHOP NAME - QRIS 6248…", "QRIS PAYMENT SHOP", "QR 123 SHOP"
  if ((m = d.match(/^Pembayaran QR(?:IS)? (?:ke )?(.+?)(?:\s*-?\s*QRIS)?(?:\s+\d{6,})?$/i))) {
    return { channel: 'qris', merchant: clean(m[1]) };
  }
  if (/\bQRIS?\b/i.test(d)) {
    const rest = d.replace(/.*?\bQRIS?\b(\s*(payment|pembayaran|purchase|ke|to))?/i, '');
    return { channel: 'qris', merchant: clean(rest) || clean(d) };
  }

  if (/^Pembayaran kartu kredit|credit card payment|pembayaran cc\b|bayar kartu kredit/i.test(d)) {
    return { channel: 'card', merchant: 'Credit card' };
  }
  if (/^(Penarikan tunai|Tarik tunai|Cash withdrawal|ATM withdrawal)/i.test(d)) {
    return { channel: 'cash', merchant: 'Cash' };
  }
  if (/^(Biaya|Admin|Fee|Pajak|Tax|Bea materai)\b/i.test(d)) {
    return { channel: 'fee', merchant: clean(d) };
  }

  // E-wallets, e-money cards and virtual accounts: "Pembayaran GoPay Customer\n0812…",
  // "Top-up e-money\n6032…", "Pembayaran Tokopedia\n88708…", "Pembayaran Xendit 88908\n88908…"
  if (PAYMENT_START.test(d)) {
    const ref = refNumber(d, lines);
    if (EMONEY_CARDS.test(d) && !/kartu kredit/i.test(d)) {
      return { channel: 'ewallet', merchant: `E-money card ${last4(ref)}`.trim(), ref, wallet: 'card' };
    }
    const wallet = EWALLETS.find(([re]) => re.test(d));
    if (wallet) return { channel: 'ewallet', merchant: wallet[1], ref, wallet: wallet[1] };
    const shop = SHOPS.find(([re]) => re.test(d));
    if (shop) return { channel: 'va', merchant: shop[1], ref };
    if ((m = d.match(GATEWAYS))) {
      return { channel: 'va', merchant: `${titleCase(m[1])} (shop not shown)`, ref, gateway: true };
    }
    if (/\b(VA|virtual account|BRIVA)\b/i.test(d)) {
      return { channel: 'va', merchant: clean(d.replace(/\b(pembayaran|payment|bayar|VA|virtual account|BRIVA)\b/gi, '')) || 'Virtual account', ref };
    }
  }
  if (/^Transfer otomatis|autodebet|auto debet|standing instruction/i.test(d)) {
    return { channel: 'auto', merchant: clean(d.replace(/^Transfer otomatis\s*/i, 'Auto transfer ')) };
  }

  // Transfers: "Transfer BI Fast Ke BRI NAME 2170… note", "Transfer ke Bank lain BSI 1400000/NAME 9003…",
  // "Transfer dari BANK X NAME", "Transfer antar Mandiri NAME"
  if ((m = d.match(/^Transfer BI Fast (?:Ke|Dari) (\S+) (.+?)(?: \d{6,}.*)?$/i))) {
    return { channel: 'transfer', merchant: clean(m[2]), bank: m[1] };
  }
  if ((m = d.match(/^Transfer ke Bank lain (\S+) [\d.,]+\/(.+?)(?: \d{6,}.*)?$/i))) {
    return { channel: 'transfer', merchant: clean(m[2]), bank: m[1] };
  }
  if (/^(Transfer|Trsf|TRF|Pemindahbukuan|Overbooking|BI-?FAST|SKN|RTGS|Kliring)\b/i.test(d)) {
    const rest = d
      .replace(/^(\S+\s+){1,2}(ke|dari|to|from|cr|db)\s+/i, '')
      .replace(/^(\S+\s+){1,2}antar\s+\S+\s+/i, '') // "Transfer antar Mandiri NAME"
      .replace(/^(dari|ke|from|to)\s+/i, ''); // "TRSF E-BANKING CR DARI TEMAN"
    return { channel: 'transfer', merchant: clean(rest) || clean(d) };
  }
  if (/^(Debit|Pembelian|Purchase|EDC|POS)\b/i.test(d)) {
    return { channel: 'debit', merchant: clean(d.replace(/^(Debit|Pembelian|Purchase|EDC|POS)\s*(card|kartu)?\s*/i, '')) };
  }
  if ((m = d.match(/^Pembayaran (.+)$/i))) {
    return { channel: 'other', merchant: clean(m[1]) || clean(d) };
  }
  // Payroll deductions, e.g. "9511 00777NAME KoperasidllSeptember Kantor Pusat …"
  if (/^\d{3,5}\b/.test(d) && (m = d.match(/(koperasi|iuran|dasos|bapor|potongan)/i))) {
    return { channel: 'auto', merchant: `Payroll deduction: ${titleCase(m[1])}` };
  }
  return { channel: 'other', merchant: clean(d) || '(no description)' };
}

// Keyword rules, checked in order against "merchant + description".
const RULES = [
  ['Savings & investment', /\b(investasi|investment|reksa ?dana|bibit|ajaib|bareksa|tabungan berjangka|deposito|emas|pegadaian|saham|sbn|ori\d|sukuk)\b/i],
  ['Dues & deductions', /(koperasi|iuran|dasos|bapor|zakat|infaq|infak|sedekah|potongan gaji|arisan|masjid|mushola|musholla|baznas|donasi|kitabisa)/i],
  ['E-wallet top-up', /\b(e-?money|flazz|brizzi|tapcash|jakcard|kaspro|top ?up)\b/i],
  ['Health', /\b(rs|rsia|rsu|rsud|hospital|hermina|siloam|mayapada|mitra keluarga|klinik|clinic|dental|dokter|apotek|apotik|pharmacy|kimia farma|guardian|k-24|century|halodoc|optik|laboratorium|prodia|bpjs kesehatan)\b/i],
  ['Online shopping', /\b(shopee|tokopedia|lazada|blibli|tiktok ?shop|bukalapak|zalora|jd\.id|alibaba|amazon|sociolla)\b/i],
  ['Groceries', /\b(indomaret|idm|alfamart|alfamidi|alfagift|alfa|algo|midi|daily fresh|superindo|super indo|hypermart|transmart|carrefour|lotte mart|giant|hero|ranch market|farmers market|grand lucky|aeon|yogya|sayurbox|segari|astro|fmi|lawson|family ?mart|circle ?k|minimarket|supermarket|belanja|swalayan|pasar)\b/i],
  ['Transport', /\b(kai|kereta|krl|commuter|kcic|whoosh|mrt|lrt|transjakarta|tije|damri|bluebird|blue bird|gojek|goride|gocar|grab|maxim|indrive|spbu|pertamina|shell|bp|vivo|parkir|parking|tol|e-?toll|jasa marga|garuda|lion|citilink|batik|airasia|traveloka|tiket\.com|pelni|bengkel|ban|motor|oli|cuci mobil|planet ban)\b/i],
  ['Bills & phone', /\b(pln|listrik|token|pdam|air minum|telkom|indihome|first ?media|biznet|myrepublic|cbn|pulsa|paket data|recharge|cell|telkomsel|xl|axis|indosat|im3|smartfren|tri|by\.u|bpjs|pbb|samsat|internet|wifi|netflix|spotify|youtube|google|apple\.com|icloud)\b/i],
  ['Entertainment', /\b(cgv|xxi|cinepolis|cinema|bioskop|karaoke|inul|happy puppy|timezone|ticket|tiket|loket|steam|playstation|game|konser)\b/i],
  ['Education', /\b(sekolah|school|kursus|course|universitas|university|kampus|spp|ukt|gramedia|buku|book|udemy|coursera|ruangguru|zenius)\b/i],
  ['Food & drink', /\b(warung|warteg|warkop|resto|restoran|restaurant|rumah makan|rm\.?|kedai|cafe|caf[eé]|coffee|kopi|kopi kenangan|janji jiwa|fore|tomoro|tuku|point coffee|starbucks|chatime|mixue|bakso|sate|soto|nasi|ayam|bebek|ikan|bandeng|seafood|sushi|ramen|dimsum|kebab|pizza|burger|kfc|mcd|mcdonald|hokben|solaria|roti|bakery|cake|donut|juice|jus|martabak|mie|bakmi|padang|pecel|gado|geprek|taichan|seblak|dapur|kitchen|food|eat|makan|catering|kantin|canteen|esb|gofood|grabfood|shopeefood|kartika sari|toko oen|jaka madu|madu|keripik|oleh|snack|boba|tea|teh|dessert|es krim|ice cream|lumpia|batagor|siomay|bakpao|toge|donat|steak|steaku|a ?& ?w|aw|reddog|gorengan|pempek|rawon|gudeg)\b/i],
  ['Shopping', /\b(mall|store|shop|toko|mart|onitsuka|uniqlo|h&m|zara|eiger|adidas|nike|sport|ace hardware|informa|ikea|mr\.?\s?diy|miniso|watsons|perabot|elektronik|erafone|ibox|digimap|fashion|butik|boutique|optik)\b/i],
];

const CHANNEL_DEFAULT = {
  card: 'Credit card bill',
  cash: 'Cash withdrawal',
  fee: 'Fees & tax',
  ewallet: 'E-wallet top-up',
  va: 'Online shopping',
  transfer: 'Transfers to others',
  auto: 'Scheduled transfers',
};

const normName = (s) => String(s || '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();

/** True when text mentions the account holder (first two name words, tolerating truncation). */
export function mentionsOwner(text, ownerName) {
  const words = normName(ownerName).split(' ').filter((w) => w.length >= 2);
  if (!words.length) return false;
  const hay = ` ${normName(text)} `;
  const needed = words.slice(0, Math.min(2, words.length));
  return needed.every((w) => hay.includes(` ${w} `) || (w.length > 5 && hay.includes(` ${w.slice(0, -1)}`)));
}

/** Guesses a category from the description alone (no user overrides). */
export function guessCategory(description, parsed, amount, ownerName) {
  const { channel, merchant } = parsed;
  const text = `${merchant} ${description}`;
  if (amount > 0) {
    if (/investasi|investment/i.test(text)) return 'Savings & investment';
    for (const [category, re] of INCOME_RULES) if (re.test(description)) return category;
    if (ownerName && mentionsOwner(text, ownerName)) return 'Between my accounts';
    return 'Other income';
  }
  if (/^Bunga|interest/i.test(description)) return 'Interest';
  if (channel === 'transfer' && ownerName && mentionsOwner(text, ownerName)) return 'Between my accounts';
  if (channel === 'card' || channel === 'cash' || channel === 'fee') return CHANNEL_DEFAULT[channel];
  if (channel === 'ewallet') return 'E-wallet top-up';
  if (parsed.gateway) return 'Online payment (unknown shop)';
  for (const [category, re] of RULES) if (re.test(text)) return category;
  if (channel === 'auto' && ownerName && mentionsOwner(text, ownerName)) return 'Dues & deductions';
  return CHANNEL_DEFAULT[channel] || 'Other';
}

export const merchantKey = (merchant) => merchant.toUpperCase().replace(/\s+/g, ' ').trim();

/**
 * Adds channel, merchant and category to each transaction.
 * overrides: { [merchantKey]: category } chosen by the user.
 */
// Office treasurer accounts (Bendahara Pengeluaran Pembantu, office cash accounts) mostly pay
// business travel claims; a salary or honorarium note still wins.
const TREASURER = /\b(BPP|bendahara|bend\.? pengeluaran|RKK)\b/i;

export function categorize(transactions, { ownerName = '', overrides = {}, subcategories = {} } = {}) {
  const result = categorizeEach(transactions, { ownerName, overrides });
  // A payer who sends travel claims sends them without a note too: give their unexplained
  // payments the same type.
  const travelPayers = new Set(
    result.filter((t) => t.amount > 0 && t.guessed === 'Business travel reimbursement').map((t) => t.merchantKey),
  );
  return result
    .map((t) => {
      if (t.amount <= 0 || t.guessed !== 'Other income') return t;
      if (!travelPayers.has(t.merchantKey) && !TREASURER.test(t.merchant)) return t;
      const guessed = 'Business travel reimbursement';
      return { ...t, guessed, category: overrides[`in:${t.merchantKey}`] || guessed };
    })
    .map((t) => {
      // One payment can be moved on its own; shopCategory is what the rest of that shop's payments get.
      const key = txKey(t);
      const own = overrides[key];
      const tags = normalizeTags(subcategories[key]);
      return { ...t, txKey: key, shopCategory: t.category, category: own || t.category, tags, category2: tags.join(', ') };
    });
}

/** Key for a single payment's own category: stable across reloads of the same statement. */
export function txKey(t) {
  const d = t.date;
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `tx:${day}|${t.amount}|${t.description}`;
}

/**
 * Returns new overrides after the user picks a category from the money flow.
 * scope 'shop' sets it for every payment to/from that name (and drops single-payment choices for them);
 * scope 'payment' sets it for one payment only.
 */
export function recategorize(overrides, { scope, items, category }) {
  const next = { ...overrides };
  if (scope === 'shop') {
    const t = items[0];
    const key = t.amount < 0 ? t.merchantKey : `in:${t.merchantKey}`;
    if (items.every((i) => i.guessed === category)) delete next[key];
    else next[key] = category;
    for (const i of items) delete next[i.txKey];
  } else {
    for (const t of items) {
      if (category === t.shopCategory) delete next[t.txKey];
      else next[t.txKey] = category;
    }
  }
  return next;
}

/**
 * Turns a stored value (a string, or an array of strings) into a clean list of tags:
 * trimmed, single-spaced, without empties or case-insensitive duplicates (the first spelling wins).
 */
export function normalizeTags(value) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const tag = String(raw ?? '').replace(/\s+/g, ' ').trim();
    const key = tag.toLowerCase();
    if (tag && !seen.has(key)) {
      seen.add(key);
      out.push(tag);
    }
  }
  return out;
}

/**
 * Adds the user's tags (Category 2) to each payment: t.tags is the list, t.category2 is the same
 * list joined with ", " for search and CSV export.
 */
export function applySubcategories(transactions, subcategories = {}) {
  return transactions.map((t) => {
    const tags = normalizeTags(subcategories[t.txKey]);
    const category2 = tags.join(', ');
    return t.category2 === category2 ? t : { ...t, tags, category2 };
  });
}

/**
 * Sets, adds to, or clears the tags on one or more payments.
 *   { items, category2 }  replaces the tags (a string or an array; empty clears them)
 *   { items, add }        adds tags to what each payment already has
 *   { items, remove }     takes tags away
 */
export function setSubcategory(subcategories, { items, category2, add, remove }) {
  const next = { ...subcategories };
  for (const t of items) {
    let tags = normalizeTags(category2 !== undefined ? category2 : next[t.txKey]);
    if (add) tags = normalizeTags([...tags, ...normalizeTags(add)]);
    if (remove) {
      const gone = new Set(normalizeTags(remove).map((r) => r.toLowerCase()));
      tags = tags.filter((x) => !gone.has(x.toLowerCase()));
    }
    if (!tags.length) delete next[t.txKey];
    else next[t.txKey] = tags;
  }
  return next;
}

/** Unique tags sorted by how many payments use them, then alphabetically. */
export function listSubcategories(subcategories = {}) {
  const counts = new Map();
  const spelling = new Map();
  for (const raw of Object.values(subcategories)) {
    for (const tag of normalizeTags(raw)) {
      const key = tag.toLowerCase();
      if (!spelling.has(key)) spelling.set(key, tag);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || spelling.get(a[0]).localeCompare(spelling.get(b[0])))
    .map(([key]) => spelling.get(key));
}

function categorizeEach(transactions, { ownerName, overrides }) {
  const parsedAll = transactions.map((t) => parseDescription(t.description, t.lines));
  const myPhone = detectOwnPhone(parsedAll);
  return transactions.map((t, i) => {
    let parsed = parsedAll[i];
    let guessed;
    const phone = parsed.wallet && parsed.wallet !== 'card' ? phoneOf(parsed.ref) : '';
    if (myPhone && phone && phone !== myPhone) {
      // Topping up someone else's wallet is sending them money.
      parsed = { ...parsed, merchant: `${parsed.wallet} to another number ${last4(phone)}` };
      guessed = t.amount < 0 ? 'Transfers to others' : 'Other income';
    }
    if (t.amount > 0 && /^Payroll deduction/.test(parsed.merchant)) {
      // Money back from a payroll cooperative (e.g. SHU dividends)
      parsed = { ...parsed, merchant: parsed.merchant.replace('Payroll deduction:', 'From') };
    }
    const key = merchantKey(parsed.merchant);
    guessed ??= guessCategory(t.description, parsed, t.amount, ownerName);
    if (guessed === 'Other income' && isRefundOf(t, transactions)) guessed = 'Refunds';
    // Overrides for money in are stored under "in:" so a person you both pay and get paid by can differ.
    const override = t.amount < 0 ? overrides[key] : overrides[`in:${key}`];
    const category = override || guessed;
    return { ...t, channel: parsed.channel, merchant: parsed.merchant, merchantKey: key, category, guessed };
  });
}

/**
 * True when money coming in exactly matches an earlier payment out (within 90 days)
 * and isn't a round amount, which is what a refund looks like.
 */
function isRefundOf(t, all) {
  const cents = Math.round(t.amount * 100);
  if (cents % 100000 === 0) return false; // round thousands: too likely a coincidence
  const limit = 90 * 24 * 3600 * 1000;
  return all.some(
    (o) => o.amount < 0 && Math.round(-o.amount * 100) === cents && t.date - o.date >= 0 && t.date - o.date <= limit,
  );
}

/** Money in (optionally excluding categories) grouped by a field. */
export function groupIncome(transactions, field, exclude = []) {
  const groups = new Map();
  for (const t of transactions) {
    if (t.amount <= 0 || exclude.includes(t.category)) continue;
    const key = t[field];
    const g = groups.get(key) || { key, total: 0, count: 0, items: [] };
    g.total += t.amount;
    g.count++;
    g.items.push(t);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
}

/** Last 10 digits of a phone-based wallet number ("0812…", "893" + phone, …). */
const phoneOf = (ref) => (ref && ref.length >= 10 ? ref.slice(-10) : '');

/** The phone number used for most e-wallet top-ups, taken to be the account holder's. */
export function detectOwnPhone(parsedList) {
  const counts = new Map();
  for (const p of parsedList) {
    const phone = p.wallet && p.wallet !== 'card' ? phoneOf(p.ref) : '';
    if (phone) counts.set(phone, (counts.get(phone) || 0) + 1);
  }
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return best && best[1] >= 2 ? best[0] : '';
}

/** Spending (money out in categories that count) grouped by a field. */
export function groupSpending(transactions, field, notSpending) {
  const groups = new Map();
  for (const t of transactions) {
    if (t.amount >= 0 || notSpending.includes(t.category)) continue;
    const key = t[field];
    const g = groups.get(key) || { key, total: 0, count: 0, items: [] };
    g.total -= t.amount;
    g.count++;
    g.items.push(t);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
}

/**
 * Summarizes user-entered Category 2 labels for either spending ('out') or earning ('in').
 * Excluded categories (such as internal transfers) are omitted from Unlabeled, while any
 * transaction the user explicitly tagged with Category 2 is always included.
 */
export function groupBySubcategory(transactions, { direction = 'out', exclude = [] } = {}) {
  const groups = new Map();
  const unlabeled = { key: '', total: 0, count: 0, items: [] };
  let labeledTotal = 0;
  let labeledCount = 0;

  for (const t of transactions) {
    if (direction === 'in' ? t.amount <= 0 : t.amount >= 0) continue;
    const tags = t.tags || normalizeTags(t.category2);
    if (!tags.length && exclude.includes(t.category)) continue;
    const val = Math.abs(t.amount);
    if (!tags.length) {
      unlabeled.total += val;
      unlabeled.count++;
      unlabeled.items.push(t);
      continue;
    }
    // A payment with several tags counts under each tag, but only once in the totals.
    labeledTotal += val;
    labeledCount++;
    for (const tag of tags) {
      const key = tag.toLowerCase();
      let g = groups.get(key);
      if (!g) {
        g = { key: tag, total: 0, count: 0, items: [], byMerchant: new Map() };
        groups.set(key, g);
      }
      g.total += val;
      g.count++;
      g.items.push(t);
      g.byMerchant.set(t.merchant, (g.byMerchant.get(t.merchant) || 0) + val);
    }
  }

  const labeled = [...groups.values()]
    .map(({ byMerchant, ...g }) => ({
      ...g,
      merchants: [...byMerchant.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m),
    }))
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));

  return {
    labeled,
    unlabeled,
    labeledTotal,
    labeledCount,
    grandTotal: labeledTotal + unlabeled.total,
    totalCount: labeledCount + unlabeled.count,
    // true when some payment has more than one tag, so the rows add up to more than the total
    overlap: labeled.reduce((n, g) => n + g.count, 0) > labeledCount,
  };
}

/**
 * Puts spending and earning side by side for each Category 2 label.
 * out / inn: results of groupBySubcategory for 'out' and 'in'.
 * Rows are ordered by how much money moved under the label (spent + earned).
 */
export function combineSubcategories(out, inn) {
  const rows = new Map();
  const row = (key) => {
    if (!rows.has(key)) rows.set(key, { key, spent: 0, spentCount: 0, earned: 0, earnedCount: 0, merchants: [] });
    return rows.get(key);
  };
  for (const g of out.labeled) {
    Object.assign(row(g.key), { spent: g.total, spentCount: g.count });
    row(g.key).merchants.push(...g.merchants);
  }
  for (const g of inn.labeled) {
    Object.assign(row(g.key), { earned: g.total, earnedCount: g.count });
    for (const m of g.merchants) if (!row(g.key).merchants.includes(m)) row(g.key).merchants.push(m);
  }
  const list = [...rows.values()]
    .map((r) => ({ ...r, net: r.earned - r.spent }))
    .sort((a, b) => b.spent + b.earned - (a.spent + a.earned) || a.key.localeCompare(b.key));
  const sum = (f) => list.reduce((t, r) => t + f(r), 0);
  const unlabeled = {
    spent: out.unlabeled.total,
    spentCount: out.unlabeled.count,
    earned: inn.unlabeled.total,
    earnedCount: inn.unlabeled.count,
  };
  const labeledSpent = out.labeledTotal;
  const labeledEarned = inn.labeledTotal;
  return {
    rows: list,
    unlabeled,
    labeledSpent,
    labeledEarned,
    labeledNet: labeledEarned - labeledSpent,
    totalSpent: labeledSpent + unlabeled.spent,
    totalEarned: labeledEarned + unlabeled.earned,
    overlap: !!(out.overlap || inn.overlap),
  };
}

/**
 * Keeps only the Category 2 labels whose name or shops match the query (every word must match).
 * Unlabeled payments never match a label search, so they are dropped while a query is active.
 * Takes and returns a groupBySubcategory result, totals included.
 */
export function filterSubcategories(summary, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return summary;
  const labeled = summary.labeled.filter((g) => {
    const hay = `${g.key} ${g.merchants.join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const unique = new Map();
  for (const g of labeled) for (const t of g.items) unique.set(t.txKey ?? t.id, t);
  const labeledTotal = [...unique.values()].reduce((s, t) => s + Math.abs(t.amount), 0);
  const labeledCount = unique.size;
  return {
    labeled,
    unlabeled: { key: '', total: 0, count: 0, items: [] },
    labeledTotal,
    labeledCount,
    grandTotal: labeledTotal,
    totalCount: labeledCount,
    overlap: labeled.reduce((n, g) => n + g.count, 0) > labeledCount,
  };
}
