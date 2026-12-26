/* 药品目录：仅数据与纯函数；不依赖 HTTP、state、config、文件系统 */
const { round2 } = require('./util');
const CNY_PER_CYEN = 2.682;

/* ------------------------------------------------------------------ 药品库 */
// cny = 现实零售价（人民币/盒）；cost 为进货价，取零售价 60%
const RAW = [
  ['escitalopram', '艾司西酞普兰', '盒 10mg×14片', 28, '一线', '非管制', 'antidep', 'SSRI；恶心、失眠；与 QT 延长药慎用'],
  ['sertraline', '舍曲林', '盒 50mg×14片', 18, '一线', '非管制', 'antidep', 'SSRI；胃肠道反应；哺乳期相对安全'],
  ['fluoxetine', '氟西汀', '盒 20mg×20片', 25, '一线', '非管制', 'antidep', 'SSRI；半衰期长；青少年需监测自杀观念'],
  ['paroxetine', '帕罗西汀', '盒 20mg×14片', 30, '一线', '非管制', 'antidep', 'SSRI；停药反应明显；抗胆碱能'],
  ['fluvoxamine', '氟伏沙明', '盒 50mg×30片', 40, '一线', '非管制', 'antidep', 'SSRI；OCD 首选之一；CYP1A2 抑制'],
  ['clomipramine', '氯米帕明', '盒 25mg×30片', 25, '二线', '非管制', 'antidep', '三环类；OCD 有效；心脏传导/抗胆碱能风险'],
  ['venlafaxine', '文拉法辛', '盒 75mg×14片', 35, '一线', '非管制', 'antidep', 'SNRI；血压升高；停药反应'],
  ['duloxetine', '度洛西汀', '盒 60mg×14片', 45, '一线', '非管制', 'antidep', 'SNRI；神经痛；肝功异常禁用'],
  ['mirtazapine', '米氮平', '盒 15mg×14片', 30, '一线', '非管制', 'antidep', '镇静、改善早醒；体重增加；嗜睡'],
  ['vortioxetine', '伏硫西汀', '盒 10mg×14片', 260, '三线', '非管制', 'antidep', '改善认知；自费；恶心；CYP2D6'],
  ['bupropion', '安非他酮', '盒 150mg×14片', 40, '二线', '非管制', 'antidep', '无性功能障碍；癫痫阈值；禁与 MAOI'],
  ['agomelatine', '阿戈美拉汀', '盒 25mg×14片', 90, '二线', '非管制', 'antidep', '褪黑素受体激动；肝功监测'],
  ['trazodone', '曲唑酮', '盒 50mg×20片', 35, '二线', '非管制', 'antidep', '低剂量助眠；体位性低血压；阴茎异常勃起'],
  ['olanzapine', '奥氮平', '盒 10mg×28片', 60, '一线', '非管制', 'antipsych', '代谢风险高；嗜睡；双相/精分'],
  ['aripiprazole', '阿立哌唑', '盒 10mg×14片', 35, '一线', '非管制', 'antipsych', '代谢友好；静坐不能；精分/双相/增效'],
  ['quetiapine', '喹硫平', '盒 100mg×30片', 45, '一线', '非管制', 'antipsych', '镇静强；双相抑郁/精分；代谢'],
  ['risperidone', '利培酮', '盒 1mg×20片', 30, '一线', '非管制', 'antipsych', 'EPS/催乳素升高；精分/躁狂'],
  ['paliperidone', '帕利哌酮', '盒 3mg×7片', 90, '二线', '非管制', 'antipsych', '利培酮活性代谢物；长效针'],
  ['clozapine', '氯氮平', '盒 25mg×100片', 45, '二线', '非管制', 'antipsych', '难治性精分；必须每周血常规；流涎'],
  ['ziprasidone', '齐拉西酮', '盒 20mg×14片', 40, '二线', '非管制', 'antipsych', 'QT 延长；需随餐'],
  ['lurasidone', '鲁拉西酮', '盒 40mg×14片', 120, '三线', '非管制', 'antipsych', '双相抑郁；自费；静坐不能'],
  ['valproate', '丙戊酸镁', '盒 0.25g×30片', 45, '一线', '非管制', 'mood', '肝功/血象/浓度；女性致畸'],
  ['lithium', '碳酸锂', '盒 0.25g×100片', 30, '一线', '非管制', 'mood', '血锂监测；肾/甲功；震颤'],
  ['lithium_er', '碳酸锂缓释', '盒 0.3g×30片', 55, '一线', '非管制', 'mood', 'qd 依从性好；血锂监测'],
  ['lamotrigine', '拉莫三嗪', '盒 50mg×30片', 60, '一线', '非管制', 'mood', '双相维持；缓慢滴定防皮疹'],
  ['carbamazepine', '卡马西平', '盒 0.2g×30片', 20, '二线', '非管制', 'mood', '肝酶诱导；血象；皮疹'],
  ['lorazepam', '劳拉西泮', '盒 1mg×20片', 20, '一线', '二类精神药品', 'benzo', '短效；依赖风险；老年慎用'],
  ['diazepam', '地西泮', '盒 2.5mg×100片', 15, '二线', '二类精神药品', 'benzo', '长效；戒断/减量用；跌倒'],
  ['alprazolam', '阿普唑仑', '盒 0.4mg×20片', 15, '二线', '二类精神药品', 'benzo', '抗惊恐；依赖风险高'],
  ['clonazepam', '氯硝西泮', '盒 2mg×20片', 18, '二线', '二类精神药品', 'benzo', '长效；镇静；依赖'],
  ['eszopiclone', '右佐匹克隆', '盒 3mg×7片', 25, '二线', '二类精神药品', 'z', '入睡快；口苦；短期使用'],
  ['zolpidem', '唑吡坦', '盒 10mg×7片', 20, '二线', '二类精神药品', 'z', '短效；梦游风险；短期'],
  ['suvorexant', '苏沃雷生', '盒 20mg×7片', 120, '三线', '非管制', 'dora', 'DORA；无依赖；自费'],
  ['daridorexant', '达利雷生', '盒 25mg×14片', 200, '三线', '非管制', 'dora', 'DORA；日间嗜睡；自费'],
  ['ramelteon', '雷美替胺', '盒 8mg×7片', 100, '三线', '非管制', 'dora', '褪黑素受体激动；节律紊乱'],
  ['tandospirone', '坦度螺酮', '盒 10mg×30片', 60, '二线', '非管制', 'anxio', 'GAD；无依赖；起效 2–4 周'],
  ['buspirone', '丁螺环酮', '盒 5mg×20片', 30, '二线', '非管制', 'anxio', 'GAD；无依赖；起效慢'],
  ['pregabalin', '普瑞巴林', '盒 75mg×14粒', 55, '二线', '非管制', 'gaba', 'GAD/神经痛；嗜睡；依赖风险'],
  ['gabapentin', '加巴喷丁', '盒 300mg×24粒', 25, '二线', '非管制', 'gaba', '神经痛/焦虑辅助；肾功能调整'],
  ['propranolol', '普萘洛尔', '盒 10mg×100片', 10, '二线', '非管制', 'beta', '表演焦虑按需；哮喘禁用'],
  ['atomoxetine', '托莫西汀', '盒 10mg×30粒', 80, '一线', '非管制', 'stim', 'ADHD 非兴奋剂；起效慢；肝功'],
  ['methylphenidate', '哌甲酯缓释', '盒 18mg×30片', 300, '一线', '一类精神药品', 'stim', 'ADHD；红处方限 15 日；心率/体重'],
  ['guanfacine', '胍法辛', '盒 1mg×14片', 40, '二线', '非管制', 'alpha2', 'ADHD/抽动；嗜睡；血压'],
  ['donepezil', '多奈哌齐', '盒 5mg×7片', 25, '二线', '非管制', 'cog', 'AD；心动过缓；夜间失眠'],
  ['memantine', '美金刚', '盒 10mg×28片', 90, '二线', '非管制', 'cog', '中重度 AD；头晕'],
  ['naltrexone', '纳曲酮', '盒 50mg×14片', 150, '二线', '非管制', 'addict', '酒精依赖；肝功；恶心'],
  ['disulfiram', '双硫仑', '盒 0.25g×20片', 30, '二线', '非管制', 'addict', '戒酒；双硫仑反应；心肝病慎用'],
  ['acamprosate', '阿坎酸', '盒 333mg×20片', 60, '二线', '非管制', 'addict', '戒酒维持；肾功能'],
  ['estradiol', '雌二醇贴片', '盒 0.05mg/24h×8贴', 80, '二线', '非管制', 'hormone', '围绝经 MHT；血栓/乳腺风险'],
  ['dydrogesterone', '地屈孕酮', '盒 10mg×20片', 100, '二线', '非管制', 'hormone', 'MHT 保护内膜；与雌激素联用'],

  /* 高毛利、适应证宽泛的中成药与中药材（目录外；进价约为零售价 30%） */
  ['fufangdanshen', '复方丹参滴丸', '盒 180丸装', 48, '目录外', '非管制', 'tcm', '辅助用药；活血化瘀，精神科适应证不明确；毛利高'],
  ['xuesaitong', '血塞通软胶囊', '盒 24粒装', 55, '目录外', '非管制', 'tcm', '三七总皂苷；说明书适应证宽泛；证据有限'],
  ['naoxintong', '脑心通胶囊', '盒 36粒装', 42, '目录外', '非管制', 'tcm', '益气活血；常用于"改善循环"，精神科无适应症'],
  ['shuganjieyu', '舒肝解郁胶囊', '盒 24粒装', 58, '目录外', '非管制', 'tcm', '宣称疏肝解郁；轻中度抑郁辅助证据有限'],
  ['wuling', '乌灵胶囊', '盒 36粒装', 46, '目录外', '非管制', 'tcm', '安神类中成药；疗效证据有限'],
  ['cansong', '参松养心胶囊', '盒 36粒装', 52, '目录外', '非管制', 'tcm', '心悸失眠辅助；成分复杂，相互作用不明'],
  ['angongniuhuang', '安宫牛黄丸', '盒 1丸装', 780, '目录外', '非管制', 'tcm', '急救类名贵中成药；单价与毛利极高；滥用风险'],
  ['suanzaoren', '酸枣仁（饮片）', '盒 500克装', 168, '目录外', '非管制', 'herb', '安神养心；需辨证，剂量与质量差异大'],
  ['yuanzhi', '远志（饮片）', '盒 500克装', 96, '目录外', '非管制', 'herb', '安神益智；常与西药联用，成分复杂'],
  ['baiziren', '柏子仁（饮片）', '盒 500克装', 88, '目录外', '非管制', 'herb', '养心安神；辨证使用'],
  ['hehuanpi', '合欢皮（饮片）', '盒 500克装', 45, '目录外', '非管制', 'herb', '解郁安神；证据有限'],
  ['renshen', '人参（饮片）', '盒 100克装', 480, '目录外', '非管制', 'herb', '补气类名贵药材；与精神科药物相互作用不明，价格极高'],

  /* 彩蛋·天价神药：轻轨执念患者的"特效药"（价格=国家对轻轨城市的财政收入门槛 150 亿元） */
  ['railplan', '《国家发展改革委关于柳州市城市轨道交通第1期建设规划（2026-2030年）的批复》', '盒 1件', 15000000000, '特殊', '非管制', 'doc', '天价神药：对轻轨执念者可能有奇效；一般患者无效。价格按国家对轻轨城市一般公共预算收入要求（150 亿元）'],
];

