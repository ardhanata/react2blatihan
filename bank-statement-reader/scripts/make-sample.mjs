// Generates public/sample-statement.xlsx with fictional data.
import * as XLSX from 'xlsx';
import { writeFileSync } from 'node:fs';

const rows = [
  ['REKENING KORAN (CONTOH)'],
  ['Nama', 'CONTOH NASABAH'],
  ['No. Rekening', '000-000-0000'],
  ['Periode', '01/01/2025 - 31/03/2025'],
  [],
  ['Tanggal', 'Keterangan', 'Debet', 'Kredit', 'Saldo'],
  ['', 'SALDO AWAL', '', '', '4.250.000,00'],
];
let balance = 4250000;
const fmt = (n) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const add = (d, desc, amount) => {
  balance += amount;
  rows.push([d, desc, amount < 0 ? fmt(-amount) : '', amount > 0 ? fmt(amount) : '', fmt(balance)]);
};
for (const [m, mm] of [[1, '01'], [2, '02'], [3, '03']]) {
  add(`01/${mm}/2025`, 'TRSF E-BANKING CR GAJI BULANAN', 9500000);
  add(`02/${mm}/2025`, 'TRSF E-BANKING DB SEWA KOS', -1800000);
  add(`05/${mm}/2025`, 'TAGIHAN LISTRIK PLN', -350000 - m * 12500);
  add(`07/${mm}/2025`, 'QRIS KOPI SUSU', -28000);
  add(`10/${mm}/2025`, 'TARIK TUNAI ATM', -500000);
  add(`14/${mm}/2025`, 'PULSA & PAKET DATA', -100000);
  add(`18/${mm}/2025`, 'BELANJA SUPERMARKET', -642300 - m * 31000);
  add(`21/${mm}/2025`, 'TRSF E-BANKING CR DARI TEMAN', 150000 * m);
  add(`25/${mm}/2025`, 'QRIS MAKAN SIANG', -45500);
  add(`28/${mm}/2025`, 'BIAYA ADMINISTRASI', -15000);
  add(`28/${mm}/2025`, 'BUNGA', 1250 + m * 75);
}
rows.push([]);
rows.push(['', 'Mutasi Debet', '', '', '']);

const ws = XLSX.utils.aoa_to_sheet(rows);
ws['!cols'] = [{ wch: 12 }, { wch: 36 }, { wch: 16 }, { wch: 16 }, { wch: 18 }];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, 'Mutasi');
writeFileSync(new URL('../public/sample-statement.xlsx', import.meta.url), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
console.log('wrote public/sample-statement.xlsx');
