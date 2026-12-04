import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  decryptOoxml,
  detectEncryption,
  WrongPasswordError,
  UnsupportedEncryptionError,
} from './decrypt.js';
import { readWorkbook, sheetToRows, autoDetect, buildTransactions } from './parser.js';

// Both fixtures are public/sample-statement.xlsx encrypted with the password
// "rahasia123": agile.xlsx by msoffcrypto-tool (AES-256/SHA-512, Excel 2010+),
// standard.xlsx in the Excel 2007 format (AES-128/SHA-1), checked with msoffcrypto-tool.
const load = (p) => new Uint8Array(readFileSync(new URL(p, import.meta.url)));
const original = load('../public/sample-statement.xlsx');

describe.each(['agile', 'standard'])('%s encryption', (kind) => {
  const encrypted = load(`./fixtures/${kind}.xlsx`);

  it('is detected', () => {
    expect(detectEncryption(encrypted)).toBe('ooxml');
  });

  it('decrypts to the original file', async () => {
    const plain = await decryptOoxml(encrypted, 'rahasia123');
    expect(plain).toEqual(original);
    const rows = sheetToRows(readWorkbook(plain).Sheets.Mutasi);
    expect(buildTransactions(rows, { ...autoDetect(rows), fallbackYear: 2025 })).toHaveLength(33);
  });

  it('rejects a wrong password', async () => {
    await expect(decryptOoxml(encrypted, 'Rahasia123')).rejects.toBeInstanceOf(WrongPasswordError);
  });
});

describe('unencrypted files', () => {
  it('are not flagged', () => {
    expect(detectEncryption(original)).toBeNull();
    expect(detectEncryption(new TextEncoder().encode('Tanggal,Keterangan\n'))).toBeNull();
  });

  it('cannot be decrypted', async () => {
    await expect(decryptOoxml(original, 'x')).rejects.toBeInstanceOf(UnsupportedEncryptionError);
  });
});
