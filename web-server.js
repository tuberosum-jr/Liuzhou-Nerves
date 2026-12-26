#!/usr/bin/env node
/**
 * Liuzhou Nerves · 网站多访客入口（VPS / Node 主机）
 *
 * 设计：
 * - 每个浏览器会话分配一个 HttpOnly Cookie `ln_sid`（32 位十六进制随机值）
 * - 会话首次访问时，启动一个独立的 server.js 子进程，使用独立的 LN_DATA_DIR
 *   → 每个访客的存档、API Key、设置、主密码完全隔离（互不可见）
 * - 会话空闲后关闭子进程（数据仍留在磁盘）；下次带着同一 Cookie 访问会重新启动并读回存档
 * - 无账号系统：清空浏览器 Cookie / 换设备会失去原会话访问权
 *
 * 环境变量：
 *   PORT                   监听端口（默认 8080）
 *   HOST                   监听地址（默认 0.0.0.0）
 *   LN_WEB_DATA            会话数据根目录（默认 ./data/web-sessions）
 *   LN_MAX_SESSIONS        同时运行的会话子进程上限（默认 25；超出时回收最久未用会话）
 *   LN_SESSION_IDLE_MIN    会话空闲多少分钟后停止子进程（默认 45；存档保留）
 *   LN_SESSION_TTL_DAYS    多少天未访问的会话数据会被清理（默认 30）
 *   NODE_BIN               启动子进程用的 node 路径（默认当前 process.execPath）
 */
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const DIR = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_ROOT = path.resolve(process.env.LN_WEB_DATA || path.join(DIR, 'data', 'web-sessions'));
const MAX_SESSIONS = Math.max(1, Number(process.env.LN_MAX_SESSIONS) || 25);
const IDLE_MS = Math.max(1, Number(process.env.LN_SESSION_IDLE_MIN) || 45) * 60000;
const TTL_DAYS = Math.max(1, Number(process.env.LN_SESSION_TTL_DAYS) || 30);
const NODE_BIN = process.env.NODE_BIN || process.execPath;
const SERVER_JS = path.join(DIR, 'server.js');
const SID_RE = /^[a-f0-9]{32}$/;
const sessions = new Map();      // sid -> { proc, port, dir, ready, last, err }
const starting = new Map();      // sid -> Promise
const log = (...args) => console.log(new Date().toISOString(), ...args);

fs.mkdirSync(DATA_ROOT, { recursive: true });

