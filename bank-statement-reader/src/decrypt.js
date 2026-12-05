// Decrypts password-protected Office files (ECMA-376 "Agile" and "Standard"
// encryption, used by Excel 2007 and later) in pure JS so it works over plain HTTP
// on a LAN as well as HTTPS / localhost (where WebCrypto's crypto.subtle is available).
// Spec: [MS-OFFCRYPTO] sections 2.3.4.5 (Standard) and 2.3.4.10–2.3.4.15 (Agile).
import * as CFB from 'cfb';
import { cbc, ecb } from '@noble/ciphers/aes.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';

export class WrongPasswordError extends Error {
  constructor() {
    super('Wrong password');
    this.name = 'WrongPasswordError';
  }
}

export class UnsupportedEncryptionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsupportedEncryptionError';
  }
}

/** Excel's built-in password for files that are "encrypted" without a user password. */
export const DEFAULT_PASSWORD = 'VelvetSweatshop';

function readContainer(bytes) {
  // OLE compound files start with D0 CF 11 E0.
  if (!(bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)) return null;
  return CFB.read(bytes, { type: 'array' });
}

const streamBytes = (cfb, name) => {
  const entry = CFB.find(cfb, name);
  return entry ? Uint8Array.from(entry.content) : null;
};

/**
 * Returns 'ooxml' for an encrypted .xlsx, 'legacy' for an encrypted
 * Excel 97–2003 .xls, or null if the file isn't encrypted.
 */
export function detectEncryption(bytes) {
  const cfb = readContainer(bytes);
  if (!cfb) return null;
  if (CFB.find(cfb, 'EncryptionInfo') && CFB.find(cfb, 'EncryptedPackage')) return 'ooxml';
  const wb = streamBytes(cfb, 'Workbook') || streamBytes(cfb, 'Book');
  // BIFF8: the FILEPASS record (0x002F) follows the BOF record when a .xls is encrypted.
  if (wb && wb.length > 8) {
    const bofLen = wb[2] | (wb[3] << 8);
    const next = 4 + bofLen;
    if ((wb[next] | (wb[next + 1] << 8)) === 0x002f) return 'legacy';
  }
  return null;
}

// ---------------------------------------------------------------- helpers

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const u32 = (n) => new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
const utf16le = (s) => {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    out[i * 2] = s.charCodeAt(i) & 0xff;
    out[i * 2 + 1] = s.charCodeAt(i) >> 8;
  }
  return out;
};
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const fit = (bytes, len, padByte) => {
  if (bytes.length >= len) return bytes.slice(0, len);
  const out = new Uint8Array(len).fill(padByte);
  out.set(bytes);
  return out;
};

const HASHES = { SHA1: 'SHA-1', 'SHA-1': 'SHA-1', SHA256: 'SHA-256', SHA384: 'SHA-384', SHA512: 'SHA-512' };
const SYNC_HASH = { 'SHA-1': sha1, 'SHA-256': sha256, 'SHA-384': sha384, 'SHA-512': sha512 };
const digest = (alg, data) => SYNC_HASH[alg](data);

/**
 * H0 = H(salt + password), then spinCount rounds of H(iterator + H).
 */
function spinHash(alg, salt, password, spinCount) {
  const hash = SYNC_HASH[alg];
  let h = hash(concat(salt, utf16le(password)));
  const buf = new Uint8Array(4 + h.length);
  for (let i = 0; i < spinCount; i++) {
    buf.set(u32(i), 0);
    buf.set(h, 4);
    h = hash(buf);
  }
  return h;
}

const aesCbcDecryptRaw = (key, iv, data) => cbc(key, iv, { disablePadding: true }).decrypt(data);
const aesEcbDecrypt = (key, data) => ecb(key, { disablePadding: true }).decrypt(data);

// ---------------------------------------------------------------- Agile

const BLOCK_VERIFIER_INPUT = new Uint8Array([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79]);
const BLOCK_VERIFIER_HASH = new Uint8Array([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e]);
const BLOCK_KEY = new Uint8Array([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]);

