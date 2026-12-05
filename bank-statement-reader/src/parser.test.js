import { describe, it, expect } from 'vitest';
import {
  parseMoney,
  parseDate,
  detectHeaderRow,
  detectColumns,
  autoDetect,
  buildTransactions,
  summarize,
  toCsv,
} from './parser.js';

describe('parseMoney', () => {
  it.each([
    [1500, 1500],
    ['1.234.567,89', 1234567.89],
    ['1,234,567.89', 1234567.89],
    ['1.000', 1000],
    ['1,000', 1000],
    ['12,50', 12.5],
    ['12.50', 12.5],
    ['(1,000.00)', -1000],
    ['-250', -250],
    ['250-', -250],
    ['Rp 10.000', 10000],
    ['Rp. 10.000,00', 10000],
  ])('%s -> %s', (input, expected) => {
    expect(parseMoney(input).value).toBeCloseTo(expected);
  });

  it('reads DB/CR suffixes', () => {
    expect(parseMoney('1,500.00 DB')).toEqual({ value: 1500, flag: 'DB' });
    expect(parseMoney('2.000.000,00 CR')).toEqual({ value: 2000000, flag: 'CR' });
  });

  it('honours an explicit decimal separator', () => {
    expect(parseMoney('1.500', ',').value).toBe(1500);
    expect(parseMoney('1.500', '.').value).toBe(1.5);
  });

  it('rejects non-numbers', () => {
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('-')).toBeNull();
    expect(parseMoney('TRANSFER')).toBeNull();
  });
});

describe('parseDate', () => {
  const iso = (d) => d && d.toISOString().slice(0, 10);
  const ymd = (d) => d && `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

  it.each([
    ['31/12/2024', 'dmy', '2024-12-31'],
    ['12/31/2024', 'mdy', '2024-12-31'],
    ['2024-12-31', 'dmy', '2024-12-31'],
    ['31-12-24', 'dmy', '2024-12-31'],
    ['31 Des 2024', 'dmy', '2024-12-31'],
    ['5 Agustus 2024', 'dmy', '2024-8-5'],
    ['31-Dec-2024', 'dmy', '2024-12-31'],
    ['Dec 31, 2024', 'dmy', '2024-12-31'],
    ['03/05', 'dmy', '2023-5-3'],
  ])('%s (%s)', (input, order, expected) => {
    const d = parseDate(input, order, 2023);
    const [y, m, day] = expected.split('-').map(Number);
    expect(ymd(d)).toBe(`${y}-${m}-${day}`);
  });

  it('handles Date objects and Excel serials', () => {
    expect(ymd(parseDate(new Date(2024, 0, 15, 13, 0)))).toBe('2024-1-15');
    expect(ymd(parseDate(45306))).toBe('2024-1-15');
  });

  it('rejects invalid dates', () => {
    expect(parseDate('31/02/2024')).toBeNull();
    expect(parseDate('PEND')).toBeNull();
    expect(parseDate(5)).toBeNull();
    expect(iso(parseDate(''))).toBeNull();
  });
});

describe('detection and building', () => {
  // Indonesian-style export: title rows, then header, split debit/credit.
  const split = [
    ['Rekening Koran'],
    ['No. Rekening', '1234567890'],
    ['Periode', '01/03/2024 - 31/03/2024'],
    [],
    ['Tanggal', 'Keterangan', 'Debet', 'Kredit', 'Saldo'],
    ['', 'SALDO AWAL', '', '', '5.000.000,00'],
    ['01/03/2024', 'GAJI MARET', '', '10.000.000,00', '15.000.000,00'],
    ['02/03/2024', 'TRANSFER KE BUDI', '2.500.000,00', '', '12.500.000,00'],
    ['', 'BIAYA ADM', '15.000,00', '', '12.485.000,00'],
    ['15/03/2024', 'QRIS WARUNG', '45.500,00', '', '12.439.500,00'],
    ['', 'Mutasi Debet', '2.560.500,00'],
  ];

  it('finds the header row and columns', () => {
    expect(detectHeaderRow(split)).toBe(4);
    expect(detectColumns(split[4])).toEqual({
      date: 0, description: 1, debit: 2, credit: 3, amount: -1, type: -1, balance: 4,
    });
  });

  it('builds transactions from debit/credit columns', () => {
    const det = autoDetect(split);
    expect(det.decimal).toBe(',');
    const tx = buildTransactions(split, { ...det, fallbackYear: 2024 });
    expect(tx.map((t) => [t.description, t.amount])).toEqual([
      ['GAJI MARET', 10000000],
      ['TRANSFER KE BUDI', -2500000],
      ['BIAYA ADM', -15000],
      ['QRIS WARUNG', -45500],
    ]);
    expect(tx[2].date.getDate()).toBe(2); // inherited from the row above
    const s = summarize(tx);
    expect(s.moneyIn).toBe(10000000);
    expect(s.moneyOut).toBe(2560500);
    expect(s.closingBalance).toBe(12439500);
    expect(s.months).toHaveLength(1);
  });

  it('builds transactions from an amount + DB/CR column', () => {
    const rows = [
      ['Date', 'Description', 'Amount', 'DB/CR', 'Balance'],
      ['01/04/2024', 'Salary', '3,000.00', 'CR', '3,000.00'],
      ['13/04/2024', 'Rent', '1,200.00', 'DB', '1,800.00'],
      ['02/05/2024', 'Coffee', '4.50 DB', '', '1,795.50'],
    ];
    const det = autoDetect(rows);
    expect(det.mapping.amount).toBe(2);
    expect(det.mapping.type).toBe(3);
    expect(det.dateOrder).toBe('dmy');
    const tx = buildTransactions(rows, { ...det, fallbackYear: 2024 });
    expect(tx.map((t) => t.amount)).toEqual([3000, -1200, -4.5]);
    expect(summarize(tx).months.map((m) => m.key)).toEqual(['2024-04', '2024-05']);
  });

  it('builds transactions from a signed amount column', () => {
    const rows = [
      ['Posting Date', 'Details', 'Amount'],
      [new Date(2024, 5, 1), 'Refund', 20],
      [new Date(2024, 5, 2), 'Groceries, weekly', -75.25],
    ];
    const tx = buildTransactions(rows, { ...autoDetect(rows), fallbackYear: 2024 });
    expect(tx.map((t) => t.amount)).toEqual([20, -75.25]);
    expect(toCsv(tx).split('\n')[2]).toBe('2024-06-02,"Groceries, weekly",,75.25,-75.25,,,,');
  });
});