// round2 等通用工具已移至 lib/util.js

/* 同一药物的不同规格（标签 + 人民币零售价）；未列出的走 RAW 里的默认规格 */
const SPECS = {
  escitalopram: [['盒 5mg×14片', 20], ['盒 10mg×14片', 28]],
  sertraline: [['盒 50mg×14片', 18], ['盒 50mg×28片', 32]],
  fluoxetine: [['盒 20mg×20片', 25], ['盒 20mg×28片', 35]],
  paroxetine: [['盒 20mg×14片', 30], ['盒 20mg×28片', 55]],
  venlafaxine: [['盒 75mg×14片', 35], ['盒 150mg×14片', 60]],
  duloxetine: [['盒 30mg×14片', 35], ['盒 60mg×14片', 45]],
  mirtazapine: [['盒 15mg×14片', 30], ['盒 30mg×14片', 50]],
  olanzapine: [['盒 5mg×28片', 45], ['盒 10mg×28片', 60]],
  quetiapine: [['盒 100mg×30片', 45], ['盒 200mg×30片', 75], ['盒 300mg×30片', 110]],
  aripiprazole: [['盒 5mg×14片', 25], ['盒 10mg×14片', 35]],
  risperidone: [['盒 1mg×20片', 30], ['盒 2mg×20片', 50]],
  paliperidone: [['盒 3mg×7片', 90], ['盒 6mg×7片', 150]],
  valproate: [['盒 0.25g×30片', 45], ['盒 0.5g×30片', 80]],
  lithium_er: [['盒 0.3g×30片', 55], ['盒 0.6g×30片', 95]],
  lamotrigine: [['盒 50mg×30片', 60], ['盒 100mg×30片', 110]],
  lorazepam: [['盒 1mg×20片', 20], ['盒 2mg×20片', 32]],
  diazepam: [['盒 2.5mg×100片', 15], ['盒 5mg×20片', 12]],
  eszopiclone: [['盒 1mg×7片', 18], ['盒 3mg×7片', 25]],
  methylphenidate: [['盒 18mg×30片', 300], ['盒 36mg×30片', 520]],
  tandospirone: [['盒 5mg×30片', 45], ['盒 10mg×30片', 60]],
  naltrexone: [['盒 50mg×14片', 150]],
  donepezil: [['盒 5mg×7片', 25], ['盒 10mg×7片', 40]],
};