function parseAgileInfo(xmlText) {
  const attrs = (tag) => {
    const m = xmlText.match(new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*)>`));
    if (!m) throw new UnsupportedEncryptionError(`Encryption info has no ${tag}`);
    return Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
  };
  const keyData = attrs('keyData');
  const encryptedKey = attrs('encryptedKey');
  for (const d of [keyData, encryptedKey]) {
    if (d.cipherAlgorithm !== 'AES' || d.cipherChaining !== 'ChainingModeCBC' || !HASHES[d.hashAlgorithm]) {
      throw new UnsupportedEncryptionError(`Unsupported cipher ${d.cipherAlgorithm}/${d.cipherChaining}/${d.hashAlgorithm}`);
    }
  }
  return { keyData, encryptedKey };
}

async function decryptAgile(info, pkg, password) {
  const { keyData, encryptedKey: ek } = parseAgileInfo(new TextDecoder().decode(info.subarray(8)));
  const alg = HASHES[ek.hashAlgorithm];
  const keyLen = +ek.keyBits / 8;
  const salt = b64(ek.saltValue);
  const h = spinHash(alg, salt, password, +ek.spinCount);
  const keyFor = (block) => fit(digest(alg, concat(h, block)), keyLen, 0x36);

  const verifierInput = aesCbcDecryptRaw(keyFor(BLOCK_VERIFIER_INPUT), salt, b64(ek.encryptedVerifierHashInput));
  const verifierHash = aesCbcDecryptRaw(keyFor(BLOCK_VERIFIER_HASH), salt, b64(ek.encryptedVerifierHashValue));
  const expected = digest(alg, verifierInput.slice(0, +ek.saltSize));
  if (!equal(expected, verifierHash.slice(0, expected.length))) throw new WrongPasswordError();

  const secret = aesCbcDecryptRaw(keyFor(BLOCK_KEY), salt, b64(ek.encryptedKeyValue));
  const dataKey = secret.slice(0, +keyData.keyBits / 8);
  const dataAlg = HASHES[keyData.hashAlgorithm];
  const dataSalt = b64(keyData.saltValue);
  const blockSize = +keyData.blockSize;

  const size = Number(new DataView(pkg.buffer, pkg.byteOffset, 8).getBigUint64(0, true));
  const out = new Uint8Array(Math.ceil((pkg.length - 8) / 16) * 16);
  const SEGMENT = 4096;
  for (let i = 0, off = 8; off < pkg.length; i++, off += SEGMENT) {
    let seg = pkg.subarray(off, off + SEGMENT);
    if (seg.length % 16) seg = fit(seg, Math.ceil(seg.length / 16) * 16, 0);
    const iv = fit(digest(dataAlg, concat(dataSalt, u32(i))), blockSize, 0x36);
    out.set(aesCbcDecryptRaw(dataKey, iv, seg), off - 8);
  }
  return out.slice(0, size);
}

// ---------------------------------------------------------------- Standard

async function decryptStandard(info, pkg, password) {
  const view = new DataView(info.buffer, info.byteOffset, info.byteLength);
  const headerSize = view.getUint32(8, true);
  const algId = view.getUint32(12 + 8, true);
  const keyBits = view.getUint32(12 + 16, true);
  if (![0x660e, 0x660f, 0x6610].includes(algId)) {
    throw new UnsupportedEncryptionError('Only AES Standard encryption is supported (not RC4)');
  }
  let p = 12 + headerSize;
  const saltSize = view.getUint32(p, true);
  const salt = info.slice(p + 4, p + 4 + saltSize);
  p += 4 + saltSize;
  const encVerifier = info.slice(p, p + 16);
  const verifierHashSize = view.getUint32(p + 16, true);
  const encVerifierHash = info.slice(p + 20, p + 20 + 32);

  const h = spinHash('SHA-1', salt, password, 50000);
  const hFinal = digest('SHA-1', concat(h, u32(0)));
  const x = (byte) => digest('SHA-1', new Uint8Array(64).fill(byte).map((v, i) => v ^ (hFinal[i] || 0)));
  const key = concat(x(0x36), x(0x5c)).slice(0, keyBits / 8);

  const verifier = aesEcbDecrypt(key, encVerifier);
  const verifierHash = aesEcbDecrypt(key, encVerifierHash);
  if (!equal(digest('SHA-1', verifier), verifierHash.slice(0, verifierHashSize))) throw new WrongPasswordError();

  const size = Number(new DataView(pkg.buffer, pkg.byteOffset, 8).getBigUint64(0, true));
  let body = pkg.subarray(8);
  if (body.length % 16) body = fit(body, Math.ceil(body.length / 16) * 16, 0);
  return aesEcbDecrypt(key, body).slice(0, size);
}

// ---------------------------------------------------------------- entry

/** Decrypts an encrypted .xlsx and returns the plain .xlsx bytes. */
export async function decryptOoxml(bytes, password) {
  const cfb = readContainer(bytes);
  const info = cfb && streamBytes(cfb, 'EncryptionInfo');
  const pkg = cfb && streamBytes(cfb, 'EncryptedPackage');
  if (!info || !pkg) throw new UnsupportedEncryptionError('Not an encrypted Office file');
  const major = info[0] | (info[1] << 8);
  const minor = info[2] | (info[3] << 8);
  if (major === 4 && minor === 4) return decryptAgile(info, pkg, password);
  if ((major === 2 || major === 3 || major === 4) && minor === 2) return decryptStandard(info, pkg, password);
  throw new UnsupportedEncryptionError(`Unsupported encryption version ${major}.${minor}`);
}
