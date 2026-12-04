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
  'Income',
];

/** Categories left out of "spending" until the user says otherwise. */
export const DEFAULT_NOT_SPENDING = ['Between my accounts', 'Savings & investment'];

export const CHANNELS = {
  qris: 'QRIS (scan to pay)',
  transfer: 'Bank transfer',
  ewallet: 'E-wallet',
  gateway: 'Online payment',
  card: 'Credit card bill',
  cash: 'Cash withdrawal',
  debit: 'Debit card',
  auto: 'Auto debit / payroll',
  fee: 'Fee',
  other: 'Other',
};

const EWALLETS = /\b(gopay|ovo|shopeepay|linkaja|dana|flip|kaspro|i\.saku|isaku|astrapay|doku)\b/i;
const GATEWAYS = /\b(midtrans|xendit|duitku|ipaymu|faspay|espay|nicepay|finpay|winpay|tripay|gapura|klik indomaret)\b/i;

const clean = (s) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/\b\d{6,}\b/g, '') // reference and account numbers
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s,\-/]+$/, '')
    .trim();

const titleCase = (s) =>
  s.toLowerCase().replace(/(^|[\s(./-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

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
  const body = rest.filter((l) => !/^(ke|dari|to|from)\s+\S+$/i.test(l)); // "Ke BRI" bank-only line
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
  if ((m = d.match(EWALLETS)) && /^(Pembayaran|Top ?up|Isi saldo|Payment)/i.test(d)) {
    return { channel: 'ewallet', merchant: titleCase(m[1]) };
  }
  if ((m = d.match(GATEWAYS))) {
    const merchant = /klik indomaret/i.test(m[1]) ? 'Indomaret (online)' : titleCase(m[1]);
    return { channel: 'gateway', merchant };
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
      .replace(/^(\S+\s+){1,2}antar\s+\S+\s+/i, ''); // "Transfer antar Mandiri NAME"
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
  ['Groceries', /\b(indomaret|idm|alfamart|alfamidi|alfagift|alfa|algo|midi|daily fresh|superindo|super indo|hypermart|transmart|carrefour|lotte mart|giant|hero|ranch market|farmers market|grand lucky|aeon|yogya|sayurbox|segari|astro|fmi|lawson|family ?mart|circle ?k|minimarket|swalayan|pasar)\b/i],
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
  gateway: 'Online payment (unknown shop)',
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
    if (ownerName && mentionsOwner(text, ownerName)) return 'Between my accounts';
    if (/investasi|investment/i.test(text)) return 'Savings & investment';
    return 'Income';
  }
  if (/^Bunga|interest/i.test(description)) return 'Income';
  if (channel === 'transfer' && ownerName && mentionsOwner(text, ownerName)) return 'Between my accounts';
  if (channel === 'card' || channel === 'cash' || channel === 'fee') return CHANNEL_DEFAULT[channel];
  for (const [category, re] of RULES) if (re.test(text)) return category;
  if (channel === 'auto' && ownerName && mentionsOwner(text, ownerName)) return 'Dues & deductions';
  return CHANNEL_DEFAULT[channel] || 'Other';
}

export const merchantKey = (merchant) => merchant.toUpperCase().replace(/\s+/g, ' ').trim();

/**
 * Adds channel, merchant and category to each transaction.
 * overrides: { [merchantKey]: category } chosen by the user.
 */
export function categorize(transactions, { ownerName = '', overrides = {} } = {}) {
  return transactions.map((t) => {
    const parsed = parseDescription(t.description, t.lines);
    const key = merchantKey(parsed.merchant);
    const guessed = guessCategory(t.description, parsed, t.amount, ownerName);
    const category = t.amount < 0 && overrides[key] ? overrides[key] : guessed;
    return { ...t, channel: parsed.channel, merchant: parsed.merchant, merchantKey: key, category, guessed };
  });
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
