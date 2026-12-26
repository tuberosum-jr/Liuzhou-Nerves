/* API Key 主密码加密（AES-256-GCM + scrypt） */
const crypto = require('crypto');

function encryptKey(plain, password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(password), salt, 32);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return { salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64'), hint: 'sk-…' + String(plain).slice(-4) };
}
function decryptKey(enc, password) {
  try {
    const salt = Buffer.from(enc.salt, 'base64');
    const key = crypto.scryptSync(String(password), salt, 32);
    const iv = Buffer.from(enc.iv, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(Buffer.from(enc.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(enc.data, 'base64')), d.final()]).toString('utf8');
  } catch (e) { return null; }
}

module.exports = { encryptKey, decryptKey };
