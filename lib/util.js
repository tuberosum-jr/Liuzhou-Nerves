/* 通用小工具（纯函数，可单独测试，不再散落在 server.js） */
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/* 版本比较：接受 V1.4.15a / 1.4.15 / v1.4.16-alpha-1227 等；返回 -1/0/1 */
function versionCompare(a, b) {
  const parse = (v) => {
    const s = String(v || '').replace(/^v/i, '').trim();
    const m = s.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(.*)$/i) || [];
    return {
      nums: [Number(m[1]) || 0, Number(m[2]) || 0, Number(m[3]) || 0],
      tail: String(m[4] || '').toLowerCase(),
    };
  };
  const alphaOf = (tail) => {
    const m = String(tail || '').match(/^[-_.]?alpha(?:[-_.](\d+))?$/);
    return m ? { is: true, n: m[1] !== undefined ? Number(m[1]) : null } : { is: false };
  };
  const A = parse(a), B = parse(b);
  for (let i = 0; i < 3; i++) if (A.nums[i] !== B.nums[i]) return A.nums[i] > B.nums[i] ? 1 : -1;
  if (A.tail === B.tail) return 0;
  const aa = alphaOf(A.tail), ba = alphaOf(B.tail);
  if (aa.is && ba.is) {
    if (aa.n === ba.n) return 0;
    if (aa.n === null) return -1;
    if (ba.n === null) return 1;
    return aa.n > ba.n ? 1 : -1;
  }
  if (aa.is) return -1;
  if (ba.is) return 1;
  // 兼容旧的字母后缀（1.4.15f 比 1.4.15 新；1.4.15a 与 1.4.15b 按字母序）
  if (!A.tail) return -1;
  if (!B.tail) return 1;
  return A.tail > B.tail ? 1 : -1;
}

module.exports = { round2, clamp, rnd, pick, versionCompare };