function getCookieSid(req) {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== 'ln_sid') continue;
    let v = part.slice(i + 1).trim();
    try { v = decodeURIComponent(v); } catch (e) { return null; }
    return SID_RE.test(v) ? v : null;
  }
  return null;
}
function makeCookie(sid, req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const secure = proto === 'https' || !!req.socket.encrypted;
  return `ln_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`;
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}
function probe(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/state', timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}
function evictOldest() {
  let victim = null;
  for (const [sid, w] of sessions) if (!victim || w.last < victim.w.last) victim = { sid, w };
  if (!victim) return;
  sessions.delete(victim.sid);
  try { victim.w.proc.kill(); } catch (e) {}
  log('evict oldest session', victim.sid.slice(0, 8), '(data kept on disk)');
}
async function startWorker(sid) {
  const old = sessions.get(sid);
  if (old) { sessions.delete(sid); try { old.proc.kill(); } catch (e) {} }
  const dir = path.join(DATA_ROOT, sid);
  fs.mkdirSync(dir, { recursive: true });
  const port = await freePort();
  const env = {
    ...process.env,
    PORT: String(port),
    LN_HOST: '127.0.0.1',
    LN_DATA_DIR: dir,
    LN_WEB_SESSION: '1',
  };
  // 子进程输出写到日志文件（而不是管道），便于排查且兼容受限运行环境
  const logDir = path.join(DATA_ROOT, 'logs');
  try { fs.mkdirSync(logDir, { recursive: true }); } catch (e) {}
  const logFile = path.join(logDir, sid + '.log');
  let fd = null;
  try { fd = fs.openSync(logFile, 'a'); } catch (e) { fd = null; }
  let proc;
  try {
    proc = spawn(NODE_BIN, [SERVER_JS], { cwd: DIR, env, stdio: ['ignore', 'ignore', fd != null ? fd : 'ignore'] });
  } finally {
    if (fd != null) { try { fs.closeSync(fd); } catch (e) {} }
  }
  const rec = { proc, port, dir, ready: false, last: Date.now(), logFile };
  sessions.set(sid, rec);
  proc.on('exit', (code) => {
    if (sessions.get(sid) === rec) sessions.delete(sid);
    if (code) {
      let tail = '';
      try { tail = fs.readFileSync(logFile, 'utf8').slice(-600).trim().split('\n').slice(-3).join(' | '); } catch (e) {}
      log('session child exit', sid.slice(0, 8), 'code', code, tail);
    }
  });
  const t0 = Date.now();
  let ok = false;
  while (Date.now() - t0 < 20000) {
    if (proc.exitCode !== null) break;
    if (await probe(port)) { ok = true; break; }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!ok) {
    let tail = '';
    try { tail = fs.readFileSync(logFile, 'utf8').slice(-600).trim(); } catch (e) {}
    try { proc.kill(); } catch (e) {}
    if (sessions.get(sid) === rec) sessions.delete(sid);
    throw new Error('session server failed to start: ' + (tail || 'timeout'));
  }
  rec.ready = true;
  rec.last = Date.now();
  log('session started', sid.slice(0, 8), 'port', port, 'active', sessions.size);
  return rec;
}
async function getWorker(sid) {
  let w = sessions.get(sid);
  if (w && w.ready && w.proc.exitCode === null) { w.last = Date.now(); return w; }
  if (starting.has(sid)) return starting.get(sid);
  const p = startWorker(sid).finally(() => starting.delete(sid));
  starting.set(sid, p);
  return p;
}
function proxy(req, res, worker, setCookie) {
  const headers = { ...req.headers, host: `127.0.0.1:${worker.port}` };
  const upReq = http.request({ host: '127.0.0.1', port: worker.port, method: req.method, path: req.url, headers }, (upRes) => {
    const h = { ...upRes.headers };
    if (setCookie) {
      if (h['set-cookie']) h['set-cookie'] = (Array.isArray(h['set-cookie']) ? [...h['set-cookie'], setCookie] : [h['set-cookie'], setCookie]);
      else h['set-cookie'] = setCookie;
    }
    res.writeHead(upRes.statusCode || 502, h);
    upRes.pipe(res);
  });
  upReq.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '会话服务暂时不可用，请刷新重试' }));
    } else res.destroy();
  });
  req.pipe(upReq);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, sessions: sessions.size, max: MAX_SESSIONS }));
    }
    const sid = getCookieSid(req);
    const isNew = !sid;
    if (isNew && req.url.split('?')[0] === '/favicon.ico') { res.writeHead(204); return res.end(); }
    const isEntry = ['/', '/index.html'].includes(req.url.split('?')[0]);
    const isApi = req.url.startsWith('/api/');
    if (isNew && !isEntry && !isApi) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    const sessionId = sid || crypto.randomBytes(16).toString('hex');
    if (isNew && sessions.size >= MAX_SESSIONS) evictOldest();
    const w = await getWorker(sessionId);
    w.last = Date.now();
    proxy(req, res, w, isNew ? makeCookie(sessionId, req) : null);
  } catch (e) {
    if (!res.headersSent) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('服务暂时不可用，请稍后刷新重试。');
    }
    log('request failed:', e.message);
  }
});
server.listen(PORT, HOST, () => {
  log(`Liuzhou Nerves Web listening on http://${HOST}:${PORT}  (data: ${DATA_ROOT}, max sessions: ${MAX_SESSIONS})`);
});

// 定期回收空闲子进程与过期会话数据
setInterval(() => {
  const now = Date.now();
  for (const [sid, w] of [...sessions]) {
    if (now - w.last > IDLE_MS) {
      sessions.delete(sid);
      try { w.proc.kill(); } catch (e) {}
      log('idle stop session', sid.slice(0, 8), '(data kept on disk)');
    }
  }
  try {
    const cutoff = now - TTL_DAYS * 86400000;
    for (const name of fs.readdirSync(DATA_ROOT)) {
      if (!SID_RE.test(name) || sessions.has(name)) continue;
      const p = path.join(DATA_ROOT, name);
      try {
        const st = fs.statSync(p);
        if (st.isDirectory() && st.mtimeMs < cutoff) {
          fs.rmSync(p, { recursive: true, force: true });
          log('removed expired session data', name.slice(0, 8));
        }
      } catch (e) {}
    }
  } catch (e) {}
}, 60000).unref();

function shutdown() {
  for (const w of sessions.values()) { try { w.proc.kill(); } catch (e) {} }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
