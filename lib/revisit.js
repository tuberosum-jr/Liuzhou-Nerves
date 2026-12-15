/* 复诊结局模型（纯函数，与 HTTP / 存档解耦）
 * 结局：improved 好转 / side 副作用 / ineff 无效 / noshow 爽约
 * 概率与具体处方（疗效评价、副作用、是否首选药、危险标记、药物类别）和患者（年龄、复杂度、自杀/自伤风险）挂钩。
 */
const { clamp } = require('./util');

const AE_RISK = {
  tca: 0.5, snri: 0.32, ssri: 0.24, sga_pa: 0.3, sga_multi: 0.32, benzo: 0.35,
  z: 0.18, mood: 0.3, gaba: 0.3, beta: 0.15, nri: 0.25, opioid: 0.3, mt: 0.3,
  sari: 0.28, antiaddict: 0.2, hormone: 0.15, ache: 0.12, nmda: 0.15,
};

function suicideRiskOf(f) {
  const s = f.snapshot || {};
  const txt = [s.risk, s.cc, s.hpi].filter(Boolean).join(' ');
  let r = 0;
  if (/自杀|轻生|自伤|自残|不想活|活着没意思|跳楼|了结|结束生命/.test(txt)) r += 0.6;
  if (/强烈|计划|准备|多次|绝望|命令性/.test(txt)) r += 0.25;
  return Math.min(1, r);
}

function revisitProbabilities(f) {
  const ev = f.eval || {};
  const sn = f.snapshot || {};
  const hasEval = Number.isFinite(Number(ev.overall));
  const overall = hasEval ? Number(ev.overall) : 3.5;
  const eff = hasEval ? Number(ev.eff) : 3.3;
  const danger = !!ev.danger;
  const adverseCount = Number(ev.adverseCount) || 0;
  const classes = Array.isArray(ev.classes) ? ev.classes : [];
  const firstLine = hasEval ? ev.firstLine !== false : true;
  const cx = Number(sn.cx) || 3;
  const age = Number(sn.age) || 35;

  // ① 副作用：按药物类别风险取最高，叠加警示、危险标记、年龄
  let sideP = 0.08;
  for (const c of classes) sideP = Math.max(sideP, (AE_RISK[c] || 0.15) * 0.55);
  sideP += adverseCount * 0.08 + (danger ? 0.2 : 0) + (age >= 65 ? 0.05 : 0) + (overall < 3 ? 0.08 : 0) - (overall >= 4.5 ? 0.05 : 0);
  sideP = clamp(sideP, 0.03, 0.65);

  // ② 无效：疗效分低、未命中首选、复杂病例、危险处方
  let ineffP = 0.12 + Math.max(0, 4 - eff) * 0.08 + (firstLine ? -0.04 : 0.12) + (cx >= 6 ? 0.05 : 0) + (danger ? 0.1 : 0) + (overall < 3 ? 0.08 : 0);
  ineffP = clamp(ineffP, 0.03, 0.55);

  // ③ 爽约：有自杀/自伤风险者显著提高；其中上次干预不足者最高
  const suicide = suicideRiskOf(f);
  const adequate = firstLine && overall >= 3.5 && !danger;
  let noshowP = 0.15;
  if (suicide > 0) {
    noshowP += 0.15 + suicide * 0.15;
    noshowP += adequate ? 0.05 : 0.25;
  }
  noshowP = clamp(noshowP, 0.05, 0.72);

  // ④ 好转：剩余概率；若被挤压到 <0.05 则按比例压缩其他三项
  let improvedP = 1 - sideP - ineffP - noshowP;
  if (improvedP < 0.05) {
    const excess = 0.05 - improvedP;
    const total = sideP + ineffP + noshowP || 1;
    sideP -= excess * (sideP / total);
    ineffP -= excess * (ineffP / total);
    noshowP -= excess * (noshowP / total);
    improvedP = 0.05;
  }
  return { improved: improvedP, side: sideP, ineff: ineffP, noshow: noshowP, suicide, adequate };
}

function rollRevisitOutcome(probs, rng) {
  const r = (rng || Math.random)();
  const items = [
    ['improved', probs.improved],
    ['side', probs.side],
    ['ineff', probs.ineff],
    ['noshow', probs.noshow],
  ];
  let acc = 0;
  for (const [name, p] of items) {
    acc += p;
    if (r < acc) return name;
  }
  return 'noshow';
}

function noshowReason(f, probs) {
  if (probs.suicide > 0) {
    return probs.adequate
      ? '患者今日未到诊（有自杀/自伤风险，已按方案干预，仍需电话随访与风险复核）'
      : '患者今日未到诊（有自杀/自伤倾向且上次干预不足，属高风险失访，建议立即主动随访）';
  }
  return '患者今日未到诊（未说明具体原因）';
}

module.exports = { revisitProbabilities, rollRevisitOutcome, noshowReason, suicideRiskOf };