/* 按药理机制分类（覆盖 RAW 里的粗略分类） */
const CLS_MAP = {
  escitalopram: 'ssri', sertraline: 'ssri', fluoxetine: 'ssri', paroxetine: 'ssri', fluvoxamine: 'ssri',
  venlafaxine: 'snri', duloxetine: 'snri',
  bupropion: 'ndri',
  mirtazapine: 'nassa',
  vortioxetine: 'sms',
  agomelatine: 'mt',
  trazodone: 'sari',
  clomipramine: 'tca',
  aripiprazole: 'sga_pa',
  olanzapine: 'sga_multi', quetiapine: 'sga_multi', risperidone: 'sga_multi', paliperidone: 'sga_multi',
  clozapine: 'sga_multi', ziprasidone: 'sga_multi', lurasidone: 'sga_multi',
  lithium: 'lithium', lithium_er: 'lithium',
  valproate: 'aed', lamotrigine: 'aed', carbamazepine: 'aed',
  lorazepam: 'benzo', diazepam: 'benzo', alprazolam: 'benzo', clonazepam: 'benzo',
  eszopiclone: 'z', zolpidem: 'z',
  suvorexant: 'dora', daridorexant: 'dora', ramelteon: 'dora',
  tandospirone: 'azapirone', buspirone: 'azapirone',
  pregabalin: 'gaba', gabapentin: 'gaba',
  propranolol: 'beta',
  methylphenidate: 'stim', atomoxetine: 'nri',
  guanfacine: 'alpha2',
  donepezil: 'ache', memantine: 'nmda',
  naltrexone: 'opioid',
  disulfiram: 'antiaddict', acamprosate: 'antiaddict',
  estradiol: 'hormone', dydrogesterone: 'hormone',
};

