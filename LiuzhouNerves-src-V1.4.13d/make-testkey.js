/**
 * make-testkey.js —— 把 API Key 混淆成测试密钥（前缀参与校验）
 *
 * 用法：
 *   node make-testkey.js sk-xxxxx                         默认前缀 LNTEST-
 *   node make-testkey.js sk-xxxxx --prefix LN-2026-       指定前缀（每次可不同）
 *   node make-testkey.js sk-xxxxx --prefix LN-2026- --write  同时写入 testkey.txt
 *
 * 输出格式：<前缀>#<密文>.<HMAC前8字节>
 * - 密钥流由「前缀 + 内部密文」派生：改前缀会解错
 * - HMAC 覆盖「前缀#密文」：改前缀任何一位 → 校验失败
 * 注意：这是本机混淆 + 完整性校验，不是机密性加密，不能替代真正的密钥保护。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SECRET = 'LiuzhouNerves::test-key::v2::2026';
const b64u = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function testStream(prefix, len) {
  const out = Buffer.alloc(len);
  let seed = crypto.createHash('sha256').update(prefix + '|' + SECRET).digest();
  let off = 0;
  while (off < len) {
    for (let i = 0; i < seed.length && off < len; i++, off++) out[off] = seed[i];
    seed = crypto.createHash('sha256').update(seed).digest();
  }
  return out;
}

const args = process.argv.slice(2);
let prefix = 'LNTEST-';
const pi = args.indexOf('--prefix');
if (pi >= 0 && args[pi + 1]) prefix = args[pi + 1];
const skipIdx = new Set();
if (pi >= 0) { skipIdx.add(pi); skipIdx.add(pi + 1); }
const key = args.find((a, i) => !a.startsWith('--') && !skipIdx.has(i));
if (!key) {
  console.log('用法: node make-testkey.js <apiKey> [--prefix 前缀] [--write]');
  process.exit(1);
}

const data = Buffer.from(key, 'utf8');
const stream = testStream(prefix, data.length);
const enc = Buffer.alloc(data.length);
for (let i = 0; i < data.length; i++) enc[i] = data[i] ^ stream[i];
const body = b64u(enc);
const mac = crypto.createHmac('sha256', SECRET).update(prefix + '#' + body).digest().slice(0, 8);
const token = prefix + '#' + body + '.' + b64u(mac);

console.log(token);
if (args.includes('--write')) {
  fs.writeFileSync(path.join(__dirname, 'testkey.txt'), token + '\n', 'utf8');
  console.log('已写入 testkey.txt');
}
