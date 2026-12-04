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
    if (ownerName && mentionsOwner(text, ownerName)) return 'Between my accounts';
    if (/investasi|investment/i.test(text)) return 'Savings & investment';
    return 'Income';
  }
  if (/^Bunga|interest/i.test(description)) return 'Income';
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
export function categorize(transactions, { ownerName = '', overrides = {} } = {}) {
  const parsedAll = transactions.map((t) => parseDescription(t.description, t.lines));
  const myPhone = detectOwnPhone(parsedAll);
  return transactions.map((t, i) => {
    let parsed = parsedAll[i];
    let guessed;
    const phone = parsed.wallet && parsed.wallet !== 'card' ? phoneOf(parsed.ref) : '';
    if (myPhone && phone && phone !== myPhone) {
      // Topping up someone else's wallet is sending them money.
      parsed = { ...parsed, merchant: `${parsed.wallet} to another number ${last4(phone)}` };
      guessed = t.amount < 0 ? 'Transfers to others' : 'Income';
    }
    const key = merchantKey(parsed.merchant);
    guessed ??= guessCategory(t.description, parsed, t.amount, ownerName);
    const category = t.amount < 0 && overrides[key] ? overrides[key] : guessed;
    return { ...t, channel: parsed.channel, merchant: parsed.merchant, merchantKey: key, category, guessed };
  });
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