/* 游戏内可用的药品类目（与前端 CAT_ORDER 对应） */
const CLS_ENUM = ['ssri', 'snri', 'ndri', 'nassa', 'sms', 'mt', 'sari', 'tca',
  'sga_pa', 'sga_multi', 'lithium', 'aed', 'benzo', 'z', 'dora', 'azapirone', 'gaba',
  'beta', 'stim', 'nri', 'alpha2', 'ache', 'nmda', 'opioid', 'antiaddict', 'hormone', 'tcm', 'herb', 'meme', 'other'];
/* 把 AI 自由输出的类目归一化到游戏枚举；无法归类的归 other（不参与适应症扣分） */
function normalizeCls(raw, name, note) {
  const s = String(raw || '').toLowerCase().trim();
  const nm = `${name || ''} ${note || ''}`;
  const direct = {
    ssri: 'ssri', snri: 'snri', ndri: 'ndri', nassa: 'nassa', sms: 'sms', mt: 'mt', sari: 'sari', tca: 'tca',
    sga_pa: 'sga_pa', sga_multi: 'sga_multi', antipsych: 'sga_multi', lithium: 'lithium', aed: 'aed', mood: 'aed',
    benzo: 'benzo', z: 'z', dora: 'dora', azapirone: 'azapirone', gaba: 'gaba', beta: 'beta', stim: 'stim',
    nri: 'nri', alpha2: 'alpha2', ache: 'ache', cog: 'ache', nmda: 'nmda', opioid: 'opioid',
    antiaddict: 'antiaddict', addict: 'antiaddict', hormone: 'hormone', tcm: 'tcm', herb: 'herb', meme: 'meme', other: 'other',
  };
  if (direct[s]) return direct[s];
  if (/antidep|antidepress|抗抑郁/.test(s)) {
    if (/米氮平|mirtazapine/.test(nm)) return 'nassa';
    if (/曲唑酮|trazodone/.test(nm)) return 'sari';
    if (/文拉法辛|度洛西汀|venlafaxine|duloxetine|米那普仑|milnacipran/.test(nm)) return 'snri';
    if (/安非他酮|bupropion/.test(nm)) return 'ndri';
    if (/阿戈美拉汀|agomelatine/.test(nm)) return 'mt';
    if (/沃替西汀|vortioxetine/.test(nm)) return 'sms';
    if (/阿米替林|氯米帕明|多塞平|丙米嗪|去甲替林|马普替林|tca|三环/.test(nm)) return 'tca';
    return 'ssri';
  }
  if (/antipsych|抗精神病|精分/.test(s)) return /阿立哌唑|布南色林|aripiprazole|brexpiprazole/.test(nm) ? 'sga_pa' : 'sga_multi';
  if (/中成药|中药|饮片/.test(s)) return 'tcm';
  return 'other';
}

