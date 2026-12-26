/* 测试密钥 v2 解码与校验（与 make-testkey.js 格式一致） */
const crypto = require('crypto');

const TEST_SECRET = 'LiuzhouNerves::test-key::v2::2026';
const b64u = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function testStream(prefix, len) {
  const out = Buffer.alloc(len);
  let seed = crypto.createHash('sha256').update(prefix + '|' + TEST_SECRET).digest();
  let off = 0;
  while (off < len) {
    for (let i = 0; i < seed.length && off < len; i++, off++) out[off] = seed[i];
    seed = crypto.createHash('sha256').update(seed).digest();
  }
  return out;
}
function decodeTestKey(s) {
  const str = String(s || '').trim();
  if (!str) return null;
  const hash = str.indexOf('#');
  if (hash < 0) return null;
  const prefix = str.slice(0, hash);
  const rest = str.slice(hash + 1);
  const dot = rest.lastIndexOf('.');
  if (!prefix || dot < 0) return null;
  const body = rest.slice(0, dot);
  const macPart = rest.slice(dot + 1);
  try {
    const want = crypto.createHmac('sha256', TEST_SECRET).update(prefix + '#' + body).digest().slice(0, 8);
    const got = unb64u(macPart);
    if (got.length !== 8 || !crypto.timingSafeEqual(got, want)) return null;
    const enc = unb64u(body);
    if (!enc.length) return null;
    const stream = testStream(prefix, enc.length);
    const dec = Buffer.alloc(enc.length);
    for (let i = 0; i < enc.length; i++) dec[i] = enc[i] ^ stream[i];
    const out = dec.toString('utf8');
    if (!/^[\x20-\x7e]+$/.test(out)) return null;
    return out;
  } catch (e) { return null; }
}

module.exports = { TEST_SECRET, b64u, unb64u, testStream, decodeTestKey };
