/* 医保与 DRG/DIP 费用拆分：纯函数，不依赖 HTTP/state/config */
const { round2 } = require('./util');
const { CLASS_FACTOR } = require('./defaults');

/* ------------------------------------------------------------- 卫健委稽查 */
/* 目录外判定：异常项目/特殊级/玩家引进药视为医保目录外 */
function isOutOfList(d) {
  if (!d) return false;
  if (d.cls === 'meme' || d.tier === '特殊') return true;
  if (d.cls === 'tcm' || d.cls === 'herb' || d.cls === 'doc') return true;   // 中成药 / 中药材 / 特殊批复
  return /引进/.test(String(d.note || ''));
}
/* 医保报销比例：职工 70%、居民 50%、学生 60%、自费 0；目录外药一律自费 */
function insRate(ins) {
  const s = String(ins || '');
  if (s.includes('职工')) return 0.7;
  if (s.includes('居民')) return 0.5;
  if (s.includes('学生')) return 0.6;
  return 0;
}
/* DRG/DIP 分组支付标准（旧单轨；保留供参考） */
const DRG_RULES = [
  [/精神分裂|精分/, 95], [/双相|躁狂/, 90], [/痴呆|认知/, 85],
  [/抑郁/, 70], [/强迫/, 70], [/焦虑|惊恐|GAD|社交/, 55],
  [/失眠|睡眠/, 40], [/酒精|依赖/, 65], [/谵妄/, 80],
];
/* DRG/DIP 双轨制：① 总金额标准（药费+处置+诊金）② 医保报销上限 = 总金额 × 患者报销比例 */
const DRG_TOTAL_RULES = [
  [/精神分裂|精分|分裂症/, 180], [/双相|躁狂|躁郁/, 170], [/痴呆|认知|阿尔茨海默/, 160],
  [/抑郁|心境恶劣/, 140], [/强迫/, 130], [/焦虑|惊恐|GAD|社交|恐惧/, 110],
  [/失眠|睡眠|入睡/, 80], [/酒精|依赖|戒酒/, 120], [/谵妄/, 140], [/进食|贪食|厌食/, 110], [/创伤|应激|PTSD/, 120],
];
function drgCap(dx) {
  for (const [re, cap] of DRG_RULES) if (re.test(String(dx || ''))) return cap;
  return 60;
}
function drgTotalCap(dx) {
  for (const [re, cap] of DRG_TOTAL_RULES) if (re.test(String(dx || ''))) return cap;
  return 120;
}
/* 药品甲乙丙分类：中成药/饮片/特殊批复/彩蛋按丙类；一线甲、二线乙、其余丙 */
function drugInsClass(d) {
  if (!d) return '丙';
  if (['tcm', 'herb', 'doc', 'meme'].includes(d.cls)) return '丙';
  if (d.tier === '一线') return '甲';
  if (d.tier === '二线') return '乙';
  return '丙';
}
/* 费用拆分：甲乙丙报销 + DRG/DIP 双轨（总金额、医保报销上限） */
function rxBreakdown(list, p, services) {
  const rate = insRate(p.econ?.ins);
  const items = list.map((it) => {
    const amount = round2(it.s.price * it.boxes);
    const cls = isOutOfList(it.d) ? '丙' : drugInsClass(it.d);
    const factor = CLASS_FACTOR[cls] || 0;
    const ins = round2(amount * rate * factor);
    return {
      id: it.d.id, name: it.d.name, spec: it.s.label, boxes: it.boxes, price: it.s.price,
      dose: it.dose, freq: it.freq, weeks: it.weeks, insClass: cls,
      amount, ins, selfpay: round2(amount - ins), covered: factor > 0,
      cost: round2(it.s.cost * it.boxes),
    };
  });
  const svcList = (services || []).map((s) => {
    const times = Math.max(1, Number(s.times) || 1);
    const amount = round2((Number(s.price) || 0) * times);
    const cls = s.insClass || '丙';
    const factor = CLASS_FACTOR[cls] || 0;
    return {
      id: s.id, name: s.name, cn: s.cn || '', price: Number(s.price) || 0,
      times, amount, insClass: cls, ins: round2(amount * rate * factor),
    };
  });
  const drugTotal = round2(items.reduce((a, x) => a + x.amount, 0));
  const serviceTotal = round2(svcList.reduce((a, x) => a + x.amount, 0));
  const drugCovered = round2(items.reduce((a, x) => a + x.ins, 0));
  const svcCovered = round2(svcList.reduce((a, x) => a + x.ins, 0));
  const consult = 10;                                            // 固定诊金 10 cyen（甲类，参与医保）
  const consultIns = round2(consult * rate);
  const coveredRaw = round2(drugCovered + svcCovered + consultIns);   // 按甲/乙/丙理论应报（含诊金甲类）
  const selfpay = round2(drugTotal + serviceTotal + consult - coveredRaw);
  const cost = round2(list.reduce((a, it) => a + it.s.cost * it.boxes, 0));
  const totalAmount = round2(drugTotal + serviceTotal + consult);
  // 总金额是否超过 DRG/DIP 分组总额标准（稽查重点）
  // 用诊断+主诉+现病史匹配分组，兼容 AI 生成的非标准诊断写法
  const totalCap = drgTotalCap([p.dx, p.cc, p.hpi].filter(Boolean).join(' '));
  const totalOver = round2(Math.max(0, totalAmount - totalCap));
  // 医保报销上限 = 总金额 × 该患者报销比例；超出部分由机构承担
  const insAllowed = round2(totalAmount * rate);
  const insPaid = round2(Math.min(coveredRaw, insAllowed));
  const insRejected = round2(Math.max(0, coveredRaw - insPaid));
  const income = round2(insPaid + selfpay);
  const profit = round2(income - cost);
  return {
    items, services: svcList, drugTotal, serviceTotal, covered: insPaid, coveredRaw,
    cap: totalCap, totalCap, totalAmount, totalOver, insAllowed, insPaid, insRejected,
    drgOver: totalOver, consultIns,
    selfpay, cost, consult, income, profit, insName: p.econ?.ins || '自费', rate,
  };
}

module.exports = { isOutOfList, insRate, DRG_RULES, DRG_TOTAL_RULES, drgCap, drgTotalCap, drugInsClass, rxBreakdown };