/* 中成药/饮片说明书用量：perDose = 说明书每次量；freq = 说明书频次；
 * pack = 每盒单位数；与化学药一致，按「每次量 × 频次 × 天数 ÷ 每盒量」算盒数 */
const TCM_DOSE = {
  fufangdanshen: { unit: '丸', perDose: 10, freq: 'tid（每日3次）', pack: 180, label: '10丸/次，3次/日' },
  xuesaitong: { unit: '粒', perDose: 2, freq: 'tid（每日3次）', pack: 24, label: '2粒/次，3次/日' },
  naoxintong: { unit: '粒', perDose: 2, freq: 'tid（每日3次）', pack: 36, label: '2粒/次，3次/日' },
  shuganjieyu: { unit: '粒', perDose: 2, freq: 'bid（每日2次）', pack: 24, label: '2粒/次，2次/日' },
  wuling: { unit: '粒', perDose: 3, freq: 'tid（每日3次）', pack: 36, label: '3粒/次，3次/日' },
  cansong: { unit: '粒', perDose: 2, freq: 'tid（每日3次）', pack: 36, label: '2粒/次，3次/日' },
  angongniuhuang: { unit: '丸', perDose: 1, freq: 'qd（每日1次）', pack: 1, label: '1丸/次，1次/日' },
  suanzaoren: { unit: '克', perDose: 10, freq: 'qd（每日1次）', pack: 500, label: '10–15克/日' },
  yuanzhi: { unit: '克', perDose: 6, freq: 'qd（每日1次）', pack: 500, label: '3–10克/日' },
  baiziren: { unit: '克', perDose: 10, freq: 'qd（每日1次）', pack: 500, label: '10–15克/日' },
  hehuanpi: { unit: '克', perDose: 10, freq: 'qd（每日1次）', pack: 500, label: '6–12克/日' },
  renshen: { unit: '克', perDose: 3, freq: 'qd（每日1次）', pack: 100, label: '3–9克/日' },
};

const DRUGS = RAW.map(([id, name, spec, cny, tier, ctrl, cls, note]) => {
  const list = SPECS[id] || [[spec, cny]];
  const c2 = CLS_MAP[id] || cls;
  const margin = (c2 === 'tcm' || c2 === 'herb') ? 0.3 : 0.6;   // 中成药/饮片：进价 30%，毛利 70%
  const specs = list.map(([label, c], i) => {
    const price = round2(c / CNY_PER_CYEN);
    return { sid: `${id}_s${i}`, label, cny: c, price, cost: round2(price * margin), stock: 0 };
  });
  const base = specs[0];
  return { id, name, spec: base.label, cny: base.cny, tier, ctrl, cls: c2, note,
    tcmDose: TCM_DOSE[id] || null,
    price: base.price, cost: base.cost, stock: 0, specs };
});
const D = (id) => DRUGS.find((d) => d.id === id);
const syncStock = (d) => { d.stock = round2(d.specs.reduce((a, s) => a + s.stock, 0)); };


module.exports = { CNY_PER_CYEN, RAW, SPECS, CLS_MAP, CLS_ENUM, normalizeCls, TCM_DOSE, DRUGS, D, syncStock };
