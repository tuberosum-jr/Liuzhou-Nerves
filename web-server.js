#!/usr/bin/env node
/**
 * Liuzhou Nerves Expansion · 网站入口（单 Node 进程、多访客隔离、移动端拦截）
 *
 * - 一个 Node 进程服务所有在线玩家；不为每个玩家启动子进程或监听新端口
 * - 通过 HttpOnly Cookie `ln_sid` 识别访客；每个访客在本进程内有独立的 server.js 模块实例
 *   （独立 state / config / 主密码 / API Key，存档按会话隔离在 DATA_DIR/sessions/<sid>）
 * - 入口页面请求阶段按 User-Agent 识别手机/平板：直接返回 200 提示页，不创建会话、不写 DATA_DIR
 * - 桌面 UA 但实际是窄屏触屏设备：前端 inline 兜底提示页（不加载 app.js，不调用 /api，同样不创建会话）
 * - 浏览器侧路径前缀由 BASE_PATH 决定；外层网关去掉前缀后转发到本进程根路径
 *
 * 环境变量：
 *   HOST                监听地址（默认 127.0.0.1）
 *   PORT                监听端口（默认 3102）
 *   BASE_PATH           浏览器访问前缀（默认 /liuzhou-nerves-expansion/）
 *   DATA_DIR            数据根目录（默认 /var/lib/medqaje-game/liuzhou-nerves-expansion）
 *   LN_MAX_SESSIONS     同时保留在内存的会话上限（默认 25；超出回收最久未用会话，数据仍在磁盘）
 *   LN_SESSION_IDLE_MIN 会话空闲多少分钟后从内存卸载（默认 45）
 *   LN_SESSION_TTL_DAYS 多少天未访问的会话数据会被清理（默认 30）
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const DIR = __dirname;
const SERVER_JS = path.join(DIR, 'server.js');
const PUBLIC = path.join(DIR, 'public');
const PORT = Number(process.env.PORT) || 3102;
const HOST = process.env.HOST || '127.0.0.1';
const BASE_PATH = (() => {
  let b = String(process.env.BASE_PATH || '/liuzhou-nerves-expansion/');
  if (!b.startsWith('/')) b = '/' + b;
  if (!b.endsWith('/')) b += '/';
  return b;
})();
const COOKIE_PATH = BASE_PATH === '/' ? '/' : BASE_PATH.replace(/\/+$/, '');
const DATA_DIR = path.resolve(process.env.DATA_DIR || '/var/lib/medqaje-game/liuzhou-nerves-expansion');
const SESSION_ROOT = path.join(DATA_DIR, 'sessions');
const MAX_SESSIONS = Math.max(1, Number(process.env.LN_MAX_SESSIONS) || 25);
const IDLE_MS = Math.max(1, Number(process.env.LN_SESSION_IDLE_MIN) || 45) * 60000;
const TTL_DAYS = Math.max(1, Number(process.env.LN_SESSION_TTL_DAYS) || 30);
const SID_RE = /^[a-f0-9]{32}$/;
const BASE_NO_TRAIL = BASE_PATH === '/' ? '' : BASE_PATH.slice(0, -1);
const MOBILE_NOTICE = '对不起，目前该游戏未作移动端适配，请使用 PC 游玩';
const MOBILE_UA_RE = /Mobi|Android|iPhone|iPad|iPod|Windows Phone|IEMobile|BlackBerry|Opera Mini|webOS|Kindle|Silk|PlayBook|Tablet|HarmonyOS/i;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.otf': 'font/otf', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
const sessions = new Map(); // sid -> { app, last, dir }
const log = (...args) => console.log(new Date().toISOString(), ...args);

const SERVER_CODE = fs.readFileSync(SERVER_JS, 'utf8');
const MOBILE_PAGE = '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>' + MOBILE_NOTICE + '</title>\n<style>\nhtml,body{margin:0;height:100%;background:#2f3033}\nbody{display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;color:#e6e6e6;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;font-size:16px;line-height:1.8;text-align:center}\np{margin:0;max-width:32em}\n</style>\n</head>\n<body><p>' + MOBILE_NOTICE + '</p></body>\n</html>\n';
const INDEX_HTML = (() => {
  let html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  if (!html.includes('window.__LN_BASE__')) {
    const baseAttr = String(BASE_PATH).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    html = html.replace('<head>', `<head>\n<base href="${baseAttr}">`)
      .replace('</head>', `<script>window.__LN_BASE__=${JSON.stringify(BASE_PATH)};</script>\n</head>`);
  }
  return html;
})();

function isMobileUA(req) { return MOBILE_UA_RE.test(String(req.headers['user-agent'] || '')); }
function cookieSid(req) {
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
function cookieFor(sid, req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const secure = proto === 'https' || !!req.socket.encrypted;
  return `ln_sid=${sid}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`;
}
function touchDir(dir) {
  try { const now = new Date(); fs.utimesSync(dir, now, now); } catch (e) {}
}
function evictOldest() {
  let victim = null;
  for (const [sid, s] of sessions) if (!victim || s.last < victim.s.last) victim = { sid, s };
  if (!victim) return;
  sessions.delete(victim.sid);
  log('evict oldest session from memory', victim.sid.slice(0, 8), '(data kept on disk)');
}
/* 在同一 Node 进程内为每个访客创建独立的 server.js 模块实例（独立 state/config，不新起进程/端口） */
function loadSession(sid) {
  const dir = path.join(SESSION_ROOT, sid);
  fs.mkdirSync(dir, { recursive: true });
  const m = new Module(SERVER_JS, module);
  m.filename = SERVER_JS;
  m.paths = Module._nodeModulePaths(DIR);
  const old = { data: process.env.LN_DATA_DIR, web: process.env.LN_WEB_SESSION, base: process.env.LN_BASE_PATH };
  process.env.LN_DATA_DIR = dir;
  process.env.LN_WEB_SESSION = '1';
  process.env.LN_BASE_PATH = BASE_PATH;
  try {
    m._compile(SERVER_CODE, SERVER_JS);
  } finally {
    if (old.data === undefined) delete process.env.LN_DATA_DIR; else process.env.LN_DATA_DIR = old.data;
    if (old.web === undefined) delete process.env.LN_WEB_SESSION; else process.env.LN_WEB_SESSION = old.web;
    if (old.base === undefined) delete process.env.LN_BASE_PATH; else process.env.LN_BASE_PATH = old.base;
  }
  if (!m.exports || typeof m.exports.handle !== 'function') throw new Error('server.js 未导出 handle');
  return { app: m.exports, last: Date.now(), dir };
}
function getSession(sid) {
  let s = sessions.get(sid);
  if (!s) {
    if (sessions.size >= MAX_SESSIONS) evictOldest();
    s = loadSession(sid);
    sessions.set(sid, s);
    log('session loaded', sid.slice(0, 8), 'memory sessions:', sessions.size);
  }
  s.last = Date.now();
  touchDir(s.dir);
  return s;
}
function sendMobilePage(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'User-Agent' });
  res.end(req.method === 'HEAD' ? '' : MOBILE_PAGE);
}
function serveIndex(req, res, sid) {
  if (!sid) res.setHeader('Set-Cookie', cookieFor(crypto.randomBytes(16).toString('hex'), req));
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'User-Agent' });
  res.end(req.method === 'HEAD' ? '' : INDEX_HTML);
}
function serveStatic(req, res, pathname) {
  if (pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch (e) { res.writeHead(400); return res.end('Bad request'); }
  const file = path.normalize(path.join(PUBLIC, decoded));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? '' : data);
  });
}

