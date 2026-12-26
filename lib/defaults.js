/* 新局默认项目（量表/检查/处置）与 freshState；不依赖 HTTP 和持久化 */
const { rnd } = require('./util');
const { DRUGS, syncStock } = require('./drugs');

/* 开局自带的量表（可再付费引进目录外的量表） */
/* 医保甲乙丙分类：甲类报销系数 1.0、乙类 0.6、丙类 0（全额自费） */
const CLASS_FACTOR = { '甲': 1.0, '乙': 0.6, '丙': 0 };
const BASIC_SCALES = [
  { id: 'phq9', name: 'PHQ-9', cn: '患者健康问卷抑郁量表（9 项，自评）', desc: '抑郁症状 9 项，总分 0–27', max: 27, insClass: '甲', price: 6,
    bands: [[5, '无/极轻'], [10, '轻度'], [15, '中度'], [20, '中重度'], [27, '重度']] },
  { id: 'gad7', name: 'GAD-7', cn: '广泛性焦虑障碍量表（7 项，自评）', desc: '广泛性焦虑 7 项，总分 0–21', max: 21, insClass: '甲', price: 6,
    bands: [[5, '轻度'], [10, '中度'], [15, '中重度'], [21, '重度']] },
  { id: 'psqi', name: 'PSQI', cn: '匹兹堡睡眠质量指数（7 个成分）', desc: '睡眠质量 7 项，总分 0–21', max: 21, insClass: '乙', price: 8,
    bands: [[5, '睡眠尚可'], [10, '轻度受损'], [15, '中度受损'], [21, '重度受损']] },
  { id: 'audit', name: 'AUDIT', cn: '酒精使用障碍筛查量表（10 项）', desc: '饮酒风险 10 项，总分 0–40', max: 40, insClass: '乙', price: 8,
    bands: [[8, '低风险'], [16, '有害饮酒'], [20, '酒精依赖可能'], [40, '高度依赖']] },
];
/* 开局自带的检查项目（每次开检查按 price 收费；引进目录外项目更贵） */
const BASIC_TESTS = [
  { id: 'cbc', name: '血常规', cn: '全血细胞计数', desc: '贫血、感染、血小板', price: 12, insClass: '甲' },
  { id: 'tft', name: '甲状腺功能', cn: 'TSH / FT3 / FT4', desc: '排查甲亢/甲减', price: 30, insClass: '乙' },
  { id: 'ecg', name: '心电图', cn: '12 导联 ECG', desc: '心律、QT 间期', price: 18, insClass: '甲' },
  { id: 'lft', name: '肝功能', cn: 'ALT / AST / GGT', desc: '用药前肝功评估', price: 20, insClass: '乙' },
  { id: 'renal', name: '肾功能', cn: '肌酐 / 尿素 / eGFR', desc: '锂盐等用药前评估', price: 20, insClass: '乙' },
];
/* 处置/治疗项目（与药品、量表并列计费；诊金固定 10 cyen） */
const BASIC_SERVICES = [
  { id: 'cbt', name: '认知行为治疗', cn: 'CBT（30–40 分钟）', desc: '结构化心理治疗，一线心理干预', price: 8, insClass: '乙' },
  { id: 'psyedu', name: '心理教育', cn: '疾病与用药教育', desc: '告知诊断、疗程、副作用与复发征象', price: 3, insClass: '甲' },
  { id: 'family', name: '家庭治疗', cn: '家属参与会谈', desc: '改善家庭支持与沟通', price: 12, insClass: '丙' },
  { id: 'group', name: '团体治疗', cn: '团体心理治疗', desc: '病友支持与技能训练', price: 6, insClass: '乙' },
  { id: 'relax', name: '放松训练', cn: '呼吸/渐进性肌肉放松', desc: '焦虑、失眠辅助', price: 5, insClass: '乙' },
  { id: 'bio', name: '生物反馈', cn: 'HRV 生物反馈', desc: '焦虑与压力管理', price: 10, insClass: '丙' },
  { id: 'rtms', name: '经颅磁刺激', cn: 'rTMS（单次）', desc: '难治性抑郁物理治疗', price: 40, insClass: '丙' },
  { id: 'rehab', name: '工娱康复', cn: '工娱治疗', desc: '社会功能康复训练', price: 4, insClass: '乙' },
  { id: 'crisis', name: '危机干预', cn: '自杀风险评估与干预', desc: '高风险患者紧急处置', price: 15, insClass: '甲' },
];
function freshState() {
  const st = { day: 1, lastAutoSaveDay: 0, cash: 150, rep: 50, totalRx: 0, ratingSum: 0, ratingN: 0,
    generated: false,
    // 蓝天立：新游戏固定第 3 天出现一次；以后更新不自动重推（除非另行说明）
    flags: { lantianliRepushV1415: true, lantianliSpawned: false, lantianliDone: false, lantianliNextDay: 3 },
    bootId: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
    drugs: DRUGS.map((d) => ({ ...d, stock: 0, specs: d.specs.map((s) => ({ ...s })) })), patients: [], followups: [], queue: [],
    scales: BASIC_SCALES.map((s) => ({ ...s, owned: true, custom: false })),
    tests: BASIC_TESTS.map((t) => ({ ...t, owned: true, custom: false })),
    services: BASIC_SERVICES.map((s) => ({ ...s, owned: true, custom: false })),
    audit: { nextDay: 1 + Math.round(rnd(5, 20)), lastDay: 0, history: [] },
    complaints: [],
    log: [], stats: { rx: [], spend: 0, earn: 0, serviceUse: {} }, templates: [], sigCount: {}, started: Date.now() };
  // 开局赠送基础库存（默认规格各 6 盒）
  ['escitalopram', 'sertraline', 'fluoxetine', 'olanzapine', 'aripiprazole', 'quetiapine',
    'tandospirone', 'eszopiclone', 'valproate', 'lithium', 'lorazepam', 'diazepam', 'propranolol']
    .forEach((id) => { const d = st.drugs.find((x) => x.id === id); if (d) { d.specs[0].stock = 6; syncStock(d); } });
  // 中成药/饮片：各送 2 盒，方便开局试水（进价仅 30%，卖一盒毛利约 70%）
  ['wuling', 'suanzaoren', 'shuganjieyu'].forEach((id) => {
    const d = st.drugs.find((x) => x.id === id);
    if (d) { d.specs[0].stock = 2; syncStock(d); }
  });
  return st;
}

module.exports = { CLASS_FACTOR, BASIC_SCALES, BASIC_TESTS, BASIC_SERVICES, freshState };
