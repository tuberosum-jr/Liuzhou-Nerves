/**
 * Liuzhou Nerves · 精神科门诊经营游戏 —— 后端
 * 零依赖：只用 Node 内置模块。
 * 货币：1 cyen = 2.682 CNY（现实中的人民币药价 ÷ 2.682 = cyen 零售价）
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { round2, rnd, pick, versionCompare } = require('./lib/util');
const { revisitProbabilities, rollRevisitOutcome, noshowReason } = require('./lib/revisit');
const {
  EDITION, VERSION, BASE_VERSION, RELEASE_TAG_PREFIX, PSYCHIATRY_ID,
  listPresets, findPreset, psychiatryDepartment, normalizeDeptName, buildStarterPrompt,
} = require('./lib/departments');

const PORT = Number(process.env.PORT) || 7788;
const HOST = process.env.LN_HOST || '0.0.0.0';
// 浏览器侧前缀（网站反向代理场景由 web-server.js 通过 LN_BASE_PATH 传入；本机运行固定为 /）
const BROWSER_BASE = (() => {
  let b = String(process.env.LN_BASE_PATH || '/');
  if (!b.startsWith('/')) b = '/' + b;
  if (!b.endsWith('/')) b += '/';
  return b;
})();
const DIR = __dirname;
const PUB = path.join(DIR, 'public');
/* 存档、配置、槽位放在用户 AppData（或网站模式指定的 LN_DATA_DIR）；
 * AppData 不可写时回退到游戏目录（仅桌面本地模式）。 */
const ROAMING = process.env.APPDATA || (process.platform === 'win32'
  ? path.join(process.env.USERPROFILE || os.homedir(), 'AppData', 'Roaming')
  : path.join(os.homedir(), '.config'));
const IS_WEB_SESSION = !!process.env.LN_DATA_DIR;
let DATA_DIR = IS_WEB_SESSION ? path.resolve(process.env.LN_DATA_DIR) : path.join(ROAMING, 'LiuzhouNerves');
let dataWritable = false;
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const probe = path.join(DATA_DIR, '.write-test');
  fs.writeFileSync(probe, 'ok');
  fs.unlinkSync(probe);
  dataWritable = true;
} catch (e) { dataWritable = false; }
if (!dataWritable) {
  if (IS_WEB_SESSION) { console.error('LN_DATA_DIR 不可写：' + DATA_DIR); process.exit(1); }
  DATA_DIR = DIR;
}
const SAVE = path.join(DATA_DIR, 'save.json');
const CFG = path.join(DATA_DIR, 'config.json');
const SAVES_DIR = path.join(DATA_DIR, 'saves');
try { fs.mkdirSync(SAVES_DIR, { recursive: true }); } catch (e) {}
// 旧版存档迁移（仅桌面本地模式；网站会话绝不导入宿主目录的存档/API Key）
if (dataWritable && !IS_WEB_SESSION) {
  [['save.json', SAVE], ['config.json', CFG]].forEach(([name, dest]) => {
    const legacy = path.join(DIR, name);
    try { if (!fs.existsSync(dest) && fs.existsSync(legacy)) fs.copyFileSync(legacy, dest); } catch (e) {}
  });
}
const SLOT_COUNT = 6;
const slotPath = (n) => path.join(SAVES_DIR, `slot${Math.max(1, Math.min(SLOT_COUNT, Number(n) || 1))}.json`);
const readSlot = (n) => { try { return JSON.parse(fs.readFileSync(slotPath(n), 'utf8')); } catch (e) { return null; } };
const TESTKEY_FILE = path.join(IS_WEB_SESSION ? DATA_DIR : DIR, 'testkey.txt');
const CNY_PER_CYEN = 2.682;
const APP_VERSION = 'V0.0.7-alpha-1327';
const VER_NAME = 'Rotary Tiller';

/* 测试密钥 v2：<前缀>#<base64url(密文)>.<base64url(HMAC-8)>
 * - 密钥流由「前缀 + 内部密文」派生：改前缀 → 解错 + HMAC 校验失败
 * - HMAC 覆盖「前缀#密文」：改前缀/密文任何一位都会校验失败
 * - 仍是本机混淆+完整性校验，不是真正的机密性保护
 */
const crypto = require('crypto');
const TEST_SECRET = 'LiuzhouNerves::test-key::v2::2026';
const b64u = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function testStream(prefix, len) {
  const out = Buffer.alloc(len);
  let seed = crypto.createHash('sha256').update(prefix + '|' + TEST_SECRET).digest();
  let off = 0;
  while (off < len) {
    for (let i = 0; i < seed.length && off < len; i++, off++) out[off] = seed[i];
    seed = crypto.createHash('sha256').update(seed).digest();
  }
  return out;
}
function decodeTestKey(s) {
  const str = String(s || '').trim();
  if (!str) return null;
  const hash = str.indexOf('#');
  if (hash < 0) return null;
  const prefix = str.slice(0, hash);
  const rest = str.slice(hash + 1);
  const dot = rest.lastIndexOf('.');
  if (!prefix || dot < 0) return null;
  const body = rest.slice(0, dot);
  const macPart = rest.slice(dot + 1);
  try {
    const want = crypto.createHmac('sha256', TEST_SECRET).update(prefix + '#' + body).digest().slice(0, 8);
    const got = unb64u(macPart);
    if (got.length !== 8 || !crypto.timingSafeEqual(got, want)) return null;
    const enc = unb64u(body);
    if (!enc.length) return null;
    const stream = testStream(prefix, enc.length);
    const dec = Buffer.alloc(enc.length);
    for (let i = 0; i < enc.length; i++) dec[i] = enc[i] ^ stream[i];
    const out = dec.toString('utf8');
    if (!/^[\x20-\x7e]+$/.test(out)) return null;
    return out;
  } catch (e) { return null; }
}
let testKey = null;
try {
  const t = fs.readFileSync(TESTKEY_FILE, 'utf8');
  testKey = decodeTestKey(t.split(/\r?\n/)[0]);
} catch (e) { testKey = null; }
// 可选：不写文件，改用环境变量 LN_TESTKEY=<测试密钥> 提供
if (!testKey && process.env.LN_TESTKEY) testKey = decodeTestKey(process.env.LN_TESTKEY);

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

/* --------------------------------------------------------------- 病例模板 */
// cx: 复杂度（3 普通 / 6 复杂）；fl: 首选药；self: 自费承受（低/中低/中/中高/高）
const T = [
  { dx: '抑郁障碍（中度）', sex: '女', age: [24, 55], jobs: ['教师', '会计', '文员', '护士'],
    cc: ['情绪低落、兴趣减退 {m} 个月', '心情差、提不起劲 {m} 个月'],
    hpi: ['早醒、食欲下降、注意力差，体重减轻 2kg', '工作压力大，情绪低、乏力，休息日稍好'],
    pmh: ['甲功正常；未服精神科药；无躁狂史'], exam: '血压 122/80、心率 78', scale: 'PHQ-9 = 15',
    labs: '甲功正常、血常规正常', risk: '无自杀观念', cx: 3,
    econ: { ins: '职工医保', inc: [7000, 12000], self: '中' }, fl: ['escitalopram', 'sertraline', 'fluoxetine', 'venlafaxine'] },
  { dx: '抑郁障碍伴失眠', sex: '女', age: [28, 50], jobs: ['编辑', '设计师', '护士'],
    cc: ['情绪低落伴失眠 {m} 个月'], hpi: ['入睡困难、早醒（约 4–5 点）、日间疲惫'], pmh: ['甲功正常；未服药'],
    exam: '血压 110/70、心率 76', scale: 'PHQ-9 = 15、PSQI = 11', labs: '甲功正常', risk: '无自杀观念', cx: 3,
    econ: { ins: '职工医保', inc: [8000, 12000], self: '中' }, fl: ['escitalopram', 'mirtazapine', 'sertraline'] },
  { dx: '难治性抑郁（TRD）', sex: '男', age: [30, 50], jobs: ['程序员', '工程师'],
    cc: ['情绪低落 {m} 年，多种药物无效'], hpi: ['2 种 SSRI 足量足疗程无效；现仍感低落、兴趣减退'],
    pmh: ['无躁狂史；甲功/肝功正常'], exam: '血压 120/80、心率 80', scale: 'HAMD-17 = 19', labs: '肝功/甲功正常',
    risk: '无自杀观念', cx: 6, econ: { ins: '职工医保', inc: [12000, 25000], self: '中高' },
    fl: ['vortioxetine', 'bupropion', 'aripiprazole'] },
  { dx: '双相 II 型障碍，抑郁发作', sex: '女', age: [22, 55], jobs: ['设计师', '教师', '研究生'],
    cc: ['情绪低落 {m} 个月，既往有轻躁'], hpi: ['抑郁为主，偶有 3–4 天话多、精力旺'],
    pmh: ['无自杀；甲功正常；未服药'], exam: '血压 118/76、心率 80', scale: 'HAMD-17 = 15', labs: '甲功正常',
    risk: '需监测转躁', cx: 6, econ: { ins: '职工医保', inc: [8000, 15000], self: '中' },
    fl: ['quetiapine', 'olanzapine', 'lamotrigine'] },
  { dx: '双相 I 型障碍，躁狂发作', sex: '男', age: [24, 50], jobs: ['个体户', '主播', '销售'],
    cc: ['话多、易怒、睡眠减少 {d} 天'], hpi: ['精力旺、冲动消费、夜不睡；无精神病性症状'],
    pmh: ['双相史，曾自行停药；肝功/肾功正常'], exam: '血压 138/86、心率 96', scale: 'YMRS = 22', labs: '肝功/肾功正常',
    risk: '冲动消费；需防伤人', cx: 6, econ: { ins: '居民医保', inc: [6000, 20000], self: '中' },
    fl: ['valproate', 'lithium_er', 'quetiapine', 'olanzapine'] },
  { dx: '双相 I 型障碍，维持期', sex: '女', age: [40, 65], jobs: ['退休', '公务员'],
    cc: ['双相维持期开药'], hpi: ['情绪平稳 1–3 年，无抑郁无躁狂'], pmh: ['肝功/血象正常'],
    exam: '血压 118/76', scale: '血药浓度达标', labs: '肝功/血象/肾功正常', risk: '无', cx: 3,
    econ: { ins: '职工医保', inc: [4000, 9000], self: '中低' }, fl: ['valproate', 'lithium_er', 'lamotrigine'] },
  { dx: '精神分裂症（首次发作）', sex: '男', age: [18, 30], jobs: ['学生', '工人', '研究生'],
    cc: ['幻听、疑心 {m} 个月'], hpi: ['听到议论/命令声、关系妄想、失眠、自语；无冲动'],
    pmh: ['无物质使用；肝功未查'], exam: '血压 120/75、心率 84', scale: 'PANSS 阳性症状明显', labs: '肝功/血常规/心电图待查',
    risk: '需家属教育', cx: 6, econ: { ins: '居民医保', inc: [2000, 6000], self: '低' },
    fl: ['aripiprazole', 'olanzapine', 'risperidone'] },
  { dx: '精神分裂症（维持期）', sex: '男', age: [40, 65], jobs: ['工人', '退休', '外卖员'],
    cc: ['精神分裂症维持期开药'], hpi: ['多年病史，现药稳定，无幻觉'], pmh: ['肝功/血常规正常'],
    exam: '血压 120/78', scale: 'PANSS 稳定', labs: '肝功/血常规正常', risk: '无', cx: 3,
    econ: { ins: '居民医保', inc: [4000, 8000], self: '中低' }, fl: ['aripiprazole', 'olanzapine', 'paliperidone'] },
  { dx: '难治性精神分裂症（TRS）', sex: '男', age: [30, 55], jobs: ['工人'],
    cc: ['幻听、行为紊乱 {y} 年，多种药物效果差'], hpi: ['奥氮平、利培酮、阿立哌唑足量足疗程仍有幻听；功能衰退'],
    pmh: ['无癫痫；血常规未查'], exam: '血压 126/82', scale: 'PANSS 高分', labs: '血常规/心电图待查',
    risk: '需每周血常规（氯氮平）', cx: 6, econ: { ins: '居民医保', inc: [3000, 6000], self: '低' },
    fl: ['clozapine'] },
  { dx: '广泛性焦虑障碍', sex: '女', age: [25, 60], jobs: ['教师', '客服', '会计', '退休'],
    cc: ['紧张、担心 {m} 年'], hpi: ['过度担心、肌肉紧绷、入睡困难、易疲劳；无抑郁发作'],
    pmh: ['甲功正常；咖啡 3 杯/天'], exam: '血压 118/76、心率 90', scale: 'GAD-7 = 14', labs: '甲功正常',
    risk: '无', cx: 3, econ: { ins: '职工医保', inc: [6000, 12000], self: '中低' },
    fl: ['escitalopram', 'sertraline', 'tandospirone', 'venlafaxine', 'pregabalin'] },
  { dx: '惊恐障碍', sex: '女', age: [22, 45], jobs: ['教师', '护士', '销售'],
    cc: ['反复突发心悸、濒死感 {m} 年'], hpi: ['发作 10 分钟达高峰，急诊心电图正常；回避地铁/独处'],
    pmh: ['甲功正常；未服药'], exam: '血压 112/70、心率 96', scale: 'PDSS = 14', labs: '心电图正常、甲功正常',
    risk: '无', cx: 3, econ: { ins: '职工医保', inc: [7000, 12000], self: '中低' },
    fl: ['escitalopram', 'sertraline', 'paroxetine'] },
  { dx: '社交焦虑障碍', sex: '女', age: [18, 35], jobs: ['学生', '会计', '研究生'],
    cc: ['害怕社交、回避发言 {y} 年'], hpi: ['怕被评价、回避聚餐/发言；独处正常；无抑郁'],
    pmh: ['未服药；心电图正常'], exam: '血压 110/70', scale: 'LSAS = 55', labs: '心电图正常',
    risk: '无', cx: 3, econ: { ins: '学生医保', inc: [1500, 8000], self: '低' },
    fl: ['sertraline', 'escitalopram', 'paroxetine'] },
  { dx: '强迫症', sex: '女', age: [20, 50], jobs: ['会计', '教师', '程序员'],
    cc: ['反复检查/洗涤 {y} 年'], hpi: ['反复检查门锁、洗手至皲裂；自知过分但控制不住'],
    pmh: ['无抑郁；肝功正常'], exam: '血压 118/76', scale: 'Y-BOCS = 24', labs: '肝功/心电图正常',
    risk: '无', cx: 6, econ: { ins: '职工医保', inc: [7000, 12000], self: '中低' },
    fl: ['sertraline', 'fluoxetine', 'fluvoxamine', 'clomipramine'] },
  { dx: '创伤后应激障碍（PTSD）', sex: '男', age: [25, 50], jobs: ['司机', '工人'],
    cc: ['创伤后闪回、噩梦 {m} 个月'], hpi: ['事故后反复闪回、噩梦、回避相关场景；PHQ-9 12'],
    pmh: ['无自杀；未服药'], exam: '血压 124/80', scale: 'PCL-5 阳性', labs: '常规正常',
    risk: '需心理治疗配合', cx: 6, econ: { ins: '职工医保', inc: [6000, 12000], self: '中低' },
    fl: ['sertraline', 'paroxetine'] },
  { dx: '慢性失眠障碍', sex: '女', age: [30, 70], jobs: ['护士', '会计', '退休'],
    cc: ['入睡困难 {m} 个月'], hpi: ['入睡 60–90 分钟、易醒、日间疲惫；无抑郁焦虑发作'],
    pmh: ['咖啡 2 杯/天；无打鼾'], exam: '血压 112/72', scale: 'PSQI = 13', labs: '常规正常',
    risk: '老年防跌倒', cx: 3, econ: { ins: '职工医保', inc: [5000, 9000], self: '中低' },
    fl: ['eszopiclone', 'zolpidem', 'suvorexant', 'daridorexant', 'ramelteon'] },
  { dx: '酒精依赖（维持期）', sex: '男', age: [30, 60], jobs: ['销售', '厨师', '个体户'],
    cc: ['饮酒 {y} 年，想戒'], hpi: ['白酒约 3–4 两/天；停酒手抖、心慌；无幻觉抽搐'],
    pmh: ['ALT 轻度升高；无癫痫'], exam: '血压 140/88、心率 100', scale: 'AUDIT = 22', labs: 'ALT 60、GGT 偏高',
    risk: '戒断风险；肝功', cx: 6, econ: { ins: '居民医保', inc: [6000, 15000], self: '中低' },
    fl: ['naltrexone', 'acamprosate', 'disulfiram'] },
  { dx: '酒精依赖伴戒断', sex: '男', age: [35, 60], jobs: ['工人', '司机'],
    cc: ['停酒 {d} 天，手抖、出汗、心慌'], hpi: ['长期大量饮酒；停酒后戒断症状；无幻觉抽搐'],
    pmh: ['ALT 升高；无癫痫'], exam: '血压 148/92、心率 102', scale: 'CIWA-Ar 轻中度', labs: 'ALT 78、血钾偏低',
    risk: '戒断抽搐风险', cx: 6, econ: { ins: '居民医保', inc: [5000, 10000], self: '低' },
    fl: ['diazepam', 'lorazepam', 'clonazepam'] },
  { dx: '成人 ADHD', sex: '男', age: [18, 38], jobs: ['程序员', '学生', '销售'],
    cc: ['注意力差、拖延 {y} 年'], hpi: ['考试挂科/工作拖延；冲动消费；睡眠差'],
    pmh: ['托莫西汀可能无效；无高血压'], exam: '血压 122/78、心率 88', scale: 'ASRS 阳性', labs: '心电图正常、肝功正常',
    risk: '管制药依从性；滥用风险', cx: 6, econ: { ins: '职工医保', inc: [5000, 20000], self: '中' },
    fl: ['methylphenidate', 'atomoxetine', 'guanfacine'] },
  { dx: '抽动障碍（Tourette）', sex: '男', age: [10, 30], jobs: ['学生', '程序员'],
    cc: ['眨眼、清嗓、耸肩 {y} 年'], hpi: ['抽动每日多次，影响课堂/工作；无 ADHD、无强迫'],
    pmh: ['无抽搐史；肝功正常'], exam: '心率 84', scale: 'YGTSS 中度', labs: '常规正常',
    risk: '儿童：家长教育', cx: 6, econ: { ins: '居民医保', inc: [3000, 12000], self: '低' },
    fl: ['guanfacine', 'aripiprazole'] },
  { dx: '痴呆伴精神行为症状（BPSD）', sex: '男', age: [70, 90], jobs: ['退休'],
    cc: ['夜间游走、躁动 {m} 个月'], hpi: ['血管性痴呆；夜间游走、易激惹；无感染'],
    pmh: ['高血压；认知下降 2 年'], exam: '血压 136/80', scale: 'NPI 阳性', labs: '常规正常',
    risk: '跌倒；避免长期抗精神病药', cx: 6, econ: { ins: '职工医保', inc: [3500, 6000], self: '中低' },
    fl: ['quetiapine', 'risperidone'] },
  { dx: '神经性贪食症', sex: '女', age: [18, 32], jobs: ['学生', '健身教练'],
    cc: ['暴食后催吐 {y} 年'], hpi: ['每周 3–4 次暴食催吐；体重正常；电解质未查'],
    pmh: ['无抑郁；心电未查'], exam: '血压 108/68、心率 92', scale: 'EDE-Q 阳性', labs: '血钾待查',
    risk: '低钾/心律失常', cx: 6, econ: { ins: '职工医保', inc: [2000, 9000], self: '中低' },
    fl: ['fluoxetine'] },
  { dx: '产后抑郁障碍', sex: '女', age: [25, 40], jobs: ['教师', '职员'],
    cc: ['产后 {m} 个月情绪低落'], hpi: ['EPDS 升高；对婴儿淡漠、失眠；纯母乳喂养'],
    pmh: ['无精神病史；产科复查正常'], exam: '血压 116/74', scale: 'EPDS = 14', labs: '血常规正常',
    risk: '婴儿安全；哺乳期用药', cx: 6, econ: { ins: '职工医保', inc: [6000, 10000], self: '中低' },
    fl: ['sertraline', 'escitalopram'] },
  { dx: '妊娠期抑郁障碍', sex: '女', age: [25, 40], jobs: ['教师', '职员'],
    cc: ['妊娠 {m} 周，情绪低落'], hpi: ['孕中期情绪低、易哭、失眠；产科检查正常'],
    pmh: ['无精神病史'], exam: '血压 110/70', scale: 'PHQ-9 = 13', labs: '产科检查正常',
    risk: '孕期用药需产科协作', cx: 6, econ: { ins: '职工医保', inc: [6000, 12000], self: '中低' },
    fl: ['sertraline', 'escitalopram'] },
  { dx: '老年谵妄', sex: '男', age: [70, 90], jobs: ['退休'],
    cc: ['术后/感染后夜间躁动、说胡话 {d} 天'], hpi: ['注意力波动、视幻觉；可能感染/电解质紊乱'],
    pmh: ['轻度认知下降；高血压'], exam: '体温 37.8℃、血钠 133', scale: 'CAM 阳性', labs: '血钠 133、CRP 升高',
    risk: '避免苯二氮；查因优先', cx: 6, econ: { ins: '职工医保', inc: [3500, 6000], self: '中低' },
    fl: ['quetiapine', 'olanzapine'] },
  { dx: '苯二氮䓬类依赖', sex: '女', age: [45, 75], jobs: ['退休', '教师'],
    cc: ['长期服地西泮 {y} 年，想减停'], hpi: ['长期失眠用地西泮，多次自行减量失败'],
    pmh: ['无癫痫；肝功正常'], exam: '血压 128/80', scale: 'CIWA-B 轻度', labs: '常规正常',
    risk: '禁止骤停；缓慢减量', cx: 6, econ: { ins: '职工医保', inc: [4000, 9000], self: '中低' },
    fl: ['diazepam', 'lorazepam'] },
  /* ---------------- 柳州彩蛋病例（轻轨 / 螺蛳粉 / 江景） ---------------- */
  { dx: '慢性失眠障碍（长期围挡环境影响）', egg: true, sex: '女', age: [38, 62], jobs: ['退休', '会计', '教师'],
    cc: ['楼下轻轨围挡五年没动静，出门绕路、夜里没灯，睡不着 {m} 个月'],
    hpi: ['柳北区轻轨 1 号线停工后围挡长期占道，出行要绕一大圈；工地无人管理、积水孳生蚊虫，夜间路灯缺失；入睡困难、易醒、白天头昏；PSQI 15；无抑郁发作'],
    pmh: ['高血压；未服精神科药；无打鼾'], exam: '血压 142/86、心率 78', scale: 'PSQI = 15、GAD-7 = 9',
    labs: '常规正常；听力正常', risk: '老年防跌倒；环境问题短期难改', cx: 6,
    econ: { ins: '职工医保', inc: [4500, 9000], self: '中低' },
    fl: ['eszopiclone', 'suvorexant', 'daridorexant', 'tandospirone'] },
  { dx: '抑郁障碍伴酒精使用', egg: true, sex: '男', age: [35, 55], jobs: ['工程师', '项目经理'],
    cc: ['项目停工后情绪低落、开始喝酒 {m} 个月'],
    hpi: ['原轻轨项目部工程师，停工后长期待岗、收入下降；情绪低、早醒、用白酒助眠；PHQ-9 16；无自杀计划'],
    pmh: ['脂肪肝；ALT 偏高；无癫痫'], exam: '血压 138/90、心率 96', scale: 'PHQ-9 = 16、AUDIT = 15',
    labs: 'ALT 72、GGT 偏高', risk: '酒精与抑郁互相加重；肝功', cx: 6,
    econ: { ins: '职工医保', inc: [5000, 12000], self: '中' },
    fl: ['escitalopram', 'sertraline', 'naltrexone', 'mirtazapine'] },
  { dx: '广泛性焦虑障碍（安置焦虑）', egg: true, sex: '女', age: [45, 70], jobs: ['退休', '个体户'],
    cc: ['拆迁十年安置房还没动工，天天心慌 {m} 年'],
    hpi: ['鱼峰区老房多年前纳入轻轨沿线改造，至今安置地块仍未开工、过渡安置费时断时续；反复担心、肌肉紧张、入睡难；GAD-7 15；无抑郁'],
    pmh: ['甲功正常；未服药'], exam: '血压 136/84、心率 92', scale: 'GAD-7 = 15', labs: '甲功正常',
    risk: '应激源长期存在；避免长期苯二氮', cx: 6,
    econ: { ins: '居民医保', inc: [3000, 7000], self: '低' },
    fl: ['escitalopram', 'sertraline', 'tandospirone', 'buspirone'] },
  { dx: '惊恐障碍', egg: true, sex: '男', age: [28, 45], jobs: ['网约车司机', '销售'],
    cc: ['开车经过烂尾桥墩就心慌、手抖 {m} 个月'],
    hpi: ['每天经过柳江边停工桥墩路段，一次堵车时突发心悸、濒死感；此后绕路、不敢上桥；心电图正常'],
    pmh: ['甲功正常；咖啡 2 杯/天'], exam: '血压 124/78、心率 96', scale: 'PDSS = 13', labs: '心电图正常、甲功正常',
    risk: '回避行为扩大；驾驶安全', cx: 6,
    econ: { ins: '职工医保', inc: [6000, 12000], self: '中低' },
    fl: ['escitalopram', 'sertraline', 'paroxetine'] },
  { dx: '强迫症（反复检查）', egg: true, sex: '女', age: [22, 40], jobs: ['会计', '设计师', '教师'],
    cc: ['反复检查门窗、拍照留存 {y} 年，近半年加重'],
    hpi: ['担心家里出事，出门要拍照、返回检查多次；Y-BOCS 23；无抑郁；工作受影响'],
    pmh: ['未服药；肝功正常'], exam: '血压 116/74', scale: 'Y-BOCS = 23', labs: '肝功/心电图正常',
    risk: '共病焦虑；需心理治疗配合', cx: 6,
    econ: { ins: '职工医保', inc: [5000, 10000], self: '中低' },
    fl: ['sertraline', 'fluoxetine', 'fluvoxamine', 'clomipramine'] },
  { dx: '双相 II 型障碍，抑郁发作', egg: true, sex: '男', age: [40, 60], jobs: ['摄影师', '自由职业'],
    cc: ['拍轻轨专题后情绪起伏 {m} 个月'],
    hpi: ['长期拍摄柳州轻轨与桥墩，作品走红后连续熬夜剪片，随后情绪跌落；轻躁 2 次；HAMD 16；无自杀'],
    pmh: ['甲功正常；未服药'], exam: '血压 120/80、心率 84', scale: 'HAMD-17 = 16、YMRS = 3',
    labs: '甲功正常', risk: '监测转躁；睡眠节律', cx: 6,
    econ: { ins: '自由职业自费', inc: [4000, 15000], self: '中' },
    fl: ['quetiapine', 'olanzapine', 'lamotrigine'] },
  { dx: '适应障碍伴焦虑', egg: true, sex: '女', age: [19, 30], jobs: ['学生', '店员'],
    cc: ['螺蛳粉店打工、夜班倒不过来，焦虑 {m} 个月'],
    hpi: ['五星街螺蛳粉店夜班，作息颠倒、担心被辞退；紧张、失眠；GAD-7 12；无抑郁发作'],
    pmh: ['甲功正常；未服药'], exam: '血压 110/70、心率 88', scale: 'GAD-7 = 12、PSQI 11', labs: '常规正常',
    risk: '作息与社会心理因素；避免长期安眠药', cx: 6,
    econ: { ins: '居民医保', inc: [3000, 6000], self: '低' },
    fl: ['tandospirone', 'escitalopram', 'buspirone'] },
  { dx: '妄想性障碍（轻轨执念）', egg: true, sex: '男', age: [35, 65], jobs: ['工程师', '退休', '摄影师', '教师'],
    cc: ['每天去烂尾轻轨工地看桥墩，坚信 {m} 个月内一定复工'],
    hpi: ['每天到停工桥墩和围挡边拍照记录，收集所有关于轻轨的新闻；坚信"国家马上批了"，遇到说轻轨修不好的人会激烈争执；因执念影响工作与睡眠，焦虑、易怒，家人劝不动'],
    pmh: ['无精神科就诊史；否认吸毒；甲功正常'], exam: '血压 136/86、心率 84', scale: 'PSQI 14、GAD-7 15', labs: '常规正常',
    risk: '执念强、易冲突；可能反复投诉相关部门；失眠与焦虑需处理', cx: 6,
    econ: { ins: '职工医保', inc: [4000, 12000], self: '中' },
    fl: ['tandospirone', 'escitalopram', 'eszopiclone'] },
  { dx: '适应障碍伴焦虑（砂糖橘滞销）', egg: true, sex: '男', age: [40, 62], jobs: ['果农', '合作社社员'],
    cc: ['砂糖橘滞销、霜冻减产，愁得 {m} 个月睡不着'],
    hpi: ['种了十几亩砂糖橘，今年收购价低、又遇霜冻，贷款还不上；整夜盘算卖果的事，心慌、胸闷，白天没力气干活；家人说他脾气变差'],
    pmh: ['高血压；未服精神科药'], exam: '血压 146/90、心率 88', scale: 'GAD-7 13、PSQI 15', labs: '常规正常',
    risk: '经济压力大；失眠与焦虑；需评估抑郁与自伤风险', cx: 6,
    econ: { ins: '居民医保', inc: [20000, 60000], self: '低' },
    fl: ['escitalopram', 'sertraline', 'tandospirone'] },
  { dx: '适应障碍（平陆运河拆迁）', egg: true, sex: '女', age: [35, 60], jobs: ['个体户', '村民', '教师'],
    cc: ['平陆运河沿线拆迁补偿没谈拢，焦虑 {m} 个月'],
    hpi: ['家里临街铺面在拆迁范围内，补偿方案迟迟定不下来；天天往指挥部跑，担心以后生计；入睡困难、易惊醒，听到施工声就心慌'],
    pmh: ['甲功正常；未服药'], exam: '血压 132/84、心率 90', scale: 'GAD-7 14、PHQ-9 10', labs: '常规正常',
    risk: '社会心理压力；焦虑伴失眠；注意冲动行为', cx: 6,
    econ: { ins: '居民医保', inc: [3000, 8000], self: '低' },
    fl: ['tandospirone', 'escitalopram', 'buspirone'] },
  { dx: '社交焦虑障碍（三月三歌圩）', egg: true, sex: '女', age: [18, 35], jobs: ['学生', '幼师', '文员'],
    cc: ['三月三歌圩要上台唱山歌，紧张害怕 {m} 个月'],
    hpi: ['村里安排她在三月三歌圩上对歌，怕唱错、怕被拍视频传上网；一想到上台就心跳加快、手抖、脸红，近日回避排练；平时也怕当众说话'],
    pmh: ['无特殊；未服药'], exam: '血压 118/76、心率 96', scale: 'GAD-7 12、LSAS 提示社交焦虑', labs: '常规正常',
    risk: '社交焦虑；回避行为；可结合心理治疗', cx: 6,
    econ: { ins: '学生医保', inc: [1500, 4000], self: '低' },
    fl: ['sertraline', 'escitalopram', 'tandospirone'] },
];

