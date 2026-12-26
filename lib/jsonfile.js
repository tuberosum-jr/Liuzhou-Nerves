/* 极简 JSON 文件读写 */
const fs = require('fs');
const readJSON = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJSON = (p, o) => fs.writeFileSync(p, JSON.stringify(o, null, 2), 'utf8');
module.exports = { readJSON, writeJSON };