const server = http.createServer((req, res) => {
  try {
    // 兼容网关已去前缀（规范）和未去前缀（本地直连测试）两种情况
    if (BASE_NO_TRAIL && (req.url === BASE_NO_TRAIL || req.url.startsWith(BASE_NO_TRAIL + '/') || req.url.startsWith(BASE_NO_TRAIL + '?'))) {
      let rest = req.url.slice(BASE_NO_TRAIL.length);
      if (!rest || rest.startsWith('?')) rest = '/' + rest;
      req.url = rest;
    }
    const pathname = req.url.split('?')[0];
    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, service: 'liuzhou-nerves-expansion', basePath: BASE_PATH, sessions: sessions.size, maxSessions: MAX_SESSIONS }));
    }
    const isGet = req.method === 'GET' || req.method === 'HEAD';
    if (isGet && (pathname === '/' || pathname === '/index.html')) {
      // 页面入口阶段直接判断 UA：移动端返回提示页，不分配 Cookie、不创建会话、不写 DATA_DIR
      if (isMobileUA(req)) return sendMobilePage(req, res);
      // 桌面入口：只发页面；Cookie 可先分配，但会话/DATA_DIR 延迟到首次 /api 请求才创建
      return serveIndex(req, res, cookieSid(req));
    }
    if (isGet && pathname !== '/api' && !pathname.startsWith('/api/')) return serveStatic(req, res, pathname);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const sid = cookieSid(req);
      const isNew = !sid;
      const sessionId = sid || crypto.randomBytes(16).toString('hex');
      const s = getSession(sessionId);
      if (isNew) res.setHeader('Set-Cookie', cookieFor(sessionId, req));
      const ret = s.app.handle(req, res);
      if (ret && typeof ret.catch === 'function') {
        ret.catch((e) => {
          log('request handler error:', e && e.message ? e.message : e);
          if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: '服务器内部错误' })); }
          else { try { res.end(); } catch (x) {} }
        });
      }
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (e) {
    log('request failed:', e && e.message ? e.message : e);
    if (!res.headersSent) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('服务暂时不可用，请稍后刷新重试。'); }
    else { try { res.end(); } catch (x) {} }
  }
});
server.listen(PORT, HOST, () => {
  log(`Liuzhou Nerves Expansion Web listening on http://${HOST}:${PORT}  base=${BASE_PATH}  data=${DATA_DIR}  maxSessions=${MAX_SESSIONS}`);
});

// 回收空闲会话模块与过期会话数据（DATA_DIR 在首个 /api 会话创建前不会被写入）
setInterval(() => {
  const now = Date.now();
  for (const [sid, s] of [...sessions]) {
    if (now - s.last > IDLE_MS) {
      sessions.delete(sid);
      log('unload idle session from memory', sid.slice(0, 8), '(data kept on disk)');
    }
  }
  try {
    const cutoff = now - TTL_DAYS * 86400000;
    for (const name of fs.readdirSync(SESSION_ROOT)) {
      if (!SID_RE.test(name) || sessions.has(name)) continue;
      const dir = path.join(SESSION_ROOT, name);
      try {
        const st = fs.statSync(dir);
        if (st.isDirectory() && st.mtimeMs < cutoff) {
          fs.rmSync(dir, { recursive: true, force: true });
          log('removed expired session data', name.slice(0, 8));
        }
      } catch (e) {}
    }
  } catch (e) {}
}, 60000).unref();

function shutdown(signal) {
  log('received', signal, '- shutting down');
  try { server.close(); } catch (e) {}
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
