/* 存档文件管理（alpha-1227）：手动/自动一档一文件、自动扫描识别、旧槽位迁移与滚动清理。
 * 与 HTTP/游戏状态解耦：只接收 root 路径与 state 数据，不直接读写 server.js 的全局变量。 */
const fs = require('fs');
const path = require('path');

const AUTO_DEFAULTS = { days: 3, max: 6, configured: false };
const LIMITS = { daysMin: 1, daysMax: 20, maxMin: 6, maxMax: 20 };

function normalizeAuto(a) {
  const src = (a && typeof a === 'object') ? a : {};
  let days = Math.round(Number(src.days));
  let max = Math.round(Number(src.max));
  if (!Number.isFinite(days)) days = AUTO_DEFAULTS.days;
  if (!Number.isFinite(max)) max = AUTO_DEFAULTS.max;
  days = Math.max(LIMITS.daysMin, Math.min(LIMITS.daysMax, days));
  max = Math.max(LIMITS.maxMin, Math.min(LIMITS.maxMax, max));
  return { days, max, configured: !!src.configured };
}
function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function testWritableDir(dir) {
  try { ensureDir(dir); const p = path.join(dir, '.ln-write-test'); fs.writeFileSync(p, 'ok'); fs.unlinkSync(p); return true; } catch (e) { return false; }
}
function looksLikeSave(o) {
  return !!o && typeof o === 'object' && !Array.isArray(o)
    && typeof o.day === 'number' && typeof o.cash === 'number'
    && Array.isArray(o.drugs) && Array.isArray(o.queue);
}
function safeFileBase(name) {
  const s = String(name || '存档').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
  return s || '存档';
}
function relativeParts(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}
function resolveInside(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) return null;
  const base = path.resolve(root);
  const abs = path.resolve(base, rel.replace(/[\\/]+/g, path.sep));
  if (abs !== base && !abs.startsWith(base + path.sep)) return null;
  if (path.extname(abs).toLowerCase() !== '.json') return null;
  return abs;
}
function kindOf(rel, saved) {
  if (saved && ['auto', 'manual', 'legacy'].includes(saved.saveKind)) return saved.saveKind;
  const first = String(rel).split('/')[0];
  if (first === 'auto') return 'auto';
  if (first === 'manual') return 'manual';
  if (/^slot\d+\.json$/i.test(rel)) return 'legacy';
  return 'file';
}
function metaOf(saved, rel, file) {
  let stat = null;
  try { stat = fs.statSync(file); } catch (e) {}
  const fallbackTime = stat ? stat.mtimeMs : null;
  const savedAt = Number(saved.savedAt) || fallbackTime;
  const base = path.basename(rel).replace(/\.json$/i, '');
  const kind = kindOf(rel, saved);
  return {
    id: rel,
    file: rel,
    name: String(saved.saveName || '').trim() || (kind === 'auto' ? `自动存档 · 第${saved.day}天` : base),
    kind,
    day: Number(saved.day) || 0,
    cash: Number(saved.cash) || 0,
    rep: Number(saved.rep) || 0,
    rx: Number(saved.totalRx) || 0,
    px: (saved.queue || []).filter((x) => x && !x.done).length,
    savedAt,
    size: stat ? stat.size : null,
  };
}
function readMeta(file, root) {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
  if (!looksLikeSave(saved)) return null;
  return metaOf(saved, relativeParts(root, file), file);
}
function walkJson(dir, out, depth) {
  if (depth > 4) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkJson(p, out, depth + 1);
    else if (ent.isFile() && /\.json$/i.test(ent.name)) out.push(p);
  }
}
function listSaveFiles(root) {
  const files = [];
  walkJson(root, files, 0);
  const out = [];
  for (const f of files) {
    const m = readMeta(f, root);
    if (m) out.push(m);
  }
  out.sort((a, b) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0) || b.name.localeCompare(a.name));
  return out;
}
function readSave(root, rel) {
  const abs = resolveInside(root, rel);
  if (!abs) return null;
  try {
    const saved = JSON.parse(fs.readFileSync(abs, 'utf8'));
    if (!looksLikeSave(saved)) return null;
    return saved;
  } catch (e) { return null; }
}
function deleteSave(root, rel) {
  const abs = resolveInside(root, rel);
  if (!abs) return false;
  try { fs.unlinkSync(abs); return true; } catch (e) { return false; }
}
function metaFor(root, abs) {
  return readMeta(abs, root);
}
function writeManual(root, state, name) {
  const dir = ensureDir(path.join(root, 'manual'));
  const now = Date.now();
  const displayName = String(name || '').trim() || `手动存档 · 第${state.day}天`;
  const copy = JSON.parse(JSON.stringify(state));
  copy.savedAt = now; copy.saveName = displayName; copy.saveKind = 'manual';
  const base = safeFileBase(displayName);
  let filename = `${base}_${now}.json`; let n = 1;
  while (fs.existsSync(path.join(dir, filename))) filename = `${base}_${now}_${n++}.json`;
  const abs = path.join(dir, filename);
  fs.writeFileSync(abs, JSON.stringify(copy, null, 2), 'utf8');
  return metaFor(root, abs);
}
function autoFileTime(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Number(s.savedAt) || fs.statSync(file).mtimeMs;
  } catch (e) { return 0; }
}
function pruneAuto(root, max) {
  const dir = path.join(root, 'auto');
  let names;
  try { names = fs.readdirSync(dir).filter((n) => /\.json$/i.test(n)); } catch (e) { return; }
  const limit = Math.max(LIMITS.maxMin, Math.min(LIMITS.maxMax, Math.round(Number(max) || AUTO_DEFAULTS.max)));
  const items = names.map((n) => ({ n, t: autoFileTime(path.join(dir, n)) })).sort((a, b) => b.t - a.t);
  for (const it of items.slice(limit)) { try { fs.unlinkSync(path.join(dir, it.n)); } catch (e) {} }
}
function writeAuto(root, state, max) {
  const dir = ensureDir(path.join(root, 'auto'));
  const now = Date.now();
  const copy = JSON.parse(JSON.stringify(state));
  copy.savedAt = now; copy.saveName = `自动存档 · 第${state.day}天`; copy.saveKind = 'auto';
  let filename = `auto_${now}_day${state.day}.json`; let n = 1;
  while (fs.existsSync(path.join(dir, filename))) filename = `auto_${now}_${n++}_day${state.day}.json`;
  const abs = path.join(dir, filename);
  fs.writeFileSync(abs, JSON.stringify(copy, null, 2), 'utf8');
  pruneAuto(root, max);
  return metaFor(root, abs);
}
function migrateLegacySlots(root) {
  try { ensureDir(root); } catch (e) { return; }
  for (let n = 1; n <= 6; n++) {
    const src = path.join(root, `slot${n}.json`);
    if (!fs.existsSync(src)) continue;
    try {
      const saved = JSON.parse(fs.readFileSync(src, 'utf8'));
      if (!looksLikeSave(saved)) continue;
      const dir = ensureDir(path.join(root, 'manual'));
      saved.saveName = String(saved.saveName || '').trim() || `旧槽位 ${n}`;
      saved.saveKind = 'legacy';
      saved.savedAt = Number(saved.savedAt) || fs.statSync(src).mtimeMs;
      let filename = `旧槽位 ${n}.json`; let k = 1;
      while (fs.existsSync(path.join(dir, filename))) filename = `旧槽位 ${n}_${k++}.json`;
      fs.writeFileSync(path.join(dir, filename), JSON.stringify(saved, null, 2), 'utf8');
      fs.unlinkSync(src);
    } catch (e) { /* 单个旧槽位损坏时不影响其它 */ }
  }
}
module.exports = {
  AUTO_DEFAULTS, LIMITS, normalizeAuto, ensureDir, testWritableDir, looksLikeSave, safeFileBase,
  resolveInside, listSaveFiles, readSave, deleteSave, writeManual, writeAuto, pruneAuto, migrateLegacySlots,
};