/* 特殊彩蛋患者：蓝天立——因轻轨审批久拖不决而忧心忡忡 */
function makeLantianli(day) {
  return {
    pid: newPid(), name: '蓝天立', sex: '男', age: 58, job: '机关干部',
    cc: '因柳州市城市轨道交通第1期建设规划审批久拖不决，忧心忡忡、失眠 3 个月',
    hpi: '长期关注轻轨审批进展，反复向各部门打听消息，担心项目落空、前期投入打水漂；近来焦虑、入睡困难、注意力差，仍坚持上班；自述"只要批复下来，我马上就好"。',
    pmh: '高血压，服氨氯地平；无精神科就诊史；否认饮酒过量', exam: '血压 148/92、心率 86',
    scale: 'GAD-7 = 14、PSQI = 13', scaleHint: '', labs: '常规正常',
    risk: '焦虑伴失眠；对轻轨审批高度关注；需评估躯体化与抑郁', cx: 6,
    dx: '广泛性焦虑障碍（伴失眠）',
    econ: { ins: '职工医保', inc: 60000, self: '高', selfPay: 0.15 },
    fl: ['escitalopram', 'sertraline', 'tandospirone'],
    done: false, eval: null, src: 'local', egg: true, special: 'lantianli',
    scales: [], tests: [], qa: [], day,
  };
}

/* ------------------------------------------------------------------ 工具 */
const readJSON = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJSON = (p, o) => fs.writeFileSync(p, JSON.stringify(o, null, 2), 'utf8');
// rnd / pick 已移至 lib/util.js

