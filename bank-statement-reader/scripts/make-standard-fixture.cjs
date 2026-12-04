// Usage: node scripts/make-standard-fixture.cjs <in.xlsx> <out.xlsx> <password>
// Builds an ECMA-376 Standard-encrypted (AES-128, SHA-1) xlsx per MS-OFFCRYPTO 2.3.4.5-2.3.4.7.
const crypto = require('node:crypto'); const fs = require('node:fs');
const CFB = require('cfb');
const [src, out, password] = process.argv.slice(2);
const plain = fs.readFileSync(src);
const sha1 = (...b) => crypto.createHash('sha1').update(Buffer.concat(b)).digest();
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const salt = crypto.randomBytes(16);
let h = sha1(salt, Buffer.from(password, 'utf16le'));
for (let i = 0; i < 50000; i++) h = sha1(u32(i), h);
const hf = sha1(h, u32(0));
const x = (c) => sha1(Buffer.from(Array.from({ length: 64 }, (_, i) => c ^ (hf[i] || 0))));
const key = Buffer.concat([x(0x36), x(0x5c)]).subarray(0, 16);
const ecb = (data) => { const c = crypto.createCipheriv('aes-128-ecb', key, null); c.setAutoPadding(false); return Buffer.concat([c.update(data), c.final()]); };
const verifier = crypto.randomBytes(16);
const vh = Buffer.concat([sha1(verifier), Buffer.alloc(12)]);
const csp = Buffer.from('Microsoft Enhanced RSA and AES Cryptographic Provider\0', 'utf16le');
const header = Buffer.concat([u32(0x24), u32(0), u32(0x660e), u32(0x8004), u32(128), u32(0x18), u32(0), u32(0), csp]);
const info = Buffer.concat([Buffer.from([3, 0, 2, 0]), u32(0x24), u32(header.length), header,
  u32(16), salt, ecb(verifier), u32(20), ecb(vh)]);
const padded = Buffer.concat([plain, Buffer.alloc((16 - (plain.length % 16)) % 16)]);
const size = Buffer.alloc(8); size.writeBigUInt64LE(BigInt(plain.length));
const pkg = Buffer.concat([size, ecb(padded)]);
const cfb = CFB.utils.cfb_new();
CFB.utils.cfb_add(cfb, '/EncryptionInfo', info);
CFB.utils.cfb_add(cfb, '/EncryptedPackage', pkg);
fs.writeFileSync(out, CFB.write(cfb, { type: 'buffer' }));
