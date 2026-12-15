/* 通用小工具（纯函数，可单独测试，不再散落在 server.js） */
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

module.exports = { round2, clamp, rnd, pick };