/* ------------------------------------------------------------------ 状态 */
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
  const st = { day: 1, cash: 150, rep: 50, totalRx: 0, ratingSum: 0, ratingN: 0,
    generated: false, department: null,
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
const state = readJSON(SAVE, null) || freshState();
const save = () => writeJSON(SAVE, state);
const config = readJSON(CFG, { baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' });
/* ---------- API Key 主密码加密（AES-256-GCM + scrypt） ---------- */
let masterPw = null;                 // 仅内存中保留，用于重新加密
let locked = false;                  // 已加密但尚未解锁
const KEY_HINT = () => (config.apiKey ? ('sk-…' + String(config.apiKey).slice(-4)) : ((config.keyEnc && config.keyEnc.hint) || '****'));
function encryptKey(plain, password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(password), salt, 32);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return { salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64'), hint: 'sk-…' + String(plain).slice(-4) };
}
function decryptKey(enc, password) {
  try {
    const salt = Buffer.from(enc.salt, 'base64');
    const key = crypto.scryptSync(String(password), salt, 32);
    const iv = Buffer.from(enc.iv, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(Buffer.from(enc.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(enc.data, 'base64')), d.final()]).toString('utf8');
  } catch (e) { return null; }
}
function persistConfig() {
  const c = { ...config };
  if (c.keyEnc) delete c.apiKey;       // 加密后绝不把明文写入 config.json
  writeJSON(CFG, c);
}
if (config.keyEnc) { config.apiKey = ''; locked = true; }
function cfgInfo() {
  return { baseUrl: config.baseUrl, model: config.model, hasKey: !!(config.keyEnc || config.apiKey),
    locked, plainKey: !!(config.apiKey && !config.keyEnc), keyMask: KEY_HINT(), testKey: !!config.testKey };
}

function migrateState(st) {
/* V1.4.15：重新推送蓝天立（每个存档仅重置一次）；清掉旧的蓝天立待复诊避免重复 */
if (!st.flags || typeof st.flags !== 'object') st.flags = {};
if (!st.flags.lantianliRepushV1415) {
  st.flags.lantianliRepushV1415 = true;
  st.flags.lantianliSpawned = false;
  st.flags.lantianliDone = false;
  // 从更新当天算起第 3 天出现（新游戏第 1 天 → 第 3 天；存档第 D 天 → 第 D+2 天）
  st.flags.lantianliNextDay = (Number(st.day) || 1) + 2;
  st.followups = (st.followups || []).filter((f) => f.special !== 'lantianli');
}
if (Number(st.rep) <= 0 && !st.revoked) st.revoked = { day: st.day, at: Date.now() };
/* 存档迁移：把旧存档的静态字段（分类/等级/规格）同步到最新代码 */
(st.drugs || []).forEach((d) => {
  const src = D(d.id);
  if (src) {
    d.cls = src.cls; d.tier = src.tier; d.ctrl = src.ctrl;
    if (!Array.isArray(d.specs) || !d.specs.length) d.specs = src.specs.map((s) => ({ ...s, stock: 0 }));
  }
  // 之前引进的 SCP 编号：补登为异常项目
  if (/scp[\s\-_]?\d+/i.test(d.name) && d.cls !== 'meme') {
    d.cls = 'meme'; d.tier = '特殊';
    if (!d.note || d.note === '玩家引进新药') d.note = 'SCP 异常物品；疑似可消除精神症状';
  }
  // 异常项目首次补登时赠送 1 件（只送一次）
  if (d.cls === 'meme' && !d.memeGifted) {
    d.memeGifted = true;
    if (!Array.isArray(d.specs) || !d.specs.length) d.specs = [{ sid: d.id + '_s0', label: d.spec || '盒 1件（异常项目）', cny: d.cny || 2077, price: d.price, cost: d.cost || round2(d.price * 0.6), stock: 0 }];
    if ((d.specs[0].stock || 0) <= 0) { d.specs[0].stock = 1; syncStock(d); }
  }
});

/* 存档迁移：把新增药品补进旧存档（库存 0） */
DRUGS.forEach((nd) => {
  if (!(st.drugs || []).some((d) => d.id === nd.id)) {
    st.drugs.push({ ...nd, stock: 0, specs: nd.specs.map((s) => ({ ...s, stock: 0 })) });
  }
});
/* 存档迁移：中成药/饮片的说明书剂量始终以代码里的 TCM_DOSE 为准（修复旧字段 daily 造成的 NaN） */
(st.drugs || []).forEach((d) => {
  if (TCM_DOSE[d.id]) d.tcmDose = { ...TCM_DOSE[d.id] };
});
/* 存档迁移：特殊批复规格文字以代码为准（去掉旧存档括号） */
(st.drugs || []).filter((d) => d.id === 'railplan').forEach((d) => {
  const src = D('railplan');
  if (src) {
    d.spec = src.spec;
    if (d.specs && d.specs[0]) d.specs[0].label = src.spec;
  }
});

/* 存档迁移：把引进药的 AI 类目归一化到游戏枚举（手动调整过的不动） */
(st.drugs || []).forEach((d) => {
  if (d.clsManual) return;
  const raw = d.clsRaw || d.cls;
  if (d.clsRaw || ['antidep', 'antipsych', 'other', 'cog', 'mood'].includes(d.cls)) {
    const n = normalizeCls(raw, d.name, d.note);
    if (d.cls !== n) d.cls = n;
  }
});

/* 存档迁移：删除历史病例文本中的量表分数（量表改由玩家自开） */
(st.queue || []).concat(st.patients || []).forEach((p) => {
  if (!p) return;
  ['cc', 'hpi', 'pmh', 'labs', 'risk'].forEach((k) => {
    if (p[k]) p[k] = stripScaleScores(p[k]);
  });
});
if (!st.audit) st.audit = { nextDay: (st.day || 1) + Math.round(rnd(5, 20)), lastDay: 0, history: [] };
if (!Array.isArray(st.audit.history)) st.audit.history = [];
  if (!Array.isArray(st.templates)) st.templates = [];
  if (!st.sigCount || typeof st.sigCount !== 'object') st.sigCount = {};
  if (!Array.isArray(st.complaints)) st.complaints = [];
st.audit.history.forEach((h, i) => {
  if (h.idx == null) h.idx = i;
  if (h.id == null) h.id = i + 1;               // 旧存档补唯一 id
});
// 保证 seq 不小于现有最大 id，避免重复
st.audit.seq = Math.max(
  Number(st.audit.seq) || 0,
  ...st.audit.history.map((h) => Number(h.id) || 0),
  0
);
if (!st.bootId) st.bootId = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
if (!Array.isArray(st.tests) || !st.tests.length) {
  st.tests = BASIC_TESTS.map((t) => ({ ...t, owned: true, custom: false }));
}
(st.tests || []).forEach((t) => { if (!t.owned) t.owned = true; });
/* 存档迁移：检查/处置/量表/药品补医保分类（甲/乙/丙） */
(st.tests || []).forEach((t) => {
  if (!t.insClass) { const b = BASIC_TESTS.find((x) => x.id === t.id && !x.custom); t.insClass = b ? b.insClass : (t.custom ? '丙' : '乙'); }
});
(st.drugs || []).forEach((d) => { d.insClass = drugInsClass(d); });
if (!Array.isArray(st.services) || !st.services.length) {
  st.services = BASIC_SERVICES.map((s) => ({ ...s, owned: true, custom: false }));
}
(st.services || []).forEach((s) => { if (!s.owned) s.owned = true; });
(st.services || []).forEach((s) => {
  if (!s.insClass) { const b = BASIC_SERVICES.find((x) => x.id === s.id); s.insClass = b ? b.insClass : (s.custom ? '丙' : '乙'); }
});
if (!Array.isArray(st.scales) || !st.scales.length) {
  st.scales = BASIC_SCALES.map((s) => ({ ...s, owned: true, custom: false }));
}
(st.scales || []).forEach((s) => {
  if (!s.cn) {
    const b = BASIC_SCALES.find((x) => x.id === s.id || x.name === s.name);
    s.cn = b ? b.cn : (/[\u4e00-\u9fa5]/.test(s.name) ? s.name : (s.desc || s.name));
  }
});
(st.scales || []).forEach((s) => {
  if (!s.insClass) {
    const b = BASIC_SCALES.find((x) => x.id === s.id || x.name === s.name);
    s.insClass = b ? b.insClass : '乙';
  }
  if (!s.price) {
    const b = BASIC_SCALES.find((x) => x.id === s.id || x.name === s.name);
    s.price = (b && b.price) || Number(s.priceCyen) || 8;
  }
});


}
migrateState(state);

/* Expansion：当前科室状态辅助（纯读取，不修改存档） */
const isPsychDept = (st) => !st || !st.department || st.department.id === PSYCHIATRY_ID;
const deptNameOf = (st) => (st && st.department && st.department.name) || '精神科';
function buildGeneratedDepartmentState(st, { preset, name, json }) {
  const drugs = [];
  const seen = new Set();
  (Array.isArray(json && json.drugs) ? json.drugs : []).slice(0, 18).forEach((rec, i) => {
    if (!rec || !rec.name) return;
    const nm = String(rec.name).replace(/[\r\n]/g, ' ').trim().slice(0, 30);
    if (!nm || seen.has(nm)) return;
    seen.add(nm);
    const cny = Math.max(1, Math.round(Number(rec.cny) || 80));
    const label = String(rec.spec || '盒 常用规格').replace(/[\r\n]/g, ' ').trim().slice(0, 40);
    const price = round2(cny / CNY_PER_CYEN);
    const cost = round2(price * 0.6);
    const id = 'gen_' + Date.now().toString(36) + '_' + i;
    const tier = ['一线', '二线', '其他'].includes(rec.tier) ? rec.tier : '二线';
    const stock = 6;
    drugs.push({ id, name: nm, spec: label, cny, tier, ctrl: '非管制', cls: 'general',
      note: String(rec.note || '科室基础用药').replace(/[\r\n]/g, ' ').slice(0, 80),
      price, cost, stock, specs: [{ sid: id + '_s0', label, cny, price, cost, stock }] });
  });
  if (!drugs.length) return null;
  const svcs = [];
  (Array.isArray(json && json.services) ? json.services : []).slice(0, 10).forEach((rec, i) => {
    if (!rec || !rec.name) return;
    svcs.push({ id: 'gensvc_' + Date.now().toString(36) + '_' + i,
      name: String(rec.name).replace(/[\r\n]/g, ' ').slice(0, 30),
      cn: String(rec.cn || rec.name).replace(/[\r\n]/g, ' ').slice(0, 30),
      desc: String(rec.desc || '').replace(/[\r\n]/g, ' ').slice(0, 50),
      price: Math.max(1, Math.min(200, Math.round(Number(rec.priceCyen) || 15))),
      insClass: ['甲', '乙', '丙'].includes(rec.insClass) ? rec.insClass : '丙',
      owned: true, custom: true });
  });
  const tests = [];
  (Array.isArray(json && json.tests) ? json.tests : []).slice(0, 6).forEach((rec, i) => {
    if (!rec || !rec.name) return;
    tests.push({ id: 'gentest_' + Date.now().toString(36) + '_' + i,
      name: String(rec.name).replace(/[\r\n]/g, ' ').slice(0, 30),
      cn: String(rec.cn || rec.name).replace(/[\r\n]/g, ' ').slice(0, 30),
      desc: String(rec.desc || '').replace(/[\r\n]/g, ' ').slice(0, 50),
      price: Math.max(5, Math.min(500, Math.round(Number(rec.priceCyen) || 30))),
      insClass: ['甲', '乙', '丙'].includes(rec.insClass) ? rec.insClass : '乙',
      owned: true, custom: true });
  });
  st.drugs = drugs;
  st.services = svcs.length ? svcs : [{ id: 'gensvc_edu', name: '健康宣教', cn: '健康宣教', desc: '疾病与用药教育', price: 5, insClass: '甲', owned: true, custom: true }];
  st.tests = tests.length ? tests : (st.tests || []);
  st.scales = [];
  st.department = {
    id: preset ? preset.id : 'custom', name, source: preset ? 'preset' : 'custom', base: 'generated',
    description: (preset && preset.desc) || '自定义科室', starterGenerated: true, llmUsed: true, generatedAt: Date.now(),
  };
  st.flags = st.flags || {};
  st.flags.lantianliSpawned = true;   // 非精神科不触发精神科彩蛋
  st.log = st.log || [];
  st.log.unshift({ day: st.day, text: `进入科室：${name}（AI 生成基础用药 ${drugs.length} 种、处置 ${st.services.length} 项、检查 ${tests.length} 项）` });
  return { drugs: drugs.length, services: st.services.length, tests: tests.length };
}

/* ------------------------------------------------------------- 患者生成 */
let pid = 0;
syncPidFromState(state);
const SURNAMES = ['赵', '钱', '孙', '李', '周', '吴', '郑', '王', '冯', '陈', '蒋', '沈', '韩', '杨',
  '朱', '秦', '许', '何', '吕', '施', '张', '孔', '曹', '严', '华', '金', '魏', '陶', '姜', '谢',
  '邹', '喻', '柏', '水', '窦', '章', '苏', '潘', '葛', '范', '彭', '鲁', '马',
  /* 广西常见姓氏 */
  '韦', '覃', '黄', '梁', '陆', '蒙', '农', '蓝', '银', '莫', '唐', '廖', '卢', '甘', '罗', '班', '岑', '石', '玉', '闭'];
const GIVEN_F = ['丽娟', '晓雯', '桂英', '秀英', '玉兰', '雨欣', '思琪', '雅静', '梦瑶', '丽', '敏', '静',
  '燕', '艳', '芳', '霞', '玲', '萍', '红梅', '慧', '婷婷', '佳怡', '若彤', '诗涵', '婉清'];
const GIVEN_M = ['建国', '志强', '晓东', '建华', '文博', '浩然', '俊杰', '海涛', '立新', '振宇', '伟', '强',
  '军', '磊', '洋', '勇', '杰', '涛', '明', '超', '子豪', '嘉豪', '宇航', '俊熙', '明轩'];
function fullName(sex) {
  return pick(SURNAMES) + pick(sex === '女' ? GIVEN_F : GIVEN_M);
}

/* 声望越高，复杂病例概率越大 */
const hardProb = (rep) => Math.min(0.75, 0.15 + rep / 400);

/* 统一净化诊断文本（AI 与内置病例）：去量表分、用药建议、换行；最多 40 字 */
function cleanDxText(dx) {
  return stripScaleScores(String(dx || ''))
    .replace(/[\r\n]+/g, ' ')
    .replace(/[（(]\s*(建议|可|推荐|首选|用药|治疗)[^）)]*[）)]/g, '')
    .replace(/[（(]\s*[）)]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 40);
}
function newPid() {
  // 新编号：#C000–#CFFF（十六进制，参考 Client）；旧 #Pxxx 既往不咎
  const n = pid % 4096;
  pid = (pid + 1) % 4096;
  return '#C' + n.toString(16).toUpperCase().padStart(3, '0');
}
/* 重启/读档后从存档恢复 #Cxxx 计数，避免编号重复 */
function syncPidFromState(st) {
  let max = -1;
  const scan = (arr) => (arr || []).forEach((p) => {
    const m = /^#C([0-9A-Fa-f]{1,3})$/.exec(String(p && p.pid || ''));
    if (m) max = Math.max(max, parseInt(m[1], 16));
  });
  scan(st.queue); scan(st.patients); scan(st.followups);
  pid = max + 1;
}

/* 删掉文本里的量表分数（量表由玩家自行开） */
function stripScaleScores(s) {
  const re = /(PHQ[- ]?9|GAD[- ]?7|PSQI|AUDIT|HAMA|HAMD[- ]?\d*|MADRS|Y[- ]?BOCS|ISI|YMRS|PANSS|C[- ]?SSRS|GDS[- ]?15|ESS|MMSE|MoCA|CDR|STAI|CIWA[- ]?\w*|SAS|SDS)\s*[=＝:：]?\s*\d+(?:\.\d+)?\s*分?/gi;
  return String(s || '')
    .replace(re, '')
    .replace(/(^|[；;，,、])\s*分\s*(?=[；;，,、。]|$)/g, '$1')
    .replace(/[；;，,]\s*[；;，,]/g, '；')
    .replace(/[；;]{2,}/g, '；')
    .replace(/[，,]{2,}/g, '，')
    .replace(/[；;]\s*[，,]/g, '；')
    .replace(/[，,]\s*[；;]/g, '；')
    .replace(/^[；;，,、\s]+|[；;，,、\s]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function makePatient(day, hardRate, onlyEgg, usedDx) {
  const eggs = T.filter((t) => t.egg);
  const wantHard = Math.random() < (hardRate == null ? 0.2 : hardRate);
  const normal = T.filter((t) => !t.egg);
  const used = new Set(usedDx || []);
  const base = onlyEgg ? eggs : (wantHard ? normal.filter((t) => t.cx >= 6) : normal.filter((t) => t.cx < 6));
  // 当天已用过的模板跳过，避免同一天里出现同款病例
  let pool = base.filter((t) => !used.has(t.dx));
  if (!pool.length) pool = base;
  const t = pick(pool.length ? pool : (eggs.length ? eggs : T));
  const age = Math.round(rnd(t.age[0], t.age[1]));
  const m = Math.round(rnd(2, 8)), days = Math.round(rnd(3, 10)), y = Math.round(rnd(1, 15));
  const fill = (s) => s.replace('{m}', m).replace('{d}', days).replace('{y}', y);
  const selfPay = { 低: 0.05, 中低: 0.1, 中: 0.18, 中高: 0.3, 高: 0.45 }[t.econ.self] || 0.2;
  const inc = Math.round(rnd(...t.econ.inc) / 100) * 100;
  return {
    pid: newPid(),
    name: fullName(t.sex),
    sex: t.sex, age, job: pick(t.jobs), day,
    cc: stripScaleScores(fill(pick(t.cc))), hpi: stripScaleScores(fill(pick(t.hpi))), pmh: stripScaleScores(t.pmh[0]),
    exam: t.exam, scale: '', scaleHint: t.scale, scales: [], tests: [], qa: [], labs: stripScaleScores(t.labs), risk: stripScaleScores(t.risk),
    dx: t.dx, cx: t.cx, fl: t.fl.slice(),
    econ: { ins: t.econ.ins, inc, self: t.econ.self, selfPay },
    done: false, eval: null, src: 'local', egg: !!t.egg,
  };
}

/* 复诊患者：到期复诊者进入当日门诊，并随机发生复诊事件 */
function makeRevisitPatient(f, day, outcome) {
  const snap = f.snapshot || {};
  const ev = outcome || rollRevisitOutcome(revisitProbabilities(f));
  const sideText = pick(['头晕、恶心', '白天嗜睡、反应变慢', '手抖、坐立不安', '口干、便秘', '皮疹', '心慌']);
  const base = {
    pid: newPid(),
    name: f.name,
    sex: snap.sex || '女', age: snap.age || 35, job: snap.job || '职员',
    day,
    pmh: snap.pmh || '无特殊', exam: snap.exam || '血压 120/80、心率 80',
    scale: '', scaleHint: '', scales: [], tests: [], qa: [],
    labs: '', cx: snap.cx || 3, fl: snap.fl || [],
    econ: snap.econ || { ins: '职工医保', inc: 6000, self: '中', selfPay: 0.18 },
    done: false, eval: null, src: 'followup',
    revisit: true,
    priorPlan: f.plan || '',
    priorItems: Array.isArray(f.rxItems) ? f.rxItems : [],
    followupNote: f.note || '',
    dx: f.dx,
  };
  if (ev === 'noshow') return null;   // 未复诊，不进入队列
  if (ev === 'improved') {
    return { ...base,
      cc: f.intervalWeeks ? `复诊：服药 ${f.intervalWeeks} 周后症状明显改善` : '复诊：服药一段时间后症状明显改善',
      hpi: `按方案（${f.plan}）治疗后情绪/睡眠较前好转，副作用可耐受；本次复诊评估疗效与维持方案。${snap.hpi ? '原病史：' + snap.hpi : ''}`,
      risk: '疗效初步显现；注意巩固与复发预防',
      riskEvent: 'improved',
    };
  }
  if (ev === 'side') {
    return { ...base,
      cc: `复诊：服药后${sideText}`,
      hpi: `按方案（${f.plan}）治疗后出现${sideText}，症状持续数日；本次复诊评估是否减量、换药或对症处理。${snap.hpi ? '原病史：' + snap.hpi : ''}`,
      risk: '药物不良反应；需评估严重度并调整方案',
      riskEvent: 'side',
    };
  }
  return { ...base,
    cc: '复诊：服药后症状无明显改善',
    hpi: `按方案（${f.plan}）治疗数周，情绪/睡眠无明显好转，患者诉"没效果"；本次复诊需重新评估诊断与方案。${snap.hpi ? '原病史：' + snap.hpi : ''}`,
    risk: '疗效不佳；需调整方案并评估依从性',
    riskEvent: 'ineff',
  };
}

/* 由诊断文本推断“首选药”集合（用于评分，不展示给玩家）
 * 重做：先匹配最具体的诊断/情境，再匹配宽泛类别；双相/躁狂独立于心境障碍抑郁，
 * 首选含义 = 该诊断的一线/常用起始选择（用于无 API 时的规则兜底与复诊快照）。 */
const FL_MAP = [
  [['轻轨'], ['tandospirone', 'escitalopram', 'eszopiclone']],
  [['难治性抑郁', 'TRD'], ['vortioxetine', 'bupropion', 'aripiprazole']],
  [['难治性精分', 'TRS'], ['clozapine']],
  [['双相', '躁狂', '躁郁'], ['valproate', 'lithium_er', 'quetiapine', 'olanzapine', 'lamotrigine']],
  [['精神分裂', '精分', '分裂症'], ['aripiprazole', 'olanzapine', 'risperidone']],
  [['痴呆', '认知障碍', '阿尔茨海默'], ['donepezil', 'memantine', 'quetiapine']],
  [['谵妄'], ['quetiapine', 'olanzapine']],
  [['强迫'], ['sertraline', 'fluoxetine', 'fluvoxamine', 'clomipramine']],
  [['创伤后', 'PTSD'], ['sertraline', 'paroxetine']],
  [['惊恐'], ['escitalopram', 'sertraline', 'paroxetine']],
  [['社交焦虑'], ['sertraline', 'escitalopram', 'paroxetine']],
  [['广泛性焦虑', 'GAD', '焦虑'], ['escitalopram', 'sertraline', 'tandospirone', 'venlafaxine', 'pregabalin']],
  [['酒精依赖', '酒精使用', '戒酒'], ['naltrexone', 'acamprosate', 'disulfiram']],
  [['戒断'], ['diazepam', 'lorazepam', 'clonazepam']],
  [['ADHD', '注意缺陷'], ['methylphenidate', 'atomoxetine', 'guanfacine']],
  [['抽动', 'Tourette'], ['guanfacine', 'aripiprazole']],
  [['贪食', '暴食'], ['fluoxetine']],
  [['产后', '妊娠'], ['sertraline', 'escitalopram']],
  [['苯二氮'], ['diazepam', 'lorazepam']],
  [['围绝经'], ['tandospirone', 'escitalopram', 'estradiol']],
  [['老年抑郁'], ['sertraline', 'escitalopram', 'mirtazapine']],
  [['抑郁', '心境恶劣'], ['escitalopram', 'sertraline', 'fluoxetine', 'venlafaxine', 'mirtazapine', 'vortioxetine']],
  // 失眠/睡眠障碍放在抑郁、焦虑等核心诊断之后：合并失眠时优先按原发诊断选首选药
  [['失眠', '睡眠障碍'], ['eszopiclone', 'zolpidem', 'suvorexant', 'daridorexant', 'ramelteon']],
];
function deriveFL(dx) {
  for (const [kws, fl] of FL_MAP) if (kws.some((k) => String(dx).includes(k))) return fl.slice();
  return ['escitalopram', 'sertraline', 'quetiapine', 'aripiprazole'];
}

/* 让 LLM 生成病例；无 API 或失败时返回 null */
async function llmPatients(n, rep, day) {
  const isPsych = isPsychDept(state);
  const dName = deptNameOf(state);
  const hp = hardProb(rep);
  const local = isPsych && Math.random() < 0.45;
  const localHint = (local
    ? '本地背景要求：本批中至少 1–2 位患者的处境与广西柳州相关——可涉及轻轨 1 号线停工后长期围挡占道、断头路与无人管理的工地（积水、蚊虫、无路灯）、沿线拆迁安置多年未落地、项目停工待岗、柳江沿岸生活、螺蛳粉店夜班等；自然地写进主诉与现病史，不要堆砌地名。' +
      '注意事实一致性：轻轨工程已经停工，因此不存在持续施工噪音；与工地相关的困扰应写成长期围挡、绕路、环境失管、安置无期等。'
    : '背景可为中国城市普通生活场景，不必刻意地域化；人物背景贴近广西/柳州当地生活即可。') +
    (isPsych ? '' : `\n注意：本科室为「${dName}」，患者的主诉、现病史、诊断与风险必须属于该科室常见病；不要默认生成精神科病例（除非是本科室共病/会诊），dx 使用该科室的西医诊断名。`);
  const content = await llm([
    { role: 'system', content: `${isPsych ? '你是精神科门诊的病例作者。' : `你是${dName}门诊的病例作者。`}生成 ${n} 个中国门诊初诊患者，用于临床用药训练。` +
      `难度：约 ${Math.round(hp * 100)}% 为复杂病例（共病、难治、特殊人群、药物相互作用、器质性因素等）。` +
      localHint +
      '多样化要求：同一批患者之间必须在年龄、性别、职业、家庭结构、社会处境上明显不同；不要出现多例雷同背景（例如全是"轻轨围挡噪音导致失眠"或全是"夜班抑郁"），同一批里涉及轻轨/围挡/拆迁/螺蛳粉店等柳州元素的病例最多 1 位，其余用普通城市生活场景；症状组合与共病也尽量不同。\n' +
      '本批必须满足：年龄跨度至少 25 岁；至少 1 位男性和 1 位女性；至少 1 位自费/居民医保；至少 1 位复杂共病；至少涉及 3 种不同主诉类型（睡眠、情绪、焦虑、躯体化、物质使用、认知、进食等）；不要连续使用相同的主诉句式（如都以"情绪低落、兴趣减退 X 个月"开头）。\n' +
      '姓名由系统另行生成，你不需要写姓名；但人物背景应贴近广西/柳州当地生活（职业、家庭、方言习惯可自然体现）。\n' +
      'dx 只写诊断名称与分型/严重度（如"双相 I 型障碍，目前为抑郁发作（中度）"），不得写量表名/分数、不得写用药建议、不得写"待排/需鉴别"等点评式语句。\n' +
      '不要在 cc/hpi/pmh/labs/risk 里写任何量表名称或分数（量表由医生自行开展），只描述症状与观察。\n' +
      `随机种子：${Date.now()}-${Math.random()}（请避免与常见模板重复，句式与细节要有变化）。\n` +
      '只输出 JSON：{"patients":[{"sex":"男|女","age":数字,"job":"职业","cc":"主诉（一句话）","hpi":"现病史（2-3句，描述症状与关键阴性，不含量表分）","pmh":"既往史（用药/化验/共病）","exam":"查体（血压心率等）","labs":"化验结果","dx":"诊断（纯诊断名+分型/严重度）","risk":"风险与注意事项","cx":3或6,"econ":{"ins":"职工医保|居民医保|学生医保|自费","inc":月收入数字,"self":"低|中低|中|中高"}}]}' },
    { role: 'user', content: `请生成 ${n} 位患者，不要给出用药建议，不要出现药名。` },
  ]);
  const j = parseJSON(content);
  if (!j || !Array.isArray(j.patients)) return null;
  const out = [];
  const usedDx = new Set();
  for (const p of j.patients.slice(0, n)) {
    if (!p) continue;
    // 修复：AI 生成的诊断必须净化——其中的量表名/分数、用药建议等不得进入点评与稽查
    const cleanDx = cleanDxText(p.dx || '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/[（(]\s*(建议|可|推荐|首选|用药|治疗)[^）)]*[）)]/g, '')
      .replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!cleanDx) continue;
    const dxKey = cleanDx.replace(/[（(].*$/, '').trim();
    if (usedDx.has(dxKey)) continue;   // 同批不重复同一诊断
    usedDx.add(dxKey);
    const inc = Number(p.econ?.inc) || 8000;
    const cx = Number(p.cx) >= 6 ? 6 : 3;
    out.push({
      pid: newPid(),
      name: fullName(p.sex === '女' ? '女' : '男'),
      sex: p.sex === '女' ? '女' : '男',
      age: Math.max(12, Math.min(95, Number(p.age) || 30)),
      job: p.job || '职员', day,
      cc: stripScaleScores(p.cc || '情绪低落'), hpi: stripScaleScores(p.hpi || ''), pmh: stripScaleScores(p.pmh || '无特殊'),
      exam: p.exam || '血压 120/80、心率 80', scale: '', scaleHint: p.scale || '',
      scales: [], tests: [], qa: [],
      labs: stripScaleScores(p.labs || ''), risk: stripScaleScores(p.risk || '无特殊'),
      dx: cleanDx, cx, fl: isPsych ? deriveFL(cleanDx) : ((state.drugs || []).map((d) => d.id)),
      econ: { ins: p.econ?.ins || '职工医保', inc, self: p.econ?.self || '中',
        selfPay: { 低: 0.05, 中低: 0.1, 中: 0.18, 中高: 0.3, 高: 0.45 }[p.econ?.self] || 0.18 },
      done: false, eval: null, src: 'ai',
    });
  }
  return out.length ? out : null;
}

/* ------------------------------------------------------------- 评分引擎 */
/* 门诊量：声望越高，一天能看的号越多 */
function slots(rep) {
  if (rep < 60) return 1;
  if (rep < 100) return 2;
  if (rep < 140) return 3;
  if (rep < 180) return 4;
  if (rep < 220) return 5;
  return 6;
}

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
/* 声望归零：鱼峰区卫健委吊销执业执照，游戏结束（后续新一天/开方会被服务端拦截） */
function markRevoked(st) {
  if (st && Number(st.rep) <= 0 && !st.revoked) {
    st.revoked = { day: st.day, at: Date.now() };
  }
}
/* 生成一份仿真红头文书（结构化，前端渲染红头格式） */
async function auditDoc(st, r) {
  const pct = (v) => (v * 100).toFixed(1) + '%';
  const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五'];
  const cnNum = (i) => CN[i] || String(i + 1);
  const seq = String((st.audit.history || []).length + 1).padStart(3, '0');
  const year = new Date().getFullYear();
  const names = ['李伟', '陈静', '黄海涛', '韦晓东', '覃丽', '周敏', '陆明'];
  const a = pick(names); let b = pick(names); while (b === a) b = pick(names);
  const doc = {
    org: '柳州市鱼峰区卫生健康委员会',
    title: '医疗机构处方专项稽查报告',
    no: `柳鱼卫监稽字〔${year}〕第 ${seq} 号`,
    meta: [
      '受检单位：广西壮族自治区精神卫生中心全科诊室',
      '检查类别：精神药品与处方管理专项稽查',
      '检查方式：现场查阅门诊病历、随机抽取处方、调取药品购销与医保结算记录',
      '检查依据：《处方管理办法》《精神药品临床应用指导原则》《医疗保障基金使用监督管理条例》',
    ],
    sections: [
      { h: '一、基本情况', p: [
        `本次稽查抽取第 ${r.from}—${r.to} 日门诊处方共 ${r.rxCount} 张，涉及药品金额 ${r.amount.toFixed(2)} cyen。`,
        '检查内容包括处方合法性、用药适应证与剂量疗程、医保目录使用情况、不良事件登记与上报等。',
      ] },
      { h: '二、发现的主要问题', p: [
        `（一）医保目录外用药管理：抽查周期内目录外药品金额 ${r.outAmount.toFixed(2)} cyen，占同期药品总金额 ${pct(r.outAmountRatio)}，` + (r.outAmountRatio > 0.33 ? '超过规定的 33% 控制线。' : '未超过规定的 33% 控制线。'),
        `（二）用药合理性：累计发现不良事件 ${r.aeCount} 起，严重程度累计 ${r.aeScore.toFixed(1)}，主要涉及适应证不符、超剂量用药及联合用药风险。`,
        `（三）DRG/DIP 总金额管理：本期 ${r.drgCases || 0} 例处方总费用超过分组的总额标准，累计超支 ${(r.drgOverTotal || 0).toFixed(2)} cyen` +
          ((r.drgOverTotal || 0) > 0 ? '，列为重点稽查事项。' : '，未发现异常。'),
        `（四）DRG/DIP 医保报销管理：本期 ${r.insCases || 0} 例医保报销超过「总金额 × 患者报销比例」，累计拒付 ${(r.insRejectedTotal || 0).toFixed(2)} cyen（由机构承担）` +
          ((r.insRejectedTotal || 0) > 0 ? '，需逐例说明并整改。' : '。'),
      ] },
      { h: '三、处理意见', p: [
        `${r.verdict}。` + (r.fine ? `处以罚款 ${r.fine} cyen；` : '') + (r.repLoss ? `机构不良执业行为记分 ${r.repLoss} 分；` : '') + '责令对存在问题逐项整改。',
      ] },
      { h: '四、整改要求', p: [
        '（一）严格执行处方审核与药师调剂制度，规范精神药品适应证、剂量与疗程；',
        '（二）控制医保目录外药品使用比例，超控制线部分须逐例说明并报备；',
        '（三）建立不良事件登记、评估与上报制度，每月开展一次自查；',
        '（四）自收到本报告之日起十五日内提交书面整改报告。',
      ] },
    ],
    sign: [`检查人员：${a}、${b}`, `报告日期：第 ${r.day} 天`],
    note: '（本文书为游戏内模拟内容，不具备任何法律效力。）',
  };
  if (r.complaints) {
    const ci = doc.sections[1].p.length;
    doc.sections[1].p.push(`（${cnNum(ci)}）本期收到患者投诉 ${r.complaints} 件：${(r.complaintTexts || []).join('；')}。`);
    doc.sections[2].p[0] += '患者投诉已计入问题指数。';
  }
  // AI 撰写：具体案例、带情绪的评析、针对性整改（失败则保留模板）
  if (config.apiKey) {
    try {
      const periodRx = (st.stats.rx || []).filter((x) => x.day >= r.from && x.day <= r.to);
      const top = periodRx.slice().sort((x, y) => ((y.danger ? 1 : 0) - (x.danger ? 1 : 0)) || ((y.aeScore || 0) - (x.aeScore || 0))).slice(0, 4);
      const caseLines = top.map((x) => `第${x.day}天 ${x.patient || x.pid}：${x.detail || x.name}${x.danger ? '｜【严重安全风险】' : ''}${x.aeText ? '｜' + x.aeText : ''}`).join('\n') || '（无）';
      const c = await llm([
        { role: 'system', content: '你是鱼峰区卫健委稽查组报告执笔人。写正式行政执法文书，文风平实、具体、克制。严禁AI腔：不得使用"值得注意的是、综上所述、不难看出、深刻体现、彰显、充分说明、旨在、赋能、进一步规范"等套话和排比空话。必须写具体事实：抽查日期范围、处方张数、患者标识与诊断、药名剂量频次、具体违规点和对应规范依据；可有一两句评价语气（严厉或惋惜），但必须紧贴事实。不同报告在结构、称呼与段落安排上要有变化，不要每篇同一模板。若涉及患者投诉（尤其态度/沟通类），评析与整改要求必须分别回应：既谈合理用药、目录外与不良事件，也要谈医患沟通、服务态度与投诉处理，不能只写处方审核。不得编造未提供的数据。严禁提及"评分、分数、指数、算法、游戏机制、评价等级"。只输出 JSON：{"cases":[{"patient":"第X天 #Pxxx 姓名","summary":"违规事实（含药名、剂量与问题）"}],"analysis":"150-300字稽查组评析：先事实与依据，再评价，可点名病例与投诉类型，语气自然","requirements":["针对性整改要求1","2","3"]}' },
        { role: 'user', content: `汇总：区间第${r.from}–${r.to}日，${r.rxCount}张处方；目录外金额占比${(r.outAmountRatio * 100).toFixed(1)}%；不良事件${r.aeCount}起；DRG/DIP 总金额超标准 ${r.drgCases || 0} 例（超支 ${(r.drgOverTotal || 0).toFixed(2)} cyen）；医保报销超额拒付 ${r.insCases || 0} 例（拒付 ${(r.insRejectedTotal || 0).toFixed(2)} cyen）；患者投诉${r.complaints || 0}件${r.complaints ? '（' + (r.complaintTexts || []).join('；') + '）' : ''}；处理意见：${r.verdict}，罚款 ${r.fine}，记分 ${r.repLoss}。\n处方明细：\n${caseLines}\n\n写作要求：机关公文口吻，少空话、多具体事实与患者细节；不要用固定开场白，段落顺序可围绕本次最突出的问题安排；投诉里若有态度/沟通问题，整改要求要另列一条（医患沟通/服务态度/投诉处理）。` },
      ], { temp: 0.85 });
      const j = parseJSON(c);
      if (j) {
        if (Array.isArray(j.cases) && j.cases.length) {
          const k = doc.sections[1].p.length;
          doc.sections[1].p.push(`（${cnNum(k)}）典型案例：`);
          j.cases.slice(0, 4).forEach((cs, i) => {
            if (cs && cs.patient) doc.sections[1].p.push(`${i + 1}. ${cs.patient}：${cs.summary || ''}`);
          });
        }
        if (j.analysis) doc.sections.push({ h: '五、稽查组评析', p: [String(j.analysis).slice(0, 500)] });
        if (Array.isArray(j.requirements) && j.requirements.length) {
          const base = doc.sections[3].p;
          const nums = ['一', '二', '三'];
          j.requirements.slice(0, 3).forEach((t, i) => {
            if (typeof t === 'string' && t.trim()) base[i] = `（${nums[i]}）${t.trim().slice(0, 120)}`;
          });
        }
      }
    } catch (e) { /* 保留模板 */ }
  }
  // 有态度/沟通类投诉时，整改要求必须有对应条目；AI 未写到则补一条
  if (r.complaintKinds && (r.complaintKinds.difficult || 0) > 0) {
    const base = doc.sections[3].p;
    if (!base.some((t) => /沟通|态度|服务/.test(t))) {
      const deadline = base.pop() || '';
      base.push('（四）针对患者反映的医患沟通与服务态度问题开展专项整改，明确投诉接待、处理与回访责任；');
      if (deadline) base.push('（五）' + deadline.replace(/^（[一二三四五六七八九十]+）/, ''));
    }
  }
  return doc;
}
function docToText(d) {
  return [
    d.org + '文件', d.title, '', d.no, '',
    ...d.meta, '',
    ...d.sections.flatMap((s) => [s.h, ...s.p.map((p) => '    ' + p), '']),
    ...d.sign, '', d.note,
  ].join('\n');
}
/* 患者评价：按费用负担、疗效、副作用概率生成；不满会骂人（壮语／桂柳话谐音） */
const FB_PRICE = [
  '这么贵？谢灭蒙，开这几盒药要我半个月工资！',
  '顾谢灭蒙，你们这里药价贵得离谱，还不如去药店自己买！',
  '叼你公龟，收这么多钱，病还没好先破产了！',
  '谢灭蒙哦，医保报那么点，剩下的全要我自己出？',
];
const FB_INEFF = [
  '吃了好几天，一点用都没得，顾谢灭蒙，白花钱！',
  '卵用没得，谢灭蒙的，头还是晕、觉还是睡不着！',
  '叼你公龟，这药怕是假的不？一点效果没见！',
];
const FB_SIDE = [
  '吃了头晕得厉害、恶心想吐，叼你公龟，这药是不是开错了？',
  '谢灭蒙哦，吃了浑身不舒服，手抖得筷子都拿不稳！',
  '顾谢灭蒙，昨天差点没站稳，这药我是不敢再吃了！',
];
const FB_OK = ['谢谢医生，心里舒服点了。', '医生讲得蛮清楚，我回去按时吃。', '好嘛，我先吃一段时间看看。'];
const FB_DIFFICULT = [
  '你们这医生讲话太快，我问两句就不耐烦，哪个晓得怎么回事？',
  '等了半天就讲这几句，我讲的他都没听，白跑一趟！',
  '你们这个态度真的不行，下次我换别家看。',
];
async function patientFeedback(p, bd, ev, adverseCount, danger) {
  if (ev && ev.meme) return { kind: null, kinds: [], mood: 'ok', level: 'green', text: '谢谢医生！我好了，真的好了！', burden: 0, rep: 0 };
  const incCyen = Math.max(1, (Number(p.econ?.inc) || 6000) / CNY_PER_CYEN);
  const outOfPocket = Number(bd.selfpay) || 0;
  const burden = outOfPocket / incCyen;
  const eff = Number(ev.eff) || 0;
  const warnN = Number(adverseCount) || 0;
  const drugs = (bd.items || []).map((x) => state.drugs.find((d) => d.id === x.id)).filter(Boolean);
  // ① 实际不良反应概率：按药物类别风险取最高，叠加警示/危险
  const AE_RISK = { tca: 0.42, snri: 0.3, ssri: 0.22, sga_pa: 0.3, sga_multi: 0.3, benzo: 0.32, z: 0.2, mood: 0.25, gaba: 0.28, beta: 0.15, nri: 0.25, opioid: 0.3 };
  let aeP = drugs.length ? 0.03 : 0;
  drugs.forEach((d) => { aeP = Math.max(aeP, AE_RISK[d.cls] || 0.12); });
  if (danger) aeP = 0.8;
  else if (warnN) aeP = Math.min(0.6, aeP + 0.18 * warnN);
  // ② 方案确实无效概率：疗效分 + 是否命中首选 + 病情复杂
  const anyFirst = drugs.some((d) => (p.fl || []).includes(d.id));
  let ineffP = Math.min(0.4, Math.max(0.03, 0.04 + (4.2 - eff) * 0.09));
  if (!anyFirst) ineffP += 0.08;
  if (p.cx >= 6) ineffP += 0.03;
  // ③ 患者本身难对付概率
  const diffTxt = String(p.hpi || '') + ' ' + String(p.risk || '');
  const diffP = Math.min(0.4, 0.03 + (p.cx >= 6 ? 0.08 : 0) + (/难沟通|要求|反复|投诉|脾气|不配合|争执/.test(diffTxt) ? 0.12 : 0) + ((p.qa || []).length > 2 ? 0.05 : 0));
  // ④ 自付/经济水平：按自费承受力比较负担比例
  const tol = { 低: 0.12, 中低: 0.2, 中: 0.32, 中高: 0.5, 高: 0.8 }[p.econ?.self] || 0.32;
  let priceP = burden > tol * 1.6 ? 0.55 : burden > tol ? 0.3 : burden > tol * 0.6 ? 0.08 : 0.01;
  if ((Number(bd.selfpay) || 0) <= 0.5) priceP = 0.01;
  // 多个理由可同时成立，不满可叠加
  const kinds = [];
  if (Math.random() < aeP) kinds.push('side');
  if (Math.random() < ineffP) kinds.push('ineff');
  if (Math.random() < diffP) kinds.push('difficult');
  if (Math.random() < priceP) kinds.push('price');
  const kind = kinds.length ? kinds[0] : null;
  const labelOf = (k) => ({ side: '副作用难受', ineff: '觉得没效果、白花钱', difficult: '对医生态度/沟通不满', price: '嫌药费贵' }[k] || '');
  const moodText = kinds.length ? kinds.map(labelOf).join('，同时') : '基本满意或说不上来';
  const absurd = Math.random() < 0.15;   // 部分患者无厘头/答非所问
  let text = null, llmLevel = null;
  if (config.apiKey) {
    try {
      const c = await llm([
        { role: 'system', content: '你在扮演一位柳州门诊患者，刚看完病/拿完药。用第一人称口语写一句反馈，30-80字。方言/民族语（桂柳话、壮语、粤语、苗侗语借词）只能用在真正贴合语义和情绪的位置，宁可不加也不要硬塞；不要每句都带脏话，也不要解释方言词。可以同时表达多个不满（例如既嫌贵又觉得没效果），但必须符合下面给出的情绪。' + (absurd ? '这位患者有点无厘头，可以答非所问、跑题或自说自话。' : '') + '不要给诊断或药名建议，不要跳出角色。只输出 JSON：{"text":"这句话","level":"green|blue|yellow|orange|red"}（level 只按情绪强烈程度分，不按不满原因：green=很满意，blue=一般/无明显不满，yellow=略有不满，orange=明显不满，red=非常不满/愤怒/要投诉）' },
        { role: 'user', content: `病例：${caseTextOf(p).slice(0, 300)}\n本次患者自费约 ${round2(outOfPocket)} cyen，占月收入约 ${(burden * 100).toFixed(1)}%（自费承受：${p.econ?.self || '中'}）。\n情绪：${moodText}\n${ABSURD_HINTS[Math.floor(Math.random() * ABSURD_HINTS.length)]}` },
      ], { temp: 0.95 });
      const j = parseJSON(c);
      if (j && j.text) { text = String(j.text).trim(); llmLevel = j.level; }
      else text = c && c.trim();
    } catch (e) { text = null; }
  }
  if (!text) text = kinds.length ? pick(kind === 'side' ? FB_SIDE : kind === 'ineff' ? FB_INEFF : kind === 'difficult' ? FB_DIFFICULT : FB_PRICE) : pick(FB_OK);
  // 五色情绪：只按不满的「程度」分级，与原因无关（green 很满意 → red 非常不满）
  let level = 'blue';
  if (!kinds.length) level = (ev && Number(ev.overall) >= 4.5) ? 'green' : 'blue';
  else if (kinds.length === 1) level = 'yellow';
  else if (kinds.length === 2) level = 'orange';
  else level = 'red';
  if (llmLevel && ['green', 'blue', 'yellow', 'orange', 'red'].includes(llmLevel)) level = llmLevel;
  const score = { green: 0, blue: 1, yellow: 2, orange: 3, red: 4 };
  const bump = (lv) => { if (score[lv] > score[level]) level = lv; };
  // 只按语气强度校验，不按原因（贵/副作用/无效本身不决定颜色）
  if (/气死|愤怒|火大|受不了|太离谱|骗钱|骗子|投诉|举报|曝光|退钱|再也不|垃圾|什么破/.test(text)) bump('red');
  else if (/实在|真的|非常|特别|很不满|失望|烦死|难受死/.test(text)) bump('orange');
  if (kinds.length) return { kind, kinds, mood: 'angry', level, text, burden: round2(burden), rep: -1 };
  return { kind: null, kinds: [], mood: 'ok', level, text, burden: round2(burden), rep: 0 };
}

/* 无厘头反馈的随机提示（不强制方言，避免每句都硬加） */
const ABSURD_HINTS = [
  '可以突然想起别的事，比如菜价、天气、隔壁床的病人。',
  '可以说一句和看病完全无关的牢骚。',
  '可以答非所问，把话题拐到家里人或电视剧上。',
  '可以反复念叨同一件小事。',
  '',
];

/* 离线时患者回答：按问题关键词 + 病例内容生成，避免千篇一律 */
function localAnswer(pt, q) {
  const s = String(q || '');
  const hpi = String(pt.hpi || '');
  if (/自杀|轻生|伤害|不想活|活着/.test(s)) {
    if (/抑郁|双相/.test(pt.dx) || /低落|绝望|没意思/.test(hpi)) {
      return pick(['……有时候觉得活着没意思，但没真的想过去做。', '有过一闪而过的念头，没计划，也没跟家里人说。', '没有，就是老觉得累，什么都提不起劲。']);
    }
    return pick(['没有，没想过这种事。', '哪有那么严重，就是睡不着、心烦。']);
  }
  if (/睡|失眠|入睡|早醒/.test(s)) {
    if (/入睡困难|难入睡|入睡/.test(hpi)) return pick(['躺下一两个小时才睡得着。', '翻来覆去到半夜才睡着，早上起不来。']);
    if (/早醒/.test(hpi)) return pick(['三四点就醒了，再睡不着。', '睡得着，但老早醒。']);
    return pick(['最近睡得不太踏实。', '还行，就是梦多。']);
  }
  if (/情绪|心情|低落|开心/.test(s)) return pick(['心里堵得慌，提不起劲。', '说不上来，就是高兴不起来。', '时好时坏吧。']);
  if (/药|副作用|吃药/.test(s)) return pick(['还没开始吃，怕有副作用。', '之前吃过，吃了有点头晕。', '按医生说的吃，就是老忘。']);
  if (/家里|家人|工作|钱|经济|上班/.test(s)) return pick(['家里事多，顾不上自己。', '工作压力大，怕被辞。', '钱也紧，看病都心疼。']);
  if (/多久|多长时间|几年|什么时候/.test(s)) return pick(['有一阵子了，说不好具体多久。', '差不多小半年吧。']);
  return pick(['嗯……我也说不太清楚。', '就是不舒服，讲不上来。', '（叹了口气）医生你看着办吧。']);
}

async function runAudit(st) {
  // 稽查范围：最近 30 天
  const from = Math.max(1, st.day - 30);
  const to = Math.max(from, st.day - 1);
  const m = auditMetrics(st, from, to, { threshold: 0.33, aeDiv: 20 });
  // 患者投诉：按投诉类型区分权重（态度/沟通类权重较低，用药合理性类更高）
  const comps = (st.complaints || []).filter((c) => c.day >= from && c.day <= to);
  const cLabel = (k) => ({ side: '副作用', ineff: '疗效差', price: '费用高', difficult: '态度沟通' }[k] || '其他');
  if (comps.length) {
    const med = comps.filter((c) => c.kind !== 'difficult').length;
    const att = comps.filter((c) => c.kind === 'difficult').length;
    m.severity = Math.min(1, m.severity + Math.min(0.3, med * 0.1) + Math.min(0.15, att * 0.05));
  }
  const complaintKinds = { side: 0, ineff: 0, price: 0, difficult: 0, other: 0 };
  comps.forEach((c) => { if (complaintKinds[c.kind] != null) complaintKinds[c.kind] += 1; else complaintKinds.other += 1; });
  const { verdict, fine, repLoss } = verdictOf(m.severity);
  const capped = Math.max(0, Math.min(fine, Math.round(Math.max(0, st.cash))));
  st.cash = round2(Math.max(0, st.cash - capped));
  st.rep = Math.max(0, st.rep - repLoss);
  markRevoked(st);
  st.audit.seq = (Number(st.audit.seq) || 0) + 1;   // 持久化唯一序号
  const newId = st.audit.seq;
  const report = {
    id: newId,
    idx: newId,
    day: st.day, from, to, rxCount: m.rxCount,
    amount: round2(m.amount), outAmount: round2(m.outAmount), outAmountRatio: round2(m.outAmountRatio),
    aeCount: m.aeCount, aeScore: round2(m.aeScore), severity: round2(m.severity),
    drgOverTotal: round2(m.drgOverTotal || 0), drgCases: m.drgCases || 0,
    insRejectedTotal: round2(m.insRejectedTotal || 0), insCases: m.insCases || 0,
    verdict, fine: capped, repLoss, appealed: false,
    complaints: comps.length,
    complaintKinds,
    complaintTexts: comps.map((c) => `第 ${c.day} 天 ${c.pid}（${cLabel(c.kind)}）${String(c.text || '').trim() ? '：' + String(c.text).trim() : ''}`),
  };
  report.doc = await auditDoc(st, report);
  report.text = docToText(report.doc);
  st.audit.lastDay = st.day;
  st.audit.urgent = false;
  st.audit.nextDay = st.day + Math.round(rnd(5, 20));
  st.audit.history = st.audit.history || [];
  st.audit.history.push(report);
  if (st.audit.history.length > 12) st.audit.history.shift();
  st.log.unshift({ day: st.day, text: `鱼峰区卫健委稽查：${verdict}${fine ? `，罚款 ${fine} cyen` : ''}${repLoss ? `，声望 -${repLoss}` : ''}${comps.length ? `（含患者投诉 ${comps.length} 件）` : ''}` });
  return report;
}

/* 采购单价系数：平滑递减
 * 1 盒 ≈ 2.09×进货基价（≈125% 零售价）；10 盒仍 ≈102% 零售价（10 以内一律高于零售）
 * 之后快速下降，渐近 0.80×基价
 */
function buyFactor(q) {
  const n = Math.max(1, Number(q) || 1);
  return 0.80 + 1.30 / (1 + Math.pow(n / 16, 1.8));
}
/* ---------- 安全兜底校验（规则：只用于兜底与压分） ---------- */
function buyUnit(cost, q) { return round2(cost * buyFactor(q)); }
const FREQ_MULT = { qd: 1, bid: 2, tid: 3, qid: 4, q8h: 3, qn: 1, prn: 1, qw: 1 / 7, '单次': 1 };
const MAXMG = {
  clonazepam: 4, lorazepam: 6, diazepam: 30, alprazolam: 4,
  eszopiclone: 3, zolpidem: 10,
  olanzapine: 20, quetiapine: 800, aripiprazole: 30, risperidone: 6, paliperidone: 12,
  clozapine: 900, ziprasidone: 160, lurasidone: 160,
  lithium: 1500, lithium_er: 1500, valproate: 1500, lamotrigine: 400, carbamazepine: 1200,
  escitalopram: 20, sertraline: 200, fluoxetine: 60, paroxetine: 50, fluvoxamine: 300,
  venlafaxine: 225, duloxetine: 120, mirtazapine: 45, vortioxetine: 20, bupropion: 450,
  agomelatine: 50, trazodone: 400, clomipramine: 250,
  methylphenidate: 72, atomoxetine: 100, guanfacine: 4,
  donepezil: 10, memantine: 20, pregabalin: 600, gabapentin: 3600,
  propranolol: 200, naltrexone: 100, disulfiram: 500, acamprosate: 2000,
  suvorexant: 20, daridorexant: 50, ramelteon: 8,
  tandospirone: 60, buspirone: 60,
};
const BAD_KW = ['琥珀胆碱', '司可林', '丙泊酚', '维库溴铵', '罗库溴铵', '芬太尼', '吗啡', '哌替啶', '氯胺酮', '咪达唑仑', '肾上腺素', '氯化钾', '胰岛素'];
const IND_RULES = [
  [['双相', '躁狂'], ['lithium', 'aed', 'sga_multi', 'sga_pa', 'benzo']],
  [['谵妄'], ['sga_multi', 'sga_pa']],
  [['痴呆', 'BPSD', '认知'], ['sga_multi', 'sga_pa', 'ache', 'nmda']],
  [['抑郁'], ['ssri', 'snri', 'ndri', 'nassa', 'sms', 'mt', 'sari', 'tca', 'sga_pa', 'sga_multi', 'lithium', 'aed']],
  [['精分', '精神分裂'], ['sga_multi', 'sga_pa']],
  [['惊恐'], ['ssri', 'snri', 'tca', 'benzo']],
  [['焦虑'], ['ssri', 'snri', 'azapirone', 'gaba', 'beta', 'benzo', 'nassa']],
  [['强迫'], ['ssri', 'tca']],
  [['PTSD', '创伤后'], ['ssri', 'snri', 'tca']],
  [['酒精', '饮酒'], ['opioid', 'antiaddict', 'benzo', 'gaba']],
  [['戒断'], ['benzo', 'antiaddict', 'opioid']],
  [['失眠', '睡眠'], ['z', 'dora', 'benzo', 'nassa', 'sari']],
  [['ADHD', '注意缺陷'], ['stim', 'nri', 'alpha2']],
  [['抽动', 'Tourette'], ['alpha2', 'sga_pa', 'sga_multi']],
  [['贪食'], ['ssri']],
  [['产后', '妊娠'], ['ssri', 'snri']],
  [['苯二氮'], ['benzo']],
  [['围绝经'], ['azapirone', 'ssri', 'hormone']],
];
function allowedCls(caseText) {
  // 结合主诉/现病史/量表等症状线索，取所有命中规则的并集
  const txt = String(caseText || '');
  const set = new Set();
  IND_RULES.forEach(([kws, cls]) => {
    if (kws.some((k) => txt.includes(k))) cls.forEach((c) => set.add(c));
  });
  return set.size ? set : null;
}
function caseTextOf(p) {
  const scaleText = (p.scales || []).map((s) => `${s.name} ${s.score}分（${s.interp}）`).join('；');
  const testText = (p.tests || []).map((t) => `${t.name}：${t.result}`).join('；');
  const qaText = (p.qa || []).map((x) => `${x.q}—${x.a}`).join('；');
  return [p.dx, p.cc, p.hpi, p.pmh, scaleText, p.labs, testText, qaText].filter(Boolean).join(' ');
}
/* 无 API 时的检查结果兜底 */
function localTestResult(t, pt) {
  const txt = caseTextOf(pt);
  switch (t.id) {
    case 'cbc': return 'WBC 6.2×10⁹/L、Hb 128 g/L、PLT 210×10⁹/L（均在参考范围）';
    case 'tft': return /甲减|甲状腺/.test(txt) ? 'TSH 6.9 mIU/L↑（0.27–4.2），FT4 11.0 pmol/L↓' : 'TSH 2.3 mIU/L、FT3 4.8 pmol/L、FT4 15.1 pmol/L（正常）';
    case 'ecg': return '窦性心律，心率 78 次/分，QTc 412 ms（正常范围）';
    case 'lft': return /酒精|脂肪肝|ALT|肝/.test(txt) ? 'ALT 68 U/L↑、AST 52 U/L↑、GGT 96 U/L↑' : 'ALT 24、AST 21、GGT 32 U/L（正常）';
    case 'renal': return /锂|肾/.test(txt) ? '肌酐 92 μmol/L、eGFR 88 mL/min（正常）' : '肌酐 71 μmol/L、尿素 5.1 mmol/L（正常）';
    default: return `${t.name}：未见明显异常。`;
  }
}
function safetyChecks(list, text, deptName) {
  const warnings = [];
  let dosePenalty = 0, danger = false;
  const isPsych = !deptName || deptName === '精神科';
  const allowed = isPsych ? allowedCls(text) : null;
  const indHints = [];   // 仅作 LLM 判断线索：不直接判"适应症不符"
  list.forEach((x) => {
    const m = String(x.dose || '').match(/(\d+(?:\.\d+)?)\s*(mg|g|μg|ug)/i);
    if (m) {
      let v = parseFloat(m[1]);
      if (/g/i.test(m[2]) && !/mg/i.test(m[2])) v *= 1000;
      const fm = FREQ_MULT[String(x.freq || '').split(/[（(]/)[0].trim()] ?? 1;
      const ddd = round2(v * fm);
      const max = MAXMG[x.d.id];
      if (max) {
        if (ddd > max * 2) { warnings.push(x.d.name + ' 日剂量约 ' + ddd + 'mg，超过上限 ' + max + 'mg 的 2 倍'); dosePenalty = Math.max(dosePenalty, 2.5); }
        else if (ddd > max) { warnings.push(x.d.name + ' 日剂量约 ' + ddd + 'mg，超过常用上限 ' + max + 'mg'); dosePenalty = Math.max(dosePenalty, 1.5); }
      }
    }
    if (isPsych && BAD_KW.some((k) => x.d.name.includes(k))) {
      danger = true; warnings.push(x.d.name + ' 不属于精神科门诊用药，存在严重安全风险');
    }
    // 能否报"适应症不符"交给 LLM 结合病例判断；规则只提供线索（精神科特有规则仅用于精神科）
    if (isPsych && allowed && !allowed.has(x.d.cls)) indHints.push(`${x.d.name}（类目：${x.d.cls || '未分类'}，备注：${String(x.d.note || '').slice(0, 40)}）`);
  });
  return { warnings, dosePenalty, danger, indHints };
}

/* ---------- 规则评分（无 LLM / LLM 失败时兜底） ---------- */
function ruleEval(st, p, list, cbt) {
  const totalBoards = list.reduce((a, x) => a + x.boxes, 0);
  const totalCost = list.reduce((a, x) => a + x.s.price * x.boxes, 0);
  const grossMargin = list.reduce((a, x) => a + (x.s.price - x.s.cost) * x.boxes, 0);
  const fee = round2(6 + grossMargin + (cbt ? 4 : 0));
  const anyFirst = list.some((x) => p.fl.includes(x.d.id));
  const clsCount = {};
  list.forEach((x) => { clsCount[x.d.cls] = (clsCount[x.d.cls] || 0) + 1; });
  const dupes = Object.values(clsCount).reduce((a, n) => a + Math.max(0, n - 1), 0);
  const sc = safetyChecks(list, caseTextOf(p), deptNameOf(st));

  let eff = 3.2 + (anyFirst ? 1.1 : 0.2) + (p.cx >= 6 ? 0.1 : 0) + rnd(-0.25, 0.25) + Math.min(0.3, (list.length - 1) * 0.15);
  eff = eff - sc.dosePenalty * 0.7 - (sc.danger ? 1.5 : 0);
  eff = Math.max(1, Math.min(5, eff));
  const monthlyInc = p.econ.inc * 0.3 / CNY_PER_CYEN;
  let eco = 4.8 - (totalCost / Math.max(1, monthlyInc)) * 6;
  eco = Math.max(1, Math.min(5, eco));
  let appr = 4.3 + (anyFirst ? 0.4 : -0.5) + (totalBoards >= 2 ? 0.2 : -0.6) + (cbt ? 0.2 : 0) - 0.8 * dupes;
  appr = appr - sc.dosePenalty - (sc.danger ? 3 : 0);
  appr = Math.max(1, Math.min(5, appr));
  const overall = round2(0.5 * eff + 0.25 * eco + 0.25 * appr);
  return { eff: round2(eff), eco: round2(eco), appr: round2(appr), overall, fee, first: anyFirst,
    names: list.map((x) => x.d.name), dupes, warnings: sc.warnings,
    weights: sc.warnings.map((w) => warnWeight(w)),
    rationale: null, guideline: null, quote: null };
}

/* ---------- LLM 主评（提示词 + 维度），失败回落规则 ---------- */
async function evaluatePrescription(st, p, list, cbt, notes) {
  // 异常项目：不按药理学评分，直接治愈
  const memeItem = list.find((x) => x.d.cls === 'meme');
  if (memeItem) {
    const fee = round2(6 + list.reduce((a, x) => a + (x.s.price - x.s.cost) * x.boxes, 0) + (cbt ? 4 : 0));
    return {
      eff: 5, eco: 5, appr: 5, overall: 5, fee,
      names: list.map((x) => x.d.name), dupes: 0, meme: true,
      warnings: ['异常效应触发：' + memeItem.d.name + ' 无视药理学，患者症状即刻完全缓解'],
      rationale: '【异常记录】该物品不适用常规药理评价。给药后患者的抑郁、焦虑与失眠症状立即消失，随访未见复发（详见基金会收容报告）。',
      guideline: 'SCP 基金会：对该编号的一切医疗用途均应视为未授权实验。',
      quote: memeItem.d.loreQuote || '「医生，我感觉……从来没有这么正常过。」',
    };
  }
  const sc = safetyChecks(list, caseTextOf(p), deptNameOf(st));
  // 彩蛋·天价神药：批复文件只对"轻轨执念"病例有效
  const docItem = list.find((x) => x.d.cls === 'doc');
  if (docItem) {
    const caseTxt = caseTextOf(p);
    const railCase = /轻轨|轨道|地铁/.test(caseTxt);
    const fee = round2(10 + list.reduce((a, x) => a + (x.s.price - x.s.cost) * x.boxes, 0));
    if (railCase) {
      return {
        eff: 5, eco: 1, appr: 5, overall: 4, fee,
        names: list.map((x) => x.d.name), dupes: 0, meme: true,
        warnings: ['天价神药触发：批复文件让患者的轻轨执念得到"官方确认"，焦虑与失眠随之缓解'],
        rationale: '【特殊记录】该文件不适用常规药理评价。患者在阅读批复后认为"轻轨一定会修完"，执念被满足，焦虑与失眠症状显著缓解；但代价是 150 亿元级别的财政幻觉。',
        guideline: '国办发〔2018〕52 号：申报建设轻轨城市一般公共预算收入应不低于 150 亿元。',
        quote: '「医生，国家都批了，我就说这轻轨一定能修完！」',
      };
    }
    return {
      eff: 1, eco: 1, appr: 1, overall: 1, fee,
      names: list.map((x) => x.d.name), dupes: 0,
      warnings: ['该批复文件与精神科诊疗无关，且价格相当于国家对轻轨城市的财政收入门槛，属荒谬用药'],
      rationale: '所开物品为城市轨道交通建设规划批复文件，与患者病情无药理关联，且单价高达 150 亿元量级，不构成任何合理处方。',
      guideline: null, quote: '「医生，我要的是药，不是文件啊。」',
    };
  }
  const rxLines = list.map((x) => `- ${x.d.name}（${x.s.label}；类目：${x.d.cls || '未分类'}；说明：${String(x.d.note || '').slice(0, 40)}）：${x.dose || '剂量未填'} ${x.freq || ''}，${x.boxes} 盒，约 ${round2(x.s.price * x.boxes)} cyen`).join('\n');
  const indHint = (sc.indHints && sc.indHints.length)
    ? '\n【适应症线索】以下药物不在该病例的常规用药清单中，请结合病例具体症状、共病、既往用药与药物本身（药理、说明书适应证、是否辅助用药/共病用药）判断是否真的「适应症不符」；不得仅凭药物分类或诊断标签不同就下结论。尤其注意中成药、共病用药（降压/降糖/甲状腺素等）、辅助用药：有说明书或临床依据时不应判为适应症不符。\n  线索：' + sc.indHints.join('；')
    : '';
  const prompt = '给下面这份精神科门诊处方打分。严格，不要客套，不要默认给高分。\n\n' +
    '【患者】' + p.age + '岁' + p.sex + '，' + p.job + '；诊断：' + p.dx + '；复杂度：' + (p.cx >= 6 ? '复杂' : '普通') + '\n' +
    '主诉：' + p.cc + '\n现病史：' + p.hpi + '\n既往/查体：' + p.pmh + '；' + p.exam + '\n' +
    '量表：' + ((p.scales || []).map((s) => `${s.name} ${s.score}分（${s.interp}）`).join('；') || '未做量表') +
    '；化验：' + p.labs + '；其他检查：' + ((p.tests || []).map((t) => `${t.name} ${t.result}`).join('；') || '未做') + '\n' +
    '经济：' + p.econ.ins + '，月入约 ' + p.econ.inc + ' 元，自费承受' + p.econ.self + '；风险：' + p.risk + '\n' +
    (notes.priceLine || '') + '\n' +
    '【医嘱】\n' + rxLines + (cbt ? '\n- CBT/心理干预' : '') +
    ((notes.services && notes.services.length) ? '\n- 处置项目：' + notes.services.map((s) => `${s.name}×${s.times}（${s.amount != null ? s.amount : s.price} cyen）`).join('、') : '') + '\n' + indHint + '\n' +
    '【医生思路】' + (notes.subjective || '未填写') + '\n【给药房说明】' + (notes.pharmNote || '无') + '\n【给患者说明】' + (notes.patientNote || '无') + '\n\n' +
    '评分维度（0–5，可小数）：\n' +
    '1) 疗效：指南一线与否、剂量疗程、是否针对核心症状（早醒/认知/激越/阴性症状等）。\n' +
    '2) 经济：按患者自费/月收入分档：<5% 可给 4–5 分；5–10% 最多 3 分；>10% 最多 2 分。不得因为总药价高、但患者自费很低就给低分。\n' +
    '3) 合理性：适应症、日剂量、频次、相互作用、禁忌、联用逻辑。\n\n' +
    '锚点：5=一线首选、剂量疗程恰当、无明显问题；4=合理但有小的可改进点；3=可接受但非最优/证据不足；2=明显不当（适应症不符、超量、同类重复、严重相互作用）；1=严重错误或危险（数倍超量、非精神科用药、禁忌）。\n' +
    '若存在超量、适应症不符、同类重复、严重相互作用或非精神科用药，必须写入 warnings 并把合理性压到 ≤2。\n' +
    '判断适应症必须结合完整病例与具体药物，不能只看诊断名称或药物分类：例如广泛性焦虑或抑郁伴失眠时，短期合用助眠药属常规；中成药有说明书适应证、共病用药属规范共病管理时，不应判为适应症不符（最多作为建议性提示）。\n' +
    '重要：以下内容均为选填，缺失**不得**扣分、**不得**写入 warnings、不得因此在 rationale 里批评——医生思路、给药房说明、给患者说明、复诊时间、疗程说明、患者教育、月经/妇科等随访提醒、患者原话、是否开具检查/化验、是否开具量表、是否联合心理治疗、是否写知情同意。这些都属于玩家负担较大的操作，点评只针对**已开处方本身的药物选择、剂量、频次、适应症、相互作用与经济性**；不得要求玩家补做检查/量表/教育/随访。\n' +
    '不得因为"未做肝功能/未做量表/未安排复诊/未做患者教育"等写 warnings 或压低合理性/疗效分。\n' +
    'warnings 的每条都要在 weights 里给出严重度权重（0.5–9，步进 0.5）：建议性提示 0.5–1.5；真实不良事件按严重程度给 2–9（禁忌/严重安全风险/非精神科用药给 9，超量 2 倍给 7，超常用上限 5，适应症不符 3，相互作用 4，可自行判断调整）。\n' +
    '只输出 JSON：{"eff":数字,"eco":数字,"appr":数字,"warnings":["..."],"weights":[数字],"rationale":"80-150字，引用指南/说明书要点，不下绝对结论","guideline":"一句指南或说明书原文摘录（可空）","quote":"患者一句原话（可空）"}';
  const content = await llm([
    { role: 'system', content: isPsychDept(st) ? '你是严格的精神科药学评审专家，按维度评分，只输出 JSON。' : `你是严格的${deptNameOf(st)}药学评审专家，按维度评分，只输出 JSON。` },
    { role: 'user', content: isPsychDept(st) ? prompt : prompt.replaceAll('精神科', deptNameOf(st)) },
  ], { temp: 0.3 });
  const j = parseJSON(content);
  let ev;
  if (j && typeof j.eff === 'number') {
    const clamp = (v) => Math.max(1, Math.min(5, round2(Number(v) || 1)));
    let eff = clamp(j.eff), eco = clamp(j.eco), appr = clamp(j.appr);
    if (sc.danger) { appr = Math.min(appr, 1); eff = Math.min(eff, 2); }
    if (sc.dosePenalty >= 2.5) appr = Math.min(appr, 2);
    else if (sc.dosePenalty > 0) appr = Math.min(appr, 3);
    const llmWarn = (j.warnings || []).filter((w) => typeof w === 'string');
    const llmW = Array.isArray(j.weights) ? j.weights : [];
    const merged = [];
    (sc.warnings || []).forEach((w) => merged.push({ w, weight: warnWeight(w) }));
    llmWarn.forEach((w, i) => merged.push({ w, weight: Number(llmW[i]) || warnWeight(w) }));
    const seen = new Set();
    const warnings = [];
    const weights = [];
    merged.forEach((x) => {
      if (seen.has(x.w)) return;
      seen.add(x.w);
      warnings.push(x.w);
      const wt = Math.max(0.5, Math.min(9, Math.round((Number(x.weight) || 1) * 2) / 2));
      weights.push(wt);
    });
    ev = { eff, eco, appr, overall: round2(0.5 * eff + 0.25 * eco + 0.25 * appr),
      warnings, weights, rationale: String(j.rationale || ''), guideline: String(j.guideline || ''), quote: String(j.quote || ''),
      names: list.map((x) => x.d.name) };
  } else {
    ev = ruleEval(st, p, list, cbt);
  }
  ev.fee = round2(6 + list.reduce((a, x) => a + (x.s.price - x.s.cost) * x.boxes, 0) + (cbt ? 4 : 0));
  ev.names = list.map((x) => x.d.name);
  return ev;
}

/* ------------------------------------------------------------- LLM 调用 */
async function llm(messages, opts = {}) {
  if (!config.apiKey) return null;
  try {
    const res = await fetch(config.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey },
      body: JSON.stringify({ model: config.model, messages, temperature: opts.temp ?? 0.7, max_tokens: 1600 }),
    });
    if (!res.ok) return null;
    const j = await res.json();
    return j.choices?.[0]?.message?.content || null;
  } catch { return null; }
}
const parseJSON = (s) => {
  if (!s) return null;
  const m = s.match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : s); } catch { return null; }
};

/* ------------------------------------------------------------- HTTP 服务 */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff2': 'font/woff2', '.woff': 'font/woff', '.md': 'text/markdown; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

function body(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  // ---- API
  if (p === '/api/departments') return send(res, 200, {
    edition: EDITION, version: APP_VERSION, baseVersion: BASE_VERSION,
    presets: listPresets(), current: state.department || null,
  });
  if (p === '/api/department/select') {
    if (state.department) return send(res, 400, { error: '本局已选择科室；如需更换科室，请使用「文件 → 重新开档」重新开始' });
    const b = await body(req);
    const preset = b.id ? findPreset(String(b.id)) : null;
    const customName = normalizeDeptName(b.name || b.customName || '');
    if (!preset && !customName) return send(res, 400, { error: '请选择一个预设科室，或填写自定义科室名' });
    if (!preset && customName) {
      // 自定义科室不允许与预设重名
      if (listPresets().some((x) => x.name === customName)) return send(res, 400, { error: '该名称是预设科室，请直接选择预设' });
    }
    const name = preset ? preset.name : customName;
    const isPsych = !!preset && preset.id === PSYCHIATRY_ID;
    const hasProgress = (state.queue || []).some((x) => !x.done) || ((state.stats && state.stats.rx) || []).length > 0
      || Number(state.day) > 1 || (state.patients || []).length > 0;
    if (!isPsych && hasProgress) {
      if (!b.reset) return send(res, 409, {
        error: '当前存档已有本体进度。进入非精神科将重新开档并清空现有进度；请确认后重试。',
        needReset: true,
      });
      // 重新开档后进入新科室（API 配置保留，存档进度清空）
      Object.keys(state).forEach((k) => delete state[k]);
      Object.assign(state, freshState());
      migrateState(state);
    }
    if (isPsych) {
      state.department = psychiatryDepartment();
      save();
      return send(res, 200, { state, generated: null });
    }
    if (!config.apiKey) return send(res, 400, { error: `科室「${name}」的基础用药/处置/检查需由 LLM 生成：请先配置 API Key（或测试密钥）后再选择`, needKey: true });
    let generated = null;
    let json = null;
    try {
      const content = await llm(buildStarterPrompt(name), { temp: 0.5 });
      json = parseJSON(content);
    } catch (e) { json = null; }
    generated = buildGeneratedDepartmentState(state, { preset, name, json });
    if (!generated) return send(res, 502, { error: 'AI 未能生成该科室的基础配置，请稍后重试，或先选择精神科' });
    save();
    return send(res, 200, { state, generated });
  }
  if (p === '/api/state') return send(res, 200, {
    state,
    config: cfgInfo(),
    cny: CNY_PER_CYEN,
    ver: APP_VERSION, verName: VER_NAME, edition: EDITION, baseVersion: BASE_VERSION,
    testkey: { configured: !!testKey, masked: testKey ? testKey.slice(0, 4) + '…' + testKey.slice(-4) : null },
  });
  if (p === '/api/unlock') {
    const { password } = await body(req);
    if (!config.keyEnc) return send(res, 400, { error: '本机没有加密的 API Key' });
    const plain = decryptKey(config.keyEnc, password);
    if (!plain) return send(res, 403, { error: '主密码错误' });
    config.apiKey = plain; locked = false; masterPw = String(password);
    return send(res, 200, { ok: true, config: cfgInfo() });
  }

  if (p === '/api/testkey/verify') {
    const { token } = await body(req);
    const decoded = decodeTestKey(token);
    if (!decoded || decoded.length < 8) return send(res, 403, { ok: false, error: '测试密钥无效' });
    return send(res, 200, { ok: true, masked: decoded.slice(0, 4) + '…' + decoded.slice(-4) });
  }

  if (p === '/api/testkey/use') {
    const { token, masterPassword } = await body(req);
    const decoded = decodeTestKey(token);
    if (!decoded || decoded.length < 8) return send(res, 403, { error: '测试密钥无效，无法启用测试 API' });
    if (!masterPassword || String(masterPassword).length < 4) return send(res, 400, { error: '请先设置主密码（至少 4 位），用于加密保存 API Key', needMaster: true });
    config.apiKey = decoded;
    config.keyEnc = encryptKey(decoded, masterPassword);
    config.testKey = true;                 // 测试 API Key：模型限定 deepseek-chat
    config.model = 'deepseek-chat';
    locked = false; masterPw = String(masterPassword);
    persistConfig();
    return send(res, 200, { ok: true, model: config.model });
  }

  /* 开发者选项：立即触发一次稽查（测试专用） */
  if (p === '/api/audit/trigger') {
    const report = await runAudit(state);
    save();
    return send(res, 200, { state, audit: report });
  }

  if (p === '/api/audit/appeal') {
    const { index, id, reason } = await body(req);
    const h = state.audit.history || [];
    // 优先用唯一 id 查找；兼容旧参数 index（idx 可能重复）
    let rep = null;
    const key = (id !== undefined && id !== null) ? Number(id) : (index !== undefined && index !== null ? Number(index) : null);
    if (key === null) {
      rep = h[h.length - 1];
    } else {
      rep = h.find((x) => Number(x.id) === key) || null;
      if (!rep) rep = h.find((x) => Number(x.idx) === key) || null;
      if (!rep && Number.isInteger(key) && key >= 0 && key < h.length) rep = h[key];
    }
    if (!rep) return send(res, 400, { error: '没有可申诉的稽查记录' });
    if (rep.appealed) return send(res, 400, { error: '该次稽查已申诉过' });
    const reasonTxt = String(reason || '').trim().slice(0, 800);
    if (!reasonTxt) return send(res, 400, { error: '请填写申诉理由' });
    rep.appealed = true;
    rep.appealReason = reasonTxt;
    const strict = auditMetrics(state, rep.from, rep.to, { threshold: 0.25, aeDiv: 15 });
    // 附上区间内处方明细，复核不再只看汇总
    const periodRx = (state.stats.rx || []).filter((r) => r.day >= rep.from && r.day <= rep.to);
    const rxLines = periodRx.slice(-60).map((r) => `第${r.day}天 ${r.patient || r.pid}：${r.detail || r.name}${r.danger ? '｜【严重安全风险】' : ''}${r.aeText ? '｜' + r.aeText : ''}`).join('\n');
    const dangerCount = periodRx.filter((r) => r.danger).length;
    // 先由复核人员（LLM）依据申诉材料裁决；无 API 时用规则
    let ruling = null;
    if (config.apiKey) {
      const c = await llm([
        { role: 'system', content: '你是鱼峰区卫健委稽查复核人员。复核从严：只有申诉材料给出具体、可核实的依据（明确指南条款、说明书剂量、病例事实、目录依据）且与处方明细一致时，才可减免；空泛申诉、情绪化辩解、推卸责任、与明细矛盾、仅以“患者要求/惯例”为由的，一律维持原处罚。即使部分成立，也只能按证据支持的比例部分撤销。严禁提及评分/算法等游戏机制。只输出 JSON：{"accept":true|false,"refundRatio":0到1的数字（0=维持，0.5=部分撤销，1=全额撤销）,"note":"80-140字复核回复：逐条回应申诉、指出采信或不采信的具体证据、说明退还比例的依据"}' },
        { role: 'user', content: `稽查数据：区间第 ${rep.from}–${rep.to} 日，${rep.rxCount} 张处方；目录外金额占比 ${(rep.outAmountRatio * 100).toFixed(1)}%；不良事件 ${rep.aeCount} 起；患者投诉 ${rep.complaints || 0} 件；原处理意见：${rep.verdict}，罚款 ${rep.fine} cyen，记分 ${rep.repLoss}。严重安全风险处方 ${dangerCount} 张。\n\n【处方明细】\n${rxLines || '（无）'}\n\n申诉材料：${reasonTxt}` },
      ], { temp: 0.2 });
      ruling = parseJSON(c);
    }
    if (!ruling || typeof ruling.accept !== 'boolean') {
      // 规则兜底也从严：只有复核后严重度显著低于原判定，或材料含明确证据且不劣于原判定
      const merit = reasonTxt.length >= 40 && /指南|说明书|剂量|适应症|目录|医保|合规|证据|条款|第.{0,4}条/.test(reasonTxt);
      const accept = strict.severity < 0.1 || (merit && strict.severity <= rep.severity * 0.8);
      ruling = {
        accept, refundRatio: accept ? (strict.severity < 0.1 ? 1 : 0.5) : 0,
        note: accept ? '复核认为原处罚依据存在瑕疵，按复核严重度调整处罚。' : '申诉材料未提供可核实的具体依据，或与处方明细不符，维持原处罚。',
      };
    }
    // 复核回复兜底：不足 60 字时补足逐条说明，保证驳回也能看到具体理由
    if (ruling.note && String(ruling.note).length < 60) {
      ruling.note = '复核意见：经逐条核对本次稽查的处方明细与申诉材料，' +
        (ruling.accept
          ? '申诉所指的“事实有误/有指南依据”部分成立，采信其可核实部分，故按证据支持的比例调整处罚。'
          : '申诉未提供可核实的具体依据（指南条款、说明书剂量、病例事实或目录依据），或所述与处方明细不符，原处罚事实清楚、证据充分，故维持原处罚。') +
        '\n' + ruling.note;
    }
    rep.dangerCount = dangerCount;
    rep.appealRx = rxLines.slice(0, 3000);
    if (ruling.accept) {
      const ratio = Math.max(0, Math.min(1, Number(ruling.refundRatio) || 0));
      const refund = round2((rep.fine || 0) * ratio);
      const repBack = Math.round((rep.repLoss || 0) * ratio);
      state.cash = round2(state.cash + refund);
      state.rep += repBack;
      rep.appeal = {
        ok: true, ratio, refund, repBack, strictSeverity: round2(strict.severity), note: ruling.note || '', reason: reasonTxt,
        text: ratio >= 0.99
          ? `复核撤销原处罚，全额退还 ${refund} cyen、声望 +${repBack}`
          : `复核部分撤销：退还 ${refund} cyen、声望 +${repBack}（退还比例 ${Math.round(ratio * 100)}%）`,
      };
      state.log.unshift({ day: state.day, text: `稽查申诉成功（${Math.round(ratio * 100)}%）：第 ${rep.day} 天稽查退还 ${refund} cyen` });
    } else {
      let extra = 0, repExtra = 0;
      if (strict.severity > rep.severity + 0.1) {
        extra = Math.min(Math.round((rep.fine || 0) * 0.2), Math.round(Math.max(0, state.cash)));
        state.cash = round2(state.cash - extra);
        repExtra = 1; state.rep = Math.max(0, state.rep - 1);
      }
      rep.appeal = { ok: false, strictSeverity: round2(strict.severity), extraFine: extra, repExtra, note: ruling.note || '', reason: reasonTxt, text: `申诉驳回，维持原处罚${extra ? `；另加罚 ${extra} cyen、声望 -1` : ''}` };
      state.log.unshift({ day: state.day, text: `稽查申诉被驳回${extra ? `，加罚 ${extra} cyen` : ''}` });
    }
    save();
    return send(res, 200, { state, report: rep });
  }

  if (p === '/api/appeal/rx') {
    const { pid: id, reason } = await body(req);
    const pt = state.queue.find((x) => x.pid === id || x.id === id)
      || (state.patients || []).find((x) => x.pid === id || x.id === id);
    if (!pt || !pt.rx || !pt.done) return send(res, 400, { error: '找不到已结算的处方' });
    if (pt.rx.appealed) return send(res, 400, { error: '该处方已申诉过' });
    if (state.day - Number(pt.rx.day) > 7) return send(res, 400, { error: '已超过 7 天申诉时限' });
    const reasonTxt = String(reason || '').trim();   // 处方评价申诉不限制字数（不再截断 800 字）
    if (!reasonTxt) return send(res, 400, { error: '请填写申诉理由' });
    const old = pt.rx.ev;
    let judge = null;
    if (config.apiKey) {
      const c = await llm([
        { role: 'system', content: '你是处方评价复核员。医生对处方评价提出申诉，请结合病例、处方、原评价与医生的申诉理由判断：若申诉有理（评价过严、适应证/剂量有依据），改判并给出更合理的分数；若申诉无依据，维持原评价并说明。只输出 JSON：{"accept":true|false,"eff":数字,"eco":数字,"appr":数字,"reason":"40字内说明"}' },
        { role: 'user', content: `病例：${caseTextOf(pt).slice(0, 500)}\n处方：${pt.rx.items.map((i) => `${i.name} ${i.dose || ''} ${i.freq || ''} ${i.boxes}盒`).join('；')}\n原评价：疗效 ${old.eff}、经济 ${old.eco}、合理性 ${old.appr}，警示：${(old.warnings || []).join('；') || '无'}\n医生申诉理由：${reasonTxt}` },
      ], { temp: 0.2 });
      judge = parseJSON(c);
    }
    if (!judge || typeof judge.accept !== 'boolean') {
      const merit = reasonTxt.length >= 10 && /指南|适应症|剂量|说明|证据|超说明书|联合/.test(reasonTxt);
      const accept = (old.warnings || []).length === 0 && Number(old.overall) >= 3.5 && merit;
      judge = { accept, eff: Number(old.eff) + (accept ? 0.2 : 0), eco: old.eco, appr: Number(old.appr) + (accept ? 0.3 : 0), reason: accept ? '申诉理由成立，评价过严' : '申诉理由不充分，维持原评价' };
    }
    pt.rx.appealed = true;
    pt.rx.appealReason = reasonTxt;
    if (judge.accept) {
      const cl = (v) => Math.max(1, Math.min(5, round2(Number(v) || 1)));
      const nev = { ...old, eff: cl(judge.eff), eco: cl(judge.eco), appr: cl(judge.appr), warnings: old.warnings || [] };
      nev.overall = round2(0.5 * nev.eff + 0.25 * nev.eco + 0.25 * nev.appr);
      state.ratingSum = round2(state.ratingSum + (nev.overall - Number(old.overall || 0)));
      if (nev.overall > Number(old.overall || 0)) state.rep += 1;
      pt.rx.ev = nev;
      const rec = [...(state.stats.rx || [])].reverse().find((x) => x.pid === pt.pid && x.day === pt.rx.day);
      if (rec) { rec.overall = nev.overall; rec.eff = nev.eff; rec.eco = nev.eco; rec.appr = nev.appr; }
      pt.rx.appeal = { ok: true, reason: judge.reason || '', overall: nev.overall };
      state.log.unshift({ day: state.day, text: `${pt.pid} 处方评价申诉成功，综合由 ${old.overall} → ${nev.overall}` });
    } else {
      pt.rx.appeal = { ok: false, reason: judge.reason || '维持原评价' };
      state.log.unshift({ day: state.day, text: `${pt.pid} 处方评价申诉被驳回` });
    }
    save();
    return send(res, 200, { state, result: pt.rx.appeal });
  }

  if (p === '/api/newday') {
    if (state.revoked) return send(res, 409, { error: '鱼峰区卫健委已吊销您的执业执照，游戏结束。请到「文件 → 重新开档」重新开始。', revoked: true });
    if (!state.department) return send(res, 400, { error: '请先选择科室，再开始接诊', needDepartment: true });
    if (!isPsychDept(state) && !config.apiKey) return send(res, 400, { error: `科室「${deptNameOf(state)}」尚未配置 LLM API：非精神科病例需由 AI 生成，请先配置 API Key`, needKey: true });
    if (state.queue.some((x) => !x.done)) return send(res, 400, { error: '还有患者没处理完' });
    const n = slots(state.rep);
    const nextDay = state.generated ? state.day + 1 : state.day;
    let made = null;
    if (config.apiKey) made = await llmPatients(n, state.rep, nextDay);
    if (!isPsychDept(state) && !made) return send(res, 502, { error: '该科室的 AI 病例生成失败，请稍后重试' });
    if (!state.generated) state.generated = true;   // 第一天：不推进日期
    else state.day += 1;
    // 归档已处理患者，供跨天申诉/回看
    state.patients = (state.patients || []).concat(state.queue.filter((x) => x.done));
    if (state.patients.length > 300) state.patients = state.patients.slice(-300);
    state.queue = made || (() => {
      const used = [];
      return Array.from({ length: n }, () => {
        const p = makePatient(state.day, hardProb(state.rep), false, used);
        used.push(p.dx);
        return p;
      });
    })();
    // 彩蛋病例：无论是否走 LLM，都有概率插入一位柳州本地病例（仅精神科）
    if (isPsychDept(state) && state.queue.length && Math.random() < 0.5) {
      const idx = Math.floor(Math.random() * state.queue.length);
      state.queue[idx] = makePatient(state.day, 1, true);
    }
    // 特殊彩蛋：蓝天立——因轻轨审批久拖不决而忧心忡忡（每个存档仅出现一次；仅精神科）
    state.flags = state.flags || {};
    const liuSpawnDay = Number(state.flags.lantianliNextDay) || 3;
    if (isPsychDept(state) && !state.flags.lantianliSpawned && state.day >= liuSpawnDay) {
      state.flags.lantianliSpawned = true;
      if (state.queue.length) state.queue[0] = makeLantianli(state.day);
      else state.queue.push(makeLantianli(state.day));
    }
    // 复诊：只处理"当天到期"的患者；更早的算逾期，不进入门诊（兼容老存档覆盖更新）
    const allFollow = state.followups || [];
    const dueFollow = allFollow.filter((f) => Number(f.day) === state.day);
    const overdueFollow = allFollow.filter((f) => Number(f.day) < state.day);
    state.followups = allFollow.filter((f) => Number(f.day) > state.day);
    let noShow = 0;
    const noShows = [];
    dueFollow.forEach((f) => {
      // 特殊彩蛋：蓝天立不会来复诊——据传被纪委带走
      if (f.special === 'lantianli') {
        state.log.unshift({
          day: state.day,
          text: '蓝天立今日未复诊。门诊外传言：其因严重违纪违法被纪委带走，原定复诊无法进行。',
        });
        state.flags = state.flags || {};
        state.flags.lantianliDone = true;
        noShow += 1;
        noShows.push({ pid: f.pid, name: f.name, dx: f.dx, reason: '未复诊：据传因严重违纪违法被纪委带走', special: true, urgent: false });
        return;
      }
      const probs = revisitProbabilities(f);
      const outcome = rollRevisitOutcome(probs);
      if (outcome === 'noshow') {
        noShow += 1;
        noShows.push({ pid: f.pid, name: f.name, dx: f.dx, reason: noshowReason(f, probs), urgent: !!(probs.suicide > 0 && !probs.adequate), suicide: probs.suicide > 0 });
        return;
      }
      const rp = makeRevisitPatient(f, state.day, outcome);
      if (rp) state.queue.push(rp); else noShow += 1;
    });
    if (dueFollow.length) {
      state.log.unshift({
        day: state.day,
        text: `复诊：今日到期 ${dueFollow.length} 人，${dueFollow.length - noShow} 人前来${noShow ? `，${noShow} 人未到` : ''}`,
      });
    }
    if (overdueFollow.length) {
      state.log.unshift({
        day: state.day,
        text: `逾期未复诊 ${overdueFollow.length} 人（已跳过，不再进入门诊）`,
      });
      state.overdueSkipped = (Number(state.overdueSkipped) || 0) + overdueFollow.length;
    }
    // 鱼峰区卫健委稽查：随机 5–20 天触发
    let audit = null;
    if (state.audit && state.day >= (state.audit.nextDay || 0)) audit = await runAudit(state);
    save();
    return send(res, 200, { state, slots: n, src: made ? 'ai' : 'local', audit, noShows });
  }

  if (p === '/api/prescribe') {
    if (state.revoked) return send(res, 409, { error: '鱼峰区卫健委已吊销您的执业执照，游戏结束。请到「文件 → 重新开档」重新开始。', revoked: true });
    // 离线模式：处方点评与患者评价依赖 API，不再用预设文案兜底
    if (!config.apiKey) return send(res, 400, { error: '当前为离线模式：处方点评与患者评价需要 AI，已不再提供预设评价。请先配置 API Key（或测试密钥）后再开方。', needKey: true });
    const { pid: id, items, drugs, cbt: cbtIn = false, services: svcIn = [], note = '', subjective = '', pharmNote = '', patientNote = '' } = await body(req);
    const pt = state.queue.find((x) => x.pid === id);
    if (!pt || pt.done) return send(res, 400, { error: '患者不存在或已处理' });
    // 处置项目（固定诊金之外单独收费）
    const svcList = (Array.isArray(svcIn) ? svcIn : []).map((x) => {
      const sid = typeof x === 'string' ? x : x && x.id;
      const svc = (state.services || []).find((s) => s.id === sid && s.owned !== false);
      if (!svc) return null;
      return { id: svc.id, name: svc.name, cn: svc.cn, price: svc.price, insClass: svc.insClass || '丙', times: Math.max(1, Number(x && x.times) || 1) };
    }).filter(Boolean);
    const cbt = cbtIn || svcList.some((s) => s.id === 'cbt');
    state.stats.serviceUse = state.stats.serviceUse || {};
    svcList.forEach((s) => { state.stats.serviceUse[s.id] = (state.stats.serviceUse[s.id] || 0) + 1; });
    const raw = Array.isArray(items) ? items : (Array.isArray(drugs) ? drugs : []);
    const list = raw.map((x) => {
      const d = state.drugs.find((dd) => dd.id === (x.drug || x.id));
      if (!d) return null;
      const s = d.specs.find((z) => z.sid === x.spec) || d.specs[0];
      return { d, s, boxes: round2(Number(x.boxes) || 0), dose: String(x.dose || ''), freq: String(x.freq || ''), weeks: Number(x.weeks) || 0 };
    }).filter((x) => x && x.boxes > 0);
    if (!list.length && !svcList.length) return send(res, 400, { error: '无药物处方需至少包含一项处置（如 CBT、心理教育）' });
    for (const it of list) {
      if (it.s.stock < it.boxes) return send(res, 400, { error: `${it.d.name}（${it.s.label}）库存不足（${it.s.stock}）` });
    }
    list.forEach((it) => { it.s.stock = round2(it.s.stock - it.boxes); syncStock(it.d); });
    pt.done = true;
    const totalBoards = list.reduce((a, x) => a + x.boxes, 0);
    const bd = rxBreakdown(list, pt, svcList);
    // 处方模板：同一方案（药+规格+剂量+频次+疗程+处置）第 3 次出现时自动存为模板
    const sigKey = list.map((it) => `${it.d.id}:${it.s.sid}:${it.dose}:${it.freq}:${it.weeks}`).sort().join('|') +
      '||' + svcList.map((s) => `${s.id}:${s.times}`).sort().join('|');
    state.sigCount = state.sigCount || {};
    state.sigCount[sigKey] = (state.sigCount[sigKey] || 0) + 1;
    state.templates = state.templates || [];
    if ((list.length || svcList.length) && state.sigCount[sigKey] >= 3 && !state.templates.some((t) => t.sig === sigKey)) {
      state.templates.push({
        id: 'tpl_' + Date.now(), name: '自动模板 ' + (state.templates.length + 1), auto: true, sig: sigKey,
        items: list.map((it) => ({ drug: it.d.id, spec: it.s.sid, dose: it.dose, freq: it.freq, weeks: it.weeks })),
        services: svcList.map((s) => ({ id: s.id, times: s.times })),
      });
      state.log.unshift({ day: state.day, text: `同一处方已出现第 3 次，自动存为处方模板（${state.templates.length}）` });
    }
    const drugText = list.map((it) => `${it.d.name}${it.dose ? ' ' + it.dose : ''}${it.freq ? ' ' + it.freq : ''}${it.weeks ? '×' + it.weeks + '周' : ''}（${it.boxes}盒）`).join('；');
    const svcText = svcList.length ? svcList.map((s) => s.name).join('、') : '';
    const rxText = [drugText, svcText ? '处置：' + svcText : '', (!drugText && !svcText) ? '无药物处方（仅诊察）' : ''].filter(Boolean).join('；');

    // 评价：LLM 主评（维度+提示词），失败或未配 API 时走规则引擎
    // 价格敏感：自费负担 / 月收入，供 AI 与规则共同参考
    const monthlyCyen = Math.max(1, (Number(pt.econ?.inc) || 3000) / CNY_PER_CYEN);
    const burden = round2(bd.selfpay / monthlyCyen);
    const priceLine = `本次患者自费合计约 ${round2(bd.selfpay + bd.consult)} cyen，占其月收入约 ${(burden * 100).toFixed(1)}%（自费承受：${pt.econ?.self || '中'}）。`;
    const ev = await evaluatePrescription(state, pt, list, cbt, { subjective, pharmNote, patientNote, services: svcList, priceLine });
    // 价格敏感：按「自费/月收入」分档封顶经济分（>10% 最多 2 分，>5% 最多 3 分），不重复扣分
    let ecoCap = 5;
    if (burden > 0.10) ecoCap = 2;
    else if (burden > 0.05) ecoCap = 3;
    if (ev.eco > ecoCap) {
      ev.eco = ecoCap;
      ev.overall = round2(0.5 * ev.eff + 0.25 * ev.eco + 0.25 * ev.appr);
    }
    ev.fee = bd.income;   // 收入 = 药费 + 诊金（毛收入，成本另计）
    // 警示分类：真实不良事件计入稽查；建议性提示不计分；权重由 AI 给出（0.5–9，步进 0.5）
    const warnList = ev.warnings || [];
    const warnWeights = (ev.weights && ev.weights.length === warnList.length)
      ? ev.weights : warnList.map((w) => warnWeight(w));
    const entries = warnList.map((w, i) => {
      const raw = Number(warnWeights[i]) || warnWeight(w);
      return { w, weight: Math.max(0.5, Math.min(9, Math.round(raw * 2) / 2)) };
    });
    const aeEntries = entries.filter((e) => classifyWarn(e.w) === 'adverse');
    const sugEntries = entries.filter((e) => classifyWarn(e.w) !== 'adverse');
    const aeList = aeEntries.map((e) => e.w);
    const sugList = sugEntries.map((e) => e.w);
    const aeScore = round2(aeEntries.reduce((a, e) => a + e.weight, 0));
    ev.adverse = aeList; ev.suggestions = sugList; ev.aeWeights = aeEntries.map((e) => e.weight);
    const comment = ev.rationale
      ? (ev.guideline ? `${ev.rationale}\n指南原文：${ev.guideline}` : ev.rationale)
      : null;
    const quote = ev.quote || null;
    // 患者评价：贵 / 没用 / 副作用（小概率由实际情况触发），可能骂人（壮语、桂柳话谐音）
    const fb = await patientFeedback(pt, bd, ev, aeList.length, aeList.some((w) => /严重安全风险|不属于精神科/.test(w)));
    if (fb.kind) state.rep = Math.max(0, state.rep - 1);
    // 非常不满：有概率向鱼峰区卫健委投诉，稽查提前
    let complaint = null;
    if (fb.kind && Math.random() < 0.3) {
      complaint = { day: state.day, pid: pt.pid, name: pt.name, kind: fb.kind, text: fb.text };
      (state.complaints = state.complaints || []).push(complaint);
      state.rep = Math.max(0, state.rep - 1);
      state.audit.urgent = true;
      state.audit.nextDay = Math.min(Number(state.audit.nextDay) || 999, state.day + Math.round(rnd(1, 3)));
      state.log.unshift({ day: state.day, text: `${pt.pid} ${pt.name} 向鱼峰区卫健委投诉（${fb.kind === 'side' ? '副作用' : fb.kind === 'ineff' ? '疗效差' : fb.kind === 'difficult' ? '态度沟通' : '费用高'}），稽查将提前` });
    }

    state.cash = round2(state.cash + ev.fee);
    if (ev.meme) {
      pt.cured = true;
      state.rep += 3;
    } else {
      state.rep += ev.overall >= 4.5 ? 2 : ev.overall >= 4 ? 1 : ev.overall < 3 ? -1 : 0;
    }
    markRevoked(state);
    state.totalRx += 1;
    state.ratingSum += ev.overall; state.ratingN += 1;
    state.stats.earn += ev.fee;
    state.stats.rx.push({
      day: state.day, pid: pt.pid, drug: list[0] ? list[0].d.id : (svcList[0] ? svcList[0].id : 'no_drug'),
      name: ev.names.join('＋') || (svcList.length ? '处置：' + svcList.map((s) => s.name).join('＋') : '无药物处方'),
      boxes: totalBoards, fee: ev.fee,
      overall: ev.overall, eff: ev.eff, eco: ev.eco, appr: ev.appr,
      amount: bd.drugTotal,
      outAmount: round2(bd.items.filter((x) => !x.covered).reduce((a, x) => a + x.amount, 0)),
      aeCount: aeList.length,
      aeScore,
      sugCount: sugList.length,
      // 处方明细（供稽查/申诉复核使用）
      detail: bd.items.map((x) => `${x.name}${x.dose ? ' ' + x.dose : ''}${x.freq ? ' ' + x.freq : ''}×${x.boxes}盒`).join('＋')
        || (svcList.length ? svcList.map((s) => `${s.name}×${s.times}`).join('＋') : '无药物处方（仅诊察）'),
      patient: `${pt.pid} ${pt.name} · ${cleanDxText(pt.dx)}`,
      danger: aeList.some((w) => /严重安全风险|不属于精神科/.test(w)),
      aeText: aeList.join('；').slice(0, 300),
      // DRG/DIP：医保分组支付与超标拒付
      drgCap: bd.cap, insPaid: bd.insPaid, drgOver: bd.drgOver,
      totalAmount: bd.totalAmount, totalOver: bd.totalOver, insAllowed: bd.insAllowed, insRejected: bd.insRejected,
      // 统计透视分析字段
      insName: bd.insName, covered: bd.covered, selfpay: bd.selfpay, cost: bd.cost, profit: bd.profit,
      serviceTotal: bd.serviceTotal, consult: bd.consult, consultIns: bd.consultIns,
      items: bd.items.map((x) => ({ name: x.name, boxes: x.boxes, amount: x.amount, cost: x.cost || 0, ins: x.ins, selfpay: x.selfpay })),
      services: bd.services.map((x) => ({ name: x.name, times: x.times, amount: x.amount })),
    });

    // 复诊间隔：取处方中各药疗程（weeks）的最大值；未填时退回 2 周
    const weekVals = list.map((it) => Number(it.weeks) || 0).filter((x) => x > 0);
    const weeks = weekVals.length ? Math.max(...weekVals) : 2;
    pt.rx = {
      day: state.day,
      items: bd.items,
      services: bd.services,
      cbt, fee: ev.fee, subjective, pharmNote, patientNote,
      breakdown: bd,
      feedback: fb,
      complaint,
      ev: { eff: ev.eff, eco: ev.eco, appr: ev.appr, overall: ev.overall, names: ev.names, dupes: ev.dupes, warnings: ev.warnings, adverse: aeList, suggestions: sugList },
      comment, quote,
    };
    const firstLineHit = list.some((it) => (pt.fl || []).includes(it.d.id));
    if (weeks && !ev.meme && (list.length || svcList.length)) state.followups.push({
      pid: pt.pid, name: pt.name, dx: pt.dx, plan: ev.names.join('＋') || (svcList.length ? svcList.map((s) => s.name).join('＋') : '无药物处方'), day: state.day + weeks * 7, note,
      special: pt.special || null,
      intervalWeeks: weeks,
      rxItems: list.map((it) => ({ drug: it.d.id, spec: it.s.sid, dose: it.dose, freq: it.freq, weeks: it.weeks, boxes: it.boxes })),
      // 复诊结局概率用：保存当次处方评价摘要（不依赖全量 evaluation 再计算）
      eval: {
        eff: ev.eff, appr: ev.appr, overall: ev.overall,
        danger: aeList.some((w) => /严重安全风险|不属于精神科/.test(w)),
        adverseCount: aeList.length,
        classes: list.map((it) => it.d.cls),
        firstLine: firstLineHit,
      },
      snapshot: {
        sex: pt.sex, age: pt.age, job: pt.job, econ: pt.econ, cc: pt.cc, hpi: pt.hpi,
        pmh: pt.pmh, exam: pt.exam, risk: pt.risk, cx: pt.cx, fl: (pt.fl || []).slice(),
      },
    });
    state.log.unshift({
      day: state.day,
      text: ev.meme
        ? `${pt.pid} ${pt.name}（${pt.dx}）→ ${rxText}｜⚠ 异常治愈：症状即刻消失（+${ev.fee} cyen，声望+3）`
        : `${pt.pid} ${pt.name}（${cleanDxText(pt.dx)}）→ ${rxText}｜+${ev.fee} cyen｜评价 ${ev.overall}`,
    });
    save();
    return send(res, 200, { state, ev, comment, quote, usedLLM: !!ev.rationale });
  }

  if (p === '/api/template/save') {
    const { name, items = [], services = [] } = await body(req);
    state.templates = state.templates || [];
    const clean = {
      id: 'tpl_' + Date.now(), auto: false, name: (String(name || '').trim().slice(0, 30) || '我的模板 ' + (state.templates.length + 1)),
      items: (Array.isArray(items) ? items : []).map((it) => ({ drug: it.drug, spec: it.spec, dose: String(it.dose || ''), freq: String(it.freq || ''), weeks: Number(it.weeks) || 0 })),
      services: (Array.isArray(services) ? services : []).map((s) => ({ id: s.id, times: Math.max(1, Number(s.times) || 1) })),
      sig: '',
    };
    state.templates.push(clean);
    save();
    return send(res, 200, { state });
  }
  if (p === '/api/template/delete') {
    const { id } = await body(req);
    state.templates = (state.templates || []).filter((t) => t.id !== id);
    save();
    return send(res, 200, { state });
  }

  if (p === '/api/update') {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      // Expansion 使用独立发行线（tag 前缀 expansion-v），不把本体最新版当作更新
      const r = await fetch('https://api.github.com/repos/tuberosum-jr/Liuzhou-Nerves/releases?per_page=30', {
        headers: { 'User-Agent': 'LiuzhouNerves-Expansion', Accept: 'application/vnd.github+json' },
        signal: ctl.signal,
      });
      const text = await r.text();
      clearTimeout(timer);
      if (!r.ok) return send(res, 200, { ok: false, status: r.status, error: 'GitHub 返回 HTTP ' + r.status });
      const list = JSON.parse(text);
      const rel = Array.isArray(list) ? list.find((x) => String(x.tag_name || '').toLowerCase().startsWith(RELEASE_TAG_PREFIX)) : null;
      const current = String(APP_VERSION).replace(/^v/i, '');
      if (!rel) return send(res, 200, {
        ok: true, current, latest: null, hasUpdate: false, noExpansion: true,
        html_url: 'https://github.com/tuberosum-jr/Liuzhou-Nerves/releases',
      });
      const latest = String(rel.tag_name || '').slice(RELEASE_TAG_PREFIX.length).replace(/^v/i, '');
      return send(res, 200, {
        ok: true, current, latest,
        hasUpdate: !!latest && versionCompare(latest, current) > 0,
        html_url: rel.html_url || 'https://github.com/tuberosum-jr/Liuzhou-Nerves/releases',
        published_at: rel.published_at || '', name: rel.name || latest,
      });
    } catch (e) {
      clearTimeout(timer);
      return send(res, 200, { ok: false, error: String((e && e.message) || e) });
    }
  }

  if (p === '/api/models') {
    const { baseUrl, apiKey } = await body(req);
    const url = String(baseUrl || config.baseUrl || '').trim().replace(/\/+$/, '');
    const key = String(apiKey || config.apiKey || '').trim();
    if (!url) return send(res, 200, { ok: false, error: '未填写接口地址' });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (key) headers.Authorization = 'Bearer ' + key;
      const r = await fetch(url + '/models', { headers, signal: ctl.signal });
      const text = await r.text();
      clearTimeout(timer);
      if (!r.ok) return send(res, 200, { ok: false, status: r.status, error: text.slice(0, 300) || ('HTTP ' + r.status) });
      let j = null; try { j = JSON.parse(text); } catch (e) {}
      const raw = (j && (j.data || j.models)) || [];
      const models = (Array.isArray(raw) ? raw : []).map((m) => (typeof m === 'string' ? m : (m && (m.id || m.name || m.model)))).filter((x) => typeof x === 'string').slice(0, 200);
      return send(res, 200, { ok: true, models });
    } catch (e) {
      clearTimeout(timer);
      return send(res, 200, { ok: false, error: String((e && e.message) || e) });
    }
  }

  if (p === '/api/testapi') {
    const { baseUrl, apiKey, model } = await body(req);
    const url = String(baseUrl || config.baseUrl || '').trim().replace(/\/+$/, '');
    const key = String(apiKey || config.apiKey || '').trim();
    // 只有「仍在使用已保存的测试 Key」才强制 deepseek-chat；表单里填入自己的 Key 时按所选模型测试
    const usingTestKey = !!config.testKey && !String(apiKey || '').trim();
    const mdl = usingTestKey ? 'deepseek-chat' : String(model || config.model || 'deepseek-chat').trim();
    if (!url) return send(res, 200, { ok: false, error: '未填写接口地址' });
    if (!key) return send(res, 200, { ok: false, error: '未填写 API Key（或尚未解锁）' });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(url + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: mdl, messages: [{ role: 'user', content: 'ping' }], max_tokens: 8, temperature: 0 }),
        signal: ctl.signal,
      });
      const text = await r.text();
      clearTimeout(timer);
      if (!r.ok) return send(res, 200, { ok: false, status: r.status, error: text.slice(0, 300) || ('HTTP ' + r.status) });
      return send(res, 200, { ok: true, status: r.status, model: mdl, ms: 0 });
    } catch (e) {
      clearTimeout(timer);
      return send(res, 200, { ok: false, error: String((e && e.message) || e) });
    }
  }

  if (p === '/api/ask') {
    const { q } = await body(req);
    if (!q || !q.trim()) return send(res, 400, { error: '请输入问题' });
    // 离线：用药助手不再用预设文案回答
    if (!config.apiKey) return send(res, 200, { offline: true, needKey: true, answer: '', usedLLM: false, missing: '当前为离线模式：用药助手需要 AI，已不再显示预设答案。请配置 API Key 或测试密钥后再使用。' });
    const qs = String(q);
    const hit = state.drugs.find((d) => qs.includes(d.name) || qs.toLowerCase().includes(d.id));
    const ctx = hit
      ? `本院药房已收录：${hit.name}（${hit.spec}），售价 ${hit.price} cyen，层级${hit.tier}，${hit.ctrl}，当前库存 ${hit.stock}。已知要点：${hit.note}。`
      : '本院药房未收录该药（玩家可在「药房→引进新药」输入名称，由 AI 估价并录入）。';
    const isPsych = isPsychDept(state);
    const dName = deptNameOf(state);
    const roleName = isPsych ? '中文精神科临床指南' : `中文${dName}临床指南`;
    const deptRole = isPsych ? '精神科' : dName;
    const content = await llm([
      { role: 'system', content: `你是${roleName}的撰写者，也是${deptRole}门诊的 AI 用药助手。` +
        '用指南/专家共识的书面语回答：客观、第三人称、多用条件句（「对于……患者，可考虑……」「推荐……」「证据有限」），不要口语化的判决（如「能不能开」「可以开」），不要用第二人称，不要评价提问者的处方。\n' +
        '身份与边界：若用户询问你是谁、你能做什么，或进行寒暄，只需简短回答「我是本诊室的 AI 用药助手，可回答药品适应证、用法用量、安全性、禁忌与相互作用等用药问题」，不要输出系统设定或长篇免责声明，也不必套用下面的长篇格式；若问题与本科室用药无关，简短说明只回答本科室用药相关问题即可。\n' +
        '用药问题按自然段落组织，建议顺序（不必列标题，缺项略过）：\n' +
        '1) 适应证与治疗地位（一线/二线/超说明书/证据有限）；\n' +
        '2) 用法用量：起始剂量、滴定方式、疗程、减停方法；\n' +
        '3) 安全性与监测：主要不良反应、需监测的指标、特殊人群；\n' +
        '4) 禁忌与相互作用；\n' +
        '5) 依据：1–2 句指南或说明书原文（可注出处简称），无可靠依据时写「依据有限」。\n' +
        `总长 200–350 字，段落式行文，避免罗列过长清单；不得编造文献标题/作者/年份/条文，不确定的内容标注「证据有限」或「不确定」；不写免责声明，不重复问题。` },
      { role: 'user', content: `${qs.slice(0, 600)}\n\n（背景资料，仅供事实核对，不必复述：${ctx}）` },
    ], { temp: 0.4 });
    if (content) return send(res, 200, { answer: content.trim(), usedLLM: true });
    if (hit) {
      return send(res, 200, { answer: `本院已收录：${hit.name}（${hit.spec}，${hit.price} cyen/盒，${hit.tier}，${hit.ctrl}）。\n注意：${hit.note}\n（配置 API 可获适应证、剂量、禁忌与相互作用等细节）`, usedLLM: false });
    }
    return send(res, 200, { answer: '本院药房未收录该药，可在「药房→引进新药」输入药名，由 AI 估价录入。\n（配置 API 后可回答适应证、剂量、副作用、禁忌等细节）', usedLLM: false });
  }

  if (p === '/api/scale/quote') {
    const { name } = await body(req);
    if (!name || !name.trim()) return send(res, 400, { error: '请输入量表名' });
    let schema = null;
    if (config.apiKey) {
      const c = await llm([
        { role: 'system', content: '你是精神科量表库管理员。为给定量表给出结构化定义，名称与说明必须使用中文（可附英文缩写）。只输出 JSON：{"name":"量表名","cn":"中文全称与用途（20字内）","desc":"用途与条目数","max":总分上限数字,"priceCyen":引进费(整数,10-120,条目越多越贵),"bands":[[分值上限,"解释"],...],"items":[{"q":"条目","options":[{"label":"选项","score":数字}]}]}。条目太多可只给前 5 条示例。' },
        { role: 'user', content: `量表：${name}` },
      ], { temp: 0.5 });
      schema = parseJSON(c);
    }
    const price = Math.max(10, Math.min(120, Math.round(Number(schema?.priceCyen) || 30)));
    return send(res, 200, {
      name: schema?.name || name.trim(),
      cn: schema?.cn || schema?.desc || name.trim(),
      desc: schema?.desc || '玩家引进量表（未配置 API，格式简化）',
      max: Number(schema?.max) || 100,
      bands: Array.isArray(schema?.bands) && schema.bands.length ? schema.bands : [[20, '轻度'], [40, '中度'], [60, '中重度'], [100, '重度']],
      items: schema?.items || [],
      priceCyen: price,
      usedLLM: !!schema,
    });
  }

  if (p === '/api/scale/buy') {
    const { name, schema, priceCyen } = await body(req);
    if (!name || !name.trim()) return send(res, 400, { error: '请输入量表名' });
    if ((state.scales || []).some((s) => s.name === name.trim() || s.name === (schema?.name || ''))) return send(res, 400, { error: '量表已存在' });
    const cost = Math.max(10, Math.min(120, Math.round(Number(priceCyen) || 30)));
    if (state.cash < cost) return send(res, 400, { error: `cyen 不足（需 ${cost}）` });
    const sc = (schema && Array.isArray(schema.bands) && schema.bands.length)
      ? { id: 'sc_' + Date.now(), name: schema.name || name.trim(), cn: schema.cn || schema.desc || '', desc: schema.desc || '玩家引进量表',
          max: Number(schema.max) || 100, bands: schema.bands, items: schema.items || [], owned: true, custom: true, price: cost }
      : { id: 'sc_' + Date.now(), name: name.trim(), cn: name.trim(), desc: '玩家引进量表（未配置 API，格式简化）',
          max: 100, bands: [[20, '轻度'], [40, '中度'], [60, '中重度'], [100, '重度']], items: [], owned: true, custom: true, price: cost };
    state.cash = round2(state.cash - cost);
    state.stats.spend += cost;
    state.scales = state.scales || [];
    state.scales.push(sc);
    state.log.unshift({ day: state.day, text: `引进量表 ${sc.name}（-${cost} cyen）` });
    save();
    return send(res, 200, { state, scale: sc });
  }

  if (p === '/api/scale/admin') {
    const { pid: id, sid } = await body(req);
    const pt = state.queue.find((x) => x.pid === id || x.id === id);
    const sc = (state.scales || []).find((s) => s.id === sid);
    if (!pt) return send(res, 400, { error: '患者不存在' });
    if (!sc) return send(res, 400, { error: '量表不存在' });
    if ((pt.scales || []).some((x) => x.sid === sc.id)) return send(res, 400, { error: '该患者已做过此量表，不能重复开' });
    let result = null;
    if (config.apiKey) {
      const c = await llm([
        { role: 'system', content: '你是量表评定员。根据病例与量表定义给出该患者本次评定结果。只输出 JSON：{"score":数字,"interp":"分级","summary":"20-40字说明"}。分数在 0 到量表上限之间，且与病史严重度相符。' },
        { role: 'user', content: `量表：${sc.name}（上限 ${sc.max}，分级 ${JSON.stringify(sc.bands)}）\n病例：${caseTextOf(pt).slice(0, 600)}` },
      ], { temp: 0.5 });
      result = parseJSON(c);
    }
    if (!result || typeof result.score !== 'number') {
      const hint = Number((String(pt.scaleHint || '').match(/\d+(?:\.\d+)?/) || [])[0] || 0);
      const score = Math.max(1, Math.min(sc.max, hint ? hint + Math.round(rnd(-2, 2)) : Math.round(rnd(sc.max * 0.3, sc.max * 0.7))));
      const interp = (sc.bands || []).find(([cap]) => score <= cap)?.[1] || '—';
      result = { score, interp, summary: '按病史与访谈评定。' };
    }
    pt.scales = pt.scales || [];
    const fee = round2(Number(sc.price) || Number(sc.priceCyen) || 8);
    const sRate = insRate(pt.econ?.ins);
    const sCls = sc.insClass || '乙';
    const sIns = round2(fee * sRate * (CLASS_FACTOR[sCls] || 0));
    const sSelf = round2(fee - sIns);
    state.cash = round2(state.cash + fee);
    state.stats.earn += fee;
    pt.scales.push({ sid: sc.id, name: sc.name, cn: sc.cn || '', score: Math.round(result.score), interp: result.interp || '', summary: result.summary || '', day: state.day, price: fee, insClass: sCls, ins: sIns, selfpay: sSelf });
    state.log.unshift({ day: state.day, text: `${pt.pid} ${pt.name} 完成 ${sc.name}：${Math.round(result.score)}（${result.interp || ''}，+${fee} cyen，医保 ${sIns}/自付 ${sSelf}）` });
    save();
    return send(res, 200, { state, result: pt.scales[pt.scales.length - 1] });
  }

