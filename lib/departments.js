/* Liuzhou Nerves Expansion · 科室配置（纯数据 + 提示词构造，方便继续扩展新科室）
 * 精神科完全沿用 Liuzhou Nerves 本体（对应 BASE_VERSION）的病例/药品/评分；
 * 其他科室（预设或自定义）在进入游戏时由 LLM 生成基础用药、处置与检查。
 */
const EDITION = 'Liuzhou Nerves Expansion';
const VERSION = 'V0.0.7-alpha-1427';
const BASE_VERSION = 'V1.4.16-alpha-1427';
const RELEASE_TAG_PREFIX = 'expansion-v';
const PSYCHIATRY_ID = 'psychiatry';

const PRESETS = [
  { id: 'psychiatry', name: '精神科', base: 'psychiatry', needsLLM: false, desc: '完整沿用柳州模拟器本体（精神科）的病例、药品、量表、评分与稽查。' },
  { id: 'general', name: '全科', base: 'generated', needsLLM: true, desc: '常见病、多发病与慢病管理；由 LLM 生成基础用药与处置。' },
  { id: 'cardiology', name: '心血管内科', base: 'generated', needsLLM: true, desc: '高血压、冠心病、心衰、心律失常等。' },
  { id: 'gastro', name: '消化内科', base: 'generated', needsLLM: true, desc: '胃炎、消化性溃疡、肝病、肠易激等。' },
  { id: 'neurology', name: '神经内科', base: 'generated', needsLLM: true, desc: '头痛、眩晕、脑血管病、癫痫等。' },
  { id: 'endocrinology', name: '内分泌科', base: 'generated', needsLLM: true, desc: '糖尿病、甲状腺疾病、痛风、肥胖等。' },
  { id: 'respiratory', name: '呼吸内科', base: 'generated', needsLLM: true, desc: '上呼吸道感染、慢阻肺、哮喘、肺炎等。' },
  { id: 'pediatrics', name: '儿科', base: 'generated', needsLLM: true, desc: '儿童常见感染、发热、腹泻、哮喘等。' },
  { id: 'emergency', name: '急诊科', base: 'generated', needsLLM: true, desc: '急性胸痛、腹痛、发热、创伤等急诊场景。' },
];

function listPresets() {
  return PRESETS.map((p) => ({
    id: p.id, name: p.name, desc: p.desc, needsLLM: !!p.needsLLM,
    lnVersion: p.base === 'psychiatry' ? BASE_VERSION : null,
  }));
}
function findPreset(id) { return PRESETS.find((p) => p.id === id) || null; }
function psychiatryDepartment() {
  return { id: PSYCHIATRY_ID, name: '精神科', source: 'preset', base: 'psychiatry', lnVersion: BASE_VERSION };
}
function normalizeDeptName(name) {
  return String(name || '').replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 20);
}
function buildStarterPrompt(name) {
  return [
    { role: 'system', content: `你是医院药事与临床科室建设顾问。现在为「${name}」门诊生成入门基础配置（中国市场常见、通用名、成人常用规格）。只输出 JSON，不要解释：` +
      '{"drugs":[{"name":"通用名","spec":"盒 剂量×片数/支数","cny":人民币每盒零售价整数,"tier":"一线|二线|其他","note":"20字内临床定位与主要注意"}],' +
      '"services":[{"name":"处置/治疗项目名","cn":"简短全称","desc":"20字内说明","priceCyen":5到80的整数,"insClass":"甲|乙|丙"}],' +
      '"tests":[{"name":"检查名","cn":"英文或缩写","desc":"20字内用途","priceCyen":15到120的整数,"insClass":"甲|乙|丙"}]}。' +
      `要求：drugs 8–14 种（覆盖该科室最常见的一线/二线药物，非精神科专用药，避免麻醉/高危管制药）；services 4–8 项（如宣教、基础操作、随访管理）；tests 2–4 项（该科室常用基础检查）。价格贴近现实。` },
    { role: 'user', content: `科室：${name}` },
  ];
}

module.exports = {
  EDITION, VERSION, BASE_VERSION, RELEASE_TAG_PREFIX, PSYCHIATRY_ID,
  PRESETS, listPresets, findPreset, psychiatryDepartment, normalizeDeptName, buildStarterPrompt,
};
