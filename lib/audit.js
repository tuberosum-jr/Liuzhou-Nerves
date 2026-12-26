/* 警示分类与卫健委稽查指标：纯函数 */
const { isOutOfList } = require('./billing');

/* 警示分类：先判硬性不良事件，再判建议性语气（“建议监测QT”不再被 QT 误伤） */
function classifyWarn(text) {
  const s = String(text || '');
  if (/严重安全风险|不属于精神科|禁忌|超过上限|超剂量|超过常用上限|相互作用|适应症不符|成瘾|依赖风险|QTc?\s*[≥>]|QTc?\s*\d+\s*ms\s*(延长|↑)|血钠\s*[<≤]|肝酶\s*[≥>]|肾功能不全|粒细胞缺乏/.test(s)) return 'adverse';
  if (/建议|可考虑|建议性|属建议|注意|应当|需要|监测|复查|随访|未记录|未填写|未注明|教育|告知|评估|可上调|滴定|起始剂量|请/.test(s)) return 'suggestion';
  return 'adverse';
}
/* 单条真实不良事件的严重度权重 */
function warnWeight(text) {
  const s = String(text || '');
  if (/严重安全风险|不属于精神科/.test(s)) return 5;
  if (/超过上限/.test(s)) return 3;
  if (/超过常用上限/.test(s)) return 2;
  if (/适应症不符/.test(s)) return 1;
  if (/禁忌|相互作用|QT|血钠|肝功|肝酶|依赖风险|成瘾/.test(s)) return 2;
  return 1;
}
/* 把一批警示拆成 真实不良事件 / 建议性提示 */
function splitWarnings(list) {
  const adverse = [], suggestions = [];
  (list || []).forEach((w) => {
    if (typeof w !== 'string') return;
    (classifyWarn(w) === 'adverse' ? adverse : suggestions).push(w);
  });
  return { adverse, suggestions };
}
function auditMetrics(st, from, to, opts) {
  const threshold = opts?.threshold ?? 0.33;
  const aeDiv = opts?.aeDiv ?? 20;
  const rx = (st.stats.rx || []).filter((r) => r.day >= from && r.day <= to);
  const byId = new Map((st.drugs || []).map((d) => [d.id, d]));
  let amount = 0, outAmount = 0, aeCount = 0, aeScore = 0, drgOverTotal = 0, drgCases = 0;
  let insRejectedTotal = 0, insCases = 0;
  rx.forEach((r) => {
    const d = byId.get(r.drug);
    const amt = Number(r.amount) || 0;
    amount += amt;
    outAmount += Number(r.outAmount) || (isOutOfList(d) ? amt : 0);
    aeCount += Number(r.aeCount) || 0;
    aeScore += Number(r.aeScore) || 0;
    const over = Number(r.totalOver) || Number(r.drgOver) || 0;
    drgOverTotal += over;
    if (over > 0) drgCases += 1;
    const rej = Number(r.insRejected) || 0;
    insRejectedTotal += rej;
    if (rej > 0) insCases += 1;
  });
  const outAmountRatio = amount ? outAmount / amount : 0;
  const outNorm = Math.min(1, Math.max(0, outAmountRatio - threshold) / 0.5);
  const aeNorm = Math.min(1, aeScore / aeDiv);
  // 轨道①：总金额超 DRG/DIP 分组总额标准（重点稽查项）
  const drgNorm = Math.min(1, drgOverTotal / 300 + drgCases / Math.max(1, rx.length) * 0.5);
  // 轨道②：医保报销超过「总金额×报销比例」而被拒付（机构承担部分）
  const insNorm = Math.min(1, insRejectedTotal / 200 + insCases / Math.max(1, rx.length) * 0.5);
  const severity = Math.min(1, 0.3 * outNorm + 0.35 * aeNorm + 0.2 * drgNorm + 0.15 * insNorm);
  return {
    rxCount: rx.length, amount, outAmount, outAmountRatio, aeCount, aeScore,
    drgOverTotal, drgCases, insRejectedTotal, insCases, severity, threshold,
  };
}
function verdictOf(severity) {
  let verdict = '未发现明显问题', fine = 0, repLoss = 0;
  if (severity >= 0.12) verdict = '提醒谈话，要求规范适应症与目录使用';
  if (severity >= 0.3) { verdict = '警告，责令限期整改'; fine = Math.round(severity * 60); repLoss = 1; }
  if (severity >= 0.5) { verdict = '立案调查，予以罚款'; fine = Math.round(severity * 150); repLoss = Math.round(2 + severity * 4); }
  if (severity >= 0.75) { verdict = '从重处罚并通报'; fine = Math.round(severity * 220); repLoss = Math.round(4 + severity * 6); }
  return { verdict, fine, repLoss };
}

module.exports = { classifyWarn, warnWeight, splitWarnings, auditMetrics, verdictOf };