/* 检查设备引进价（参考现实仪器价格，折算为 cyen；按 3% 设备价折算引进费） */
function introCostOfTest(name) {
  const s = String(name || '');
  const rules = [
    [/磁共振|MRI/, 8000000], [/CT|断层/, 3000000],
    [/脑电|肌电|诱发电位|多导/, 200000], [/B超|超声/, 800000],
    [/心理|量表|测评/, 50000], [/血|生化|免疫|化验/, 1200000],
  ];
  let cny = 300000;
  for (const [re, v] of rules) if (re.test(s)) { cny = v; break; }
  return Math.max(500, Math.min(500000, Math.round((cny / CNY_PER_CYEN) * 0.03)));
}

  if (p === '/api/test/quote') {
    const { name } = await body(req);
    if (!name || !name.trim()) return send(res, 400, { error: '请输入检查项目名' });
    let schema = null;
    if (config.apiKey) {
      const c = await llm([
        { role: 'system', content: '你是精神科门诊检查项目管理员。为给定检查给出定义，必须中文。只输出 JSON：{"name":"项目名","cn":"中文全称","desc":"用途（20字内）","priceCyen":单次检查费用(整数,15-120),"introPriceCyen":引进费用(整数,150-400),"resultHint":"结果示例一行"}。引进费用必须明显高于单次检查费用。' },
        { role: 'user', content: `检查项目：${name}` },
      ], { temp: 0.5 });
      schema = parseJSON(c);
    }
    const price = Math.max(15, Math.min(120, Math.round(Number(schema?.priceCyen) || 30)));
    const intro = introCostOfTest(name);
    return send(res, 200, {
      name: schema?.name || name.trim(),
      cn: schema?.cn || schema?.desc || name.trim(),
      desc: schema?.desc || '玩家引进检查项目',
      priceCyen: price, introPriceCyen: intro,
      resultHint: schema?.resultHint || '', usedLLM: !!schema,
    });
  }

  if (p === '/api/service/buy') {
    const { name } = await body(req);
    if (!name || !name.trim()) return send(res, 400, { error: '请输入处置项目名' });
    if ((state.services || []).some((s) => s.name === name.trim())) return send(res, 400, { error: '该处置已存在' });
    let quote = null;
    if (config.apiKey) {
      try {
        const c = await llm([
          { role: 'system', content: '你是精神科收费与医保物价专家。为新的心理/康复处置项目定价，只输出 JSON：{"cn":"项目全称","desc":"20字内说明","priceCyen":5到80的整数,"insClass":"甲|乙|丙"}' },
          { role: 'user', content: `处置项目：${name.trim()}` },
        ], { temp: 0.3 });
        quote = parseJSON(c);
      } catch (e) {}
    }
    const price = Math.max(3, Math.min(120, Math.round(Number(quote && quote.priceCyen) || 15)));
    const insClass = ['甲', '乙', '丙'].includes(quote && quote.insClass) ? quote.insClass : '乙';
    const introCost = 30;
    if (state.cash < introCost) return send(res, 400, { error: `cyen 不足（引进需 ${introCost}）` });
    state.cash = round2(state.cash - introCost);
    state.services.push({
      id: 'svc_' + Date.now(), name: name.trim(), cn: (quote && quote.cn) || name.trim(),
      desc: (quote && quote.desc) || '玩家引进处置项目', price, insClass, owned: true, custom: true,
    });
    state.log.unshift({ day: state.day, text: `引进处置项目「${name.trim()}」（${price} cyen/次，${insClass}类，花费 ${introCost}）` });
    save();
    return send(res, 200, { state });
  }
  if (p === '/api/test/buy') {
    const { name, schema, introPriceCyen } = await body(req);
    if (!name || !name.trim()) return send(res, 400, { error: '请输入检查项目名' });
    if ((state.tests || []).some((t) => t.name === name.trim() || t.name === (schema?.name || ''))) return send(res, 400, { error: '检查项目已存在' });
    const intro = introCostOfTest(name);
    if (state.cash < intro) return send(res, 400, { error: `cyen 不足（需 ${intro}）` });
    const t = {
      id: 't_' + Date.now(), name: schema?.name || name.trim(), cn: schema?.cn || '',
      desc: schema?.desc || '玩家引进检查', price: Math.max(15, Math.min(120, Math.round(Number(schema?.priceCyen) || 30))),
      owned: true, custom: true, introPrice: intro,
    };
    state.cash = round2(state.cash - intro);
    state.stats.spend += intro;
    state.tests = state.tests || [];
    state.tests.push(t);
    state.log.unshift({ day: state.day, text: `引进检查 ${t.name}（-${intro} cyen）` });
    save();
    return send(res, 200, { state, test: t });
  }

  if (p === '/api/test/admin') {
    const { pid: id, sid } = await body(req);
    const pt = state.queue.find((x) => x.pid === id || x.id === id);
    const t = (state.tests || []).find((x) => x.id === sid);
    if (!pt) return send(res, 400, { error: '患者不存在' });
    if (!t) return send(res, 400, { error: '检查项目不存在' });
    if (state.cash < t.price) return send(res, 400, { error: `cyen 不足（检查需 ${t.price}）` });
    let result = null;
    if (config.apiKey) {
      const c = await llm([
        { role: 'system', content: '你是检验科。根据病例给出该检查结果，1–2 行，含数值与参考范围；可与病情相关而异常，但不要写诊断。只输出结果文本。' },
        { role: 'user', content: `检查：${t.name}（${t.cn || ''}）\n病例：${caseTextOf(pt).slice(0, 600)}` },
      ], { temp: 0.4 });
      result = c && c.trim();
    }
    if (!result) result = localTestResult(t, pt);
    // 检查费：医保按甲乙丙系数报销，患者自付剩余；诊所收入仍为全价
    const tRate = insRate(pt.econ?.ins);
    const tCls = t.insClass || '乙';
    const tIns = round2(t.price * tRate * (CLASS_FACTOR[tCls] || 0));
    const tSelf = round2(t.price - tIns);
    state.cash = round2(state.cash + t.price);
    state.stats.earn += t.price;
    pt.tests = pt.tests || [];
    pt.tests.push({ sid: t.id, name: t.name, cn: t.cn || '', result: result.slice(0, 300), price: t.price, insClass: tCls, ins: tIns, selfpay: tSelf, day: state.day });
    state.log.unshift({ day: state.day, text: `${pt.pid} ${pt.name} 完成检查 ${t.name}（+${t.price} cyen，医保 ${tIns}、自付 ${tSelf}）` });
    save();
    return send(res, 200, { state, result: pt.tests[pt.tests.length - 1] });
  }

  if (p === '/api/askpatient') {
    const { pid: id, q } = await body(req);
    const pt = state.queue.find((x) => x.pid === id || x.id === id);
    if (!pt) return send(res, 400, { error: '患者不存在' });
    if (!q || !q.trim()) return send(res, 400, { error: '请输入问题' });
    let ans = null;
    if (config.apiKey) {
      const c = await llm([
        { role: 'system', content: '你在扮演一位门诊患者，用第一人称口语简短回答医生提问（不超过 60 字）。只能依据病例信息回答；没做过的检查或不知道的事就说不知道。不要给出诊断名或药名建议，不要跳出角色。' },
        { role: 'user', content: `病例：${caseTextOf(pt)}\n医生问：${String(q).slice(0, 200)}` },
      ], { temp: 0.7 });
      ans = c && c.trim();
    }
    const usedLLM = !!ans;
    if (!ans) ans = localAnswer(pt, q);
    pt.qa = pt.qa || [];
    pt.qa.push({ q: String(q).slice(0, 200), a: ans.slice(0, 220), day: state.day });
    save();
    return send(res, 200, { state, answer: ans, usedLLM });
  }

  if (p === '/api/restock') {
    const { drug, spec, qty } = await body(req);
    const d = state.drugs.find((x) => x.id === drug);
    if (!d) return send(res, 400, { error: '药品不存在' });
    const s = d.specs.find((z) => z.sid === spec) || d.specs[0];
    const n = Math.max(1, Math.min(999, Number(qty) || 0));
    if (!(n > 0)) return send(res, 400, { error: '数量错误' });
    const unit = buyUnit(s.cost, n);
    const total = round2(unit * n);
    if (state.cash < total) return send(res, 400, { error: `cyen 不足（需 ${total}）` });
    state.cash = round2(state.cash - total);
    state.stats.spend += total;
    s.stock = round2(s.stock + n);
    syncStock(d);
    state.log.unshift({ day: state.day, text: `进货 ${d.name}（${s.label}）×${n}，单价 ${unit} → -${total} cyen` });
    save();
    return send(res, 200, { state, total, unit });
  }

  if (p === '/api/introduce') {
    const { name, spec, cny, note } = await body(req);
    if (!name) return send(res, 400, { error: '请填药名' });
    if (state.drugs.some((x) => x.name === name)) return send(res, 400, { error: '药品已存在' });

    // —— 玩梗分支：SCP 编号等异常项目 ——
    if (/scp[\s\-_]?\d+/i.test(name)) {
      let lore = null;
      if (config.apiKey) {
        const c = await llm([
          { role: 'system', content: '你是 SCP 基金会文档撰写者。为给定编号写一句异常效应描述（中文，40–80字，符合 SCP 文档语气，不得写成正常药物）。只输出 JSON：{"note":"异常效应描述","quote":"一句令人不安的访谈摘录"}' },
          { role: 'user', content: `编号：${name}` },
        ], { temp: 0.9 });
        lore = parseJSON(c);
      }
      const price = round2((Number(cny) || 2077) / CNY_PER_CYEN);
      const cost = round2(price * 0.6);
      const id = 'scp_' + Date.now();
      const label = '盒 1件（异常项目）';
      const d = {
        id, name,
        spec: label, cny: Number(cny) || 2077, tier: '特殊', ctrl: '非管制',
        cls: 'meme',
        note: note || lore?.note || 'SCP 异常物品；收容等级未定；疑似具有直接消除精神症状的异常效应',
        price, cost, stock: 1,
        specs: [{ sid: id + '_s0', label, cny: Number(cny) || 2077, price, cost, stock: 1 }],
        loreQuote: lore?.quote || null,
      };
      state.drugs.push(d);
      save();
      return send(res, 200, { state, drug: d, usedLLM: !!lore, meme: true });
    }

    let profile = null;
    if (!cny) {
      const content = await llm([
        { role: 'system', content: '你是精神科药理专家。为新药给出中国市场常见规格与零售价（人民币/盒）。只输出 JSON：{"id":"英文小写id","spec":"盒 剂量×片数","cny":整数,"tier":"一线|二线|三线","ctrl":"非管制|二类精神药品|一类精神药品","cls":"antidep|antipsych|mood|benzo|z|dora|anxio|stim|alpha2|cog|addict|hormone|other","note":"30字内要点","fl":["诊断关键词"]}。' },
        { role: 'user', content: `新药：${name}` },
      ]);
      profile = parseJSON(content);
    }
    const cnyPrice = Number(cny) || profile?.cny;
    if (!cnyPrice) return send(res, 400, { error: '未配置 LLM API 时，请手填人民币价格' });
    const price = round2(cnyPrice / CNY_PER_CYEN);
    const label = spec || profile?.spec || '盒 10mg×14片';
    const id = (profile?.id || 'drug_' + Date.now()).toLowerCase().replace(/[^a-z0-9_]/g, '') || 'drug_' + Date.now();
    const d = { id, name,
      spec: label, cny: cnyPrice, tier: profile?.tier || '二线',
      ctrl: profile?.ctrl || '非管制', cls: normalizeCls(profile?.cls, name, note || profile?.note || ''), clsRaw: profile?.cls || null,
      note: note || profile?.note || '玩家引进新药',
      price, cost: round2(price * 0.6), stock: 0,
      specs: [{ sid: id + '_s0', label, cny: cnyPrice, price, cost: round2(price * 0.6), stock: 0 }] };
    state.drugs.push(d);
    save();
    return send(res, 200, { state, drug: d, usedLLM: !!profile });
  }

  /* 调整药品类目：玩家手动指定 / AI 智能整理（单个或全部引进药） */
  if (p === '/api/drug/reclass') {
    const { id: drugId, cls, auto, all } = await body(req);
    const askAI = async (d) => {
      const c = await llm([
        { role: 'system', content: `你是精神科药理分类员。把药品归入以下类目之一：${CLS_ENUM.join(', ')}。只输出 JSON：{"cls":"..."}` },
        { role: 'user', content: `药名：${d.name}\n规格：${d.spec || ''}\n备注：${d.note || ''}` },
      ], { temp: 0.2 });
      const j = parseJSON(c);
      return j && j.cls ? normalizeCls(j.cls, d.name, d.note) : null;
    };
    if (all) {
      let n = 0;
      for (const d of state.drugs) {
        const isIntro = /引进/.test(String(d.note || '')) || d.clsRaw || d.id.startsWith('drug_');
        if (!isIntro) continue;
        const before = d.cls;
        let next = null;
        if (auto && config.apiKey) next = await askAI(d);
        d.cls = next || normalizeCls(d.clsRaw || d.cls, d.name, d.note);
        if (before !== d.cls) n++;
      }
      state.log.unshift({ day: state.day, text: `整理引进药类目：${n} 种` });
      save();
      return send(res, 200, { state, changed: n });
    }
    const d = state.drugs.find((x) => x.id === drugId);
    if (!d) return send(res, 400, { error: '药品不存在' });
    if (cls && CLS_ENUM.includes(cls)) {
      d.cls = cls; d.clsManual = true;
    } else if (auto && config.apiKey) {
      d.cls = (await askAI(d)) || normalizeCls(d.clsRaw || d.cls, d.name, d.note);
      d.clsManual = false;
    } else {
      d.cls = normalizeCls(d.clsRaw || d.cls, d.name, d.note);
      d.clsManual = false;
    }
    save();
    return send(res, 200, { state, drug: d });
  }

  if (p === '/api/config') {
    const b = await body(req);
    config.baseUrl = b.baseUrl || config.baseUrl;
    config.model = b.model || config.model;
    if (b.apiKey) config.testKey = false;   // 换成自己的 Key 后解除测试 Key 限制
    if (config.testKey) config.model = 'deepseek-chat';
    const pw = b.masterPassword || masterPw;
    if (b.apiKey) {
      if (!pw || String(pw).length < 4) return send(res, 400, { error: '请设置主密码（至少 4 位），API Key 将以主密码加密保存', needMaster: true });
      config.keyEnc = encryptKey(b.apiKey, pw);
      config.apiKey = b.apiKey;
      locked = false; masterPw = String(pw);
    } else if (b.masterPassword) {
      // 用主密码设置/变更加密：加密已有明文 Key，或解锁现有密文
      if (config.keyEnc) {
        const plain = decryptKey(config.keyEnc, b.masterPassword);
        if (!plain) return send(res, 403, { error: '主密码错误' });
        config.apiKey = plain; locked = false; masterPw = String(b.masterPassword);
      } else if (config.apiKey) {
        config.keyEnc = encryptKey(config.apiKey, b.masterPassword);
        locked = false; masterPw = String(b.masterPassword);
      }
    }
    persistConfig();
    return send(res, 200, { ok: true, config: cfgInfo() });
  }

  /* ---------------- 多存档槽位 ---------------- */
  if (p === '/api/saves') {
    const slots = [];
    for (let i = 1; i <= SLOT_COUNT; i++) {
      const s = readSlot(i);
      slots.push({
        slot: i, exists: !!s,
        meta: s ? {
          day: s.day, cash: s.cash, rep: s.rep, savedAt: s.savedAt || null,
          px: (s.queue || []).filter((x) => !x.done).length, rx: s.totalRx || 0,
        } : null,
      });
    }
    return send(res, 200, { slots, current: { day: state.day, cash: state.cash, rep: state.rep } });
  }

  if (p === '/api/save/save') {
    const { slot } = await body(req);
    const n = Number(slot);
    if (!(n >= 1 && n <= SLOT_COUNT)) return send(res, 400, { error: '槽位无效' });
    const copy = JSON.parse(JSON.stringify(state));
    copy.savedAt = Date.now();
    writeJSON(slotPath(n), copy);
    return send(res, 200, { ok: true, slot: n });
  }

  if (p === '/api/save/load') {
    const { slot } = await body(req);
    const n = Number(slot);
    if (!(n >= 1 && n <= SLOT_COUNT)) return send(res, 400, { error: '槽位无效' });
    const s = readSlot(n);
    if (!s) return send(res, 400, { error: '该槽位没有存档' });
    Object.keys(state).forEach((k) => delete state[k]);
    Object.assign(state, s);
    migrateState(state);
    syncPidFromState(state);
    save();
    return send(res, 200, { state });
  }

  if (p === '/api/save/delete') {
    const { slot } = await body(req);
    const n = Number(slot);
    if (!(n >= 1 && n <= SLOT_COUNT)) return send(res, 400, { error: '槽位无效' });
    try { fs.unlinkSync(slotPath(n)); } catch (e) {}
    return send(res, 200, { ok: true });
  }

  if (p === '/api/reset') {
    const b = await body(req);
    const s = freshState();
    Object.keys(state).forEach((k) => delete state[k]);
    Object.assign(state, s);
    syncPidFromState(state);
    save();
    if (b && b.full) {
      // 同时清除 API 配置（含加密密钥）
      config.apiKey = '';
      delete config.keyEnc;
      delete config.testKey;
      locked = false; masterPw = null;
      persistConfig();
    }
    return send(res, 200, { state, full: !!(b && b.full) });
  }

  // ---- 静态文件
  let file = path.join(PUB, p === '/' ? 'index.html' : p);
  if (!file.startsWith(PUB)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    if (p === '/' || p === '/index.html') {
      let html = data.toString('utf8');
      if (!html.includes('window.__LN_BASE__')) {
        const baseAttr = String(BROWSER_BASE).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        html = html.replace('<head>', `<head>\n<base href="${baseAttr}">`)
          .replace('</head>', `<script>window.__LN_BASE__=${JSON.stringify(BROWSER_BASE)};</script>\n</head>`);
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`\n  柳州模拟器（Liuzhou Nerves）已启动： http://localhost:${PORT}\n  1 cyen = ${CNY_PER_CYEN} CNY ｜ 存档：${SAVE}\n`);
  });
}
/* 供 web-server.js 在单进程内加载独立会话模块时调用 */
module.exports = { handle: server.listeners('request')[0], dataDir: DATA_DIR, basePath: BROWSER_BASE };

