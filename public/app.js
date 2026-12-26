/* Liuzhou Nerves · 柳州模拟器 · 前端 */
let S = null, CFG = null, CNY = 2.682;
let APP_VER = '', APP_NAME = '', deptChooserOpen = false;
const $ = (s) => document.querySelector(s);
// 网站反向代理前缀（由 server.js 注入 window.__LN_BASE__；本机运行时为 /）
const APP_BASE = (() => {
  let b = (window.__LN_BASE__ || '/');
  if (!b.startsWith('/')) b = '/' + b;
  if (!b.endsWith('/')) b += '/';
  return b;
})();
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const money = (n) => Number(n).toFixed(1);
const slotsOf = (rep) => (rep < 60 ? 1 : rep < 100 ? 2 : rep < 140 ? 3 : rep < 180 ? 4 : rep < 220 ? 5 : 6);
const starsOf = (v) => { const s = Math.max(1, Math.min(5, Math.round(v))); return '★'.repeat(s) + '☆'.repeat(5 - s); };
const FREQS = ['qd（每日1次）', 'bid（每日2次）', 'tid（每日3次）', 'qn（睡前）', 'q8h（每8小时）', 'prn（按需）', 'qw（每周1次）', '单次'];

/* 药品分类（用于下拉分组与药房筛选） */
/* 药品分类（按药理机制） */
const CAT_ORDER = ['general', 'ssri', 'snri', 'ndri', 'nassa', 'sms', 'mt', 'sari', 'tca',
  'sga_pa', 'sga_multi', 'lithium', 'aed', 'benzo', 'z', 'dora',
  'azapirone', 'gaba', 'beta', 'tcm', 'herb', 'doc', 'stim', 'nri', 'alpha2', 'ache', 'nmda', 'opioid', 'antiaddict', 'hormone', 'meme', 'other'];
const CAT_NAME = {
  general: '本科室基础用药（LLM 生成）',
  ssri: 'SSRI（5-HT 再摄取抑制）', snri: 'SNRI（5-HT/NE 再摄取抑制）',
  ndri: 'NDRI（NE/DA 再摄取抑制）', nassa: 'NaSSA（NE/5-HT 能）',
  sms: 'SMS（多模式 5-HT 能）', mt: 'MT1/MT2 受体激动剂',
  sari: 'SARI（5-HT2 拮抗/再摄取抑制）', tca: 'TCA（三环类）',
  sga_pa: 'SGA·D2 部分激动剂', sga_multi: 'SGA·多受体拮抗剂',
  lithium: '锂盐', aed: '抗癫痫类心境稳定剂',
  benzo: '苯二氮䓬类', z: 'Z 药（非苯二氮）', dora: '食欲素（OX）受体拮抗剂',
  azapirone: '5-HT1A 受体部分激动剂', gaba: 'α2δ 钙通道配体', beta: 'β 肾上腺素受体阻滞剂',
  tcm: '中成药（目录外）', herb: '中药材／饮片（目录外）',
  doc: '城市轨道交通批复',
  stim: 'DA/NE 释放剂（兴奋剂）', nri: '选择性 NE 再摄取抑制（NRI）',
  alpha2: 'α2A 肾上腺素受体激动剂', ache: 'AChE 抑制剂', nmda: 'NMDA 受体拮抗剂',
  opioid: 'μ 阿片受体拮抗剂', antiaddict: '其他成瘾治疗药', hormone: '激素类', other: '其他',
  meme: '异常项目（SCP）',
};
const catOf = (d) => (CAT_NAME[d.cls] ? d.cls : 'other');
function groupedDrugOptions(stockOnly) {
  const pool = S.drugs.filter((d) => !stockOnly || (d.specs || []).some((s) => s.stock > 0));
  const byCat = {};
  pool.forEach((d) => { (byCat[catOf(d)] = byCat[catOf(d)] || []).push(d); });
  return CAT_ORDER.filter((c) => byCat[c]).map((c) => {
    const items = byCat[c].sort((a, b) => a.name.localeCompare(b.name, 'zh'))
      .map((d) => `<option value="${d.id}">${d.name}</option>`).join('');
    return `<optgroup label="${CAT_NAME[c]}">${items}</optgroup>`;
  }).join('');
}

/* 从规格标签里解析单片/单粒含量，并决定剂量步进：
 * 普通片可掰 → 0.5 倍步进；缓释/控释/肠溶/胶囊/贴片等 → 只能整倍 */
function parseStrength(label) {
  const m = String(label).match(/(\d+(?:\.\d+)?)\s*(mg|g|μg|ug)\b/i);
  if (!m) return null;
  const v = parseFloat(m[1]);
  const unit = /ug|μg/i.test(m[2]) ? 'μg' : m[2];
  const splittable = /片/.test(label) && !/缓释|控释|肠溶|分散|口崩/.test(label);
  const mg = unit === 'g' ? v * 1000 : (unit === 'μg' ? v / 1000 : v);
  return { v, unit, mg, splittable };
}
/* 每盒数量（片/粒/贴/支…） */
function parsePackCount(label) {
  const m = String(label).match(/×\s*(\d+)\s*(?:片|粒|贴|支|袋|枚)/);
  return m ? Number(m[1]) : 1;
}
/* 把剂量文本换算成 mg */
function doseToMg(str) {
  const m = String(str).match(/(\d+(?:\.\d+)?)\s*(mg|g|μg|ug)/i);
  if (!m) return null;
  const v = parseFloat(m[1]);
  const u = m[2].toLowerCase();
  return u === 'g' ? v * 1000 : (u === 'μg' || u === 'ug' ? v / 1000 : v);
}
const FREQ_MULT = { qd: 1, bid: 2, tid: 3, qid: 4, q8h: 3, qn: 1, prn: 1, qw: 1 / 7, '单次': 1 };
function freqMult(freq) {
  const key = String(freq || '').split(/[（(]/)[0].trim();
  return FREQ_MULT[key] ?? 1;
}
function fmtDose(v, unit) {
  const n = Math.round(v * 100) / 100;
  return n + unit;
}
function doseOptions(label, keep, drug) {
  const st = parseStrength(label);
  if (!st) {
    // 中成药/饮片：与化学药一致，显示「每次量」，盒数由每次量×频次×天数算出
    const td = drug && (drug.tcmDose || drug.tcm || null);
    if (!td) return '<option value="1">按说明书</option>';
    const opts = [1, 0.5, 1.5, 2];
    return opts.map((k) => {
      const baseDose = Number(td.perDose) || Number(td.daily) || 1;
      const qty = Math.round(baseDose * k * 100) / 100;
      const val = `${qty}${td.unit}`;
      const txt = `${K(k)}×（${qty}${td.unit}/次；说明书 ${td.label}，${td.pack}${td.unit}/盒）`;
      return `<option value="${val}" ${(keep ? keep === val : k === 1) ? 'selected' : ''}>${txt}</option>`;
    }).join('');
  }
  const step = st.splittable ? 0.5 : 1;
  let html = '';
  for (let k = step; k <= 3.0001; k += step) {
    const val = `${fmtDose(st.v * k, st.unit)}`;
    const txt = `${K(k)}×（${val}${st.splittable && k % 1 ? '，半片' : ''}）`;
    html += `<option value="${val}" ${keep === val ? 'selected' : ''}>${txt}</option>`;
  }
  if (keep && !html.includes(`value="${keep}"`)) html = `<option value="${keep}" selected>${keep}</option>` + html;
  return html;
}
const K = (k) => (k % 1 ? k.toFixed(1) : String(k));

async function api(path, body) {
  const r = await fetch(APP_BASE + 'api' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || '操作失败');
  return j;
}
function toast(msg, bad = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : '');
  clearTimeout(t._h); t._h = setTimeout(() => (t.className = 'toast hidden'), 2800);
}
function status(msg) { $('#status-text').textContent = msg; }

/* ---------------- 浮动窗口（拖动 / 缩放 / 置顶） ---------------- */
let zTop = 10, dialogZ = 1000;
function bringFront(el) {
  // 弹窗独立使用更高的层级，避免被主窗口/菜单压住；toast 在 CSS 中置顶
  if (el.classList && (el.classList.contains('dialog') || el.classList.contains('window'))) el.style.zIndex = String(++dialogZ);
  else el.style.zIndex = String(++zTop);
}
function saveGeom(el, key) {
  if (!key) return;
  localStorage.setItem(key, JSON.stringify({
    x: parseInt(el.style.left), y: parseInt(el.style.top),
    w: parseInt(el.style.width), h: parseInt(el.style.height),
  }));
}
function readGeom(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
}

function makeFloating(el, { minW = 420, minH = 260, key = null } = {}) {
  bringFront(el);
  el.addEventListener('pointerdown', () => bringFront(el));
  const bar = el.querySelector('.titlebar');
  if (bar) {
    bar.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.wb')) return;
      bar.setPointerCapture(e.pointerId);
      const sx = e.clientX, sy = e.clientY;
      const ox = parseInt(el.style.left) || 0, oy = parseInt(el.style.top) || 0;
      const mv = (ev) => {
        el.style.left = Math.max(0, Math.min(ox + ev.clientX - sx, innerWidth - 120)) + 'px';
        el.style.top = Math.max(0, Math.min(oy + ev.clientY - sy, innerHeight - 40)) + 'px';
      };
      const up = () => {
        bar.removeEventListener('pointermove', mv); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up);
        saveGeom(el, key);
      };
      bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', up); bar.addEventListener('pointercancel', up);
      e.preventDefault();
    });
  }
  const EDGES = [['n', 0, -1], ['s', 0, 1], ['w', -1, 0], ['e', 1, 0],
    ['nw', -1, -1], ['ne', 1, -1], ['sw', -1, 1], ['se', 1, 1]];
  EDGES.forEach(([dir, hx, vy]) => {
    const h = document.createElement('div');
    h.className = 'rz rz-' + dir;
    el.appendChild(h);
    h.addEventListener('pointerdown', (e) => {
      h.setPointerCapture(e.pointerId);
      const sx = e.clientX, sy = e.clientY;
      const r = el.getBoundingClientRect();
      const sl = r.left, st = r.top, sw = r.width, sh = r.height;
      const mv = (ev) => {
        let left = sl, top = st, width = sw, height = sh;
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (hx === 1) width = sw + dx;
        if (hx === -1) { width = sw - dx; left = sl + dx; }
        if (vy === 1) height = sh + dy;
        if (vy === -1) { height = sh - dy; top = st + dy; }
        if (width < minW) { if (hx === -1) left = sl + sw - minW; width = minW; }
        if (height < minH) { if (vy === -1) top = st + sh - minH; height = minH; }
        if (left < 0) { width += left; left = 0; }
        if (top < 0) { height += top; top = 0; }
        if (left + width > innerWidth) width = innerWidth - left;
        if (top + height > innerHeight) height = innerHeight - top;
        el.style.left = Math.round(left) + 'px'; el.style.top = Math.round(top) + 'px';
        el.style.width = Math.round(width) + 'px'; el.style.height = Math.round(height) + 'px';
      };
      const up = () => {
        h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
        saveGeom(el, key);
      };
      h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
      e.preventDefault(); e.stopPropagation();
    });
  });
}

/* ---------------- 通用对话框（支持多开，每个窗口独立） ---------------- */
let dlgSeq = 0;
const dlgStack = [];
function openDialog(title, html) {
  dlgSeq += 1;
  const el = document.createElement('div');
  el.className = 'dialog';
  el.dataset.dlg = String(dlgSeq);
  const bar = document.createElement('div');
  bar.className = 'titlebar small';
  const t = document.createElement('span');
  t.className = 'title';
  t.textContent = title;
  const wb = document.createElement('div');
  wb.className = 'wbtns';
  const x = document.createElement('button');
  x.className = 'wb close';
  x.textContent = '✕';
  x.onclick = () => {
    const wasWizard = el.dataset && el.dataset.wizard === '1';
    if (el.dataset && el.dataset.deptChooser === '1' && deptChooserOpen) { toast('请先选择科室（或点「去配置 API」）', true); return; }
    closeDialog(el);
    if (wasWizard) resumeDepartmentIfNeeded();
  };
  wb.appendChild(x);
  bar.appendChild(t); bar.appendChild(wb);
  const body = document.createElement('div');
  body.className = 'dialog-body';
  body.innerHTML = html;
  el.appendChild(bar); el.appendChild(body);
  if (/欢迎来到|测试者选项|访客登入|填写你的 API Key|离线模式提醒/.test(String(title))) el.dataset.wizard = '1';

  const g = readGeom('lc_dlg');
  const vw = innerWidth, vh = innerHeight;
  const w = Math.min(g?.w || 1120, vw - 32);
  const h = Math.min(g?.h || Math.min(920, vh - 70), vh - 32);
  const offset = ((dlgSeq - 1) % 6) * 22;
  const x0 = Math.min(Math.max(12, g?.x ?? Math.round((vw - w) / 2)), Math.max(0, vw - 200));
  const y0 = Math.min(Math.max(8, g?.y ?? Math.round((vh - h) / 2) - 24), Math.max(0, vh - 120));
  el.style.left = Math.min(x0 + offset, Math.max(0, vw - 200)) + 'px';
  el.style.top = Math.min(y0 + offset, Math.max(0, vh - 80)) + 'px';
  el.style.width = w + 'px';
  el.style.height = h + 'px';
  document.body.appendChild(el);
  makeFloating(el, { minW: 620, minH: 380, key: 'lc_dlg' });
  dlgStack.push(el);
  bringFront(el);
  return body;
}
function closeDialog(target) {
  let el = null;
  if (target && target.classList && target.classList.contains('dialog')) el = target;
  else if (target && target.target && target.target.closest) el = target.target.closest('.dialog');
  if (!el) el = dlgStack[dlgStack.length - 1];
  if (!el) return;
  if (el.dataset && el.dataset.deptChooser === '1' && deptChooserOpen) {
    toast('请先选择科室（或点「去配置 API」）', true);
    return;
  }
  const i = dlgStack.indexOf(el);
  if (i >= 0) dlgStack.splice(i, 1);
  el.remove();
}

/* ---------------- 渲染 ---------------- */
/* ---------------- 多存档槽位 ---------------- */
let SAVES = null;
async function refreshSaves() {
  try { SAVES = await api('/saves'); renderSavesList(); } catch (e) {}
}
function renderSavesList() {
  const box = $('#save-slots');
  if (!box) return;
  const slots = (SAVES && SAVES.slots) || [];
  box.innerHTML = slots.map((s) => {
    const meta = s.exists
      ? `第 ${s.meta.day} 天 · ${Number(s.meta.cash).toFixed(2)} cyen · 声望 ${s.meta.rep} · ${s.meta.rx} 张处方` +
        (s.meta.savedAt ? ` · ${new Date(s.meta.savedAt).toLocaleString()}` : '')
      : '空槽位';
    return `<div class="saverow"><span class="savename">槽位 ${s.slot}</span>
      <span class="savemeta">${meta}</span>
      <span class="savebtns">
        <button class="btn savBtn" data-act="save" data-slot="${s.slot}">保存</button>
        ${s.exists ? `<button class="btn savBtn" data-act="load" data-slot="${s.slot}">读取</button>
        <button class="btn savBtn" data-act="del" data-slot="${s.slot}">删除</button>` : ''}
      </span></div>`;
  }).join('') || '<div class="hint">加载中…</div>';
  box.querySelectorAll('.savBtn').forEach((b) => {
    b.onclick = () => {
      const n = Number(b.dataset.slot);
      if (b.dataset.act === 'save') saveSlot(n);
      else if (b.dataset.act === 'load') loadSlot(n);
      else delSlot(n);
    };
  });
}
async function saveSlot(n) {
  try { await api('/save/save', { slot: n }); toast(`已保存到槽位 ${n}`); refreshSaves(); } catch (e) { toast(e.message, true); }
}
async function loadSlot(n) {
  if (!(await uiConfirm('读取存档', `读取槽位 ${n}？当前未保存的进度会被覆盖。`))) return;
  try {
    const r = await api('/save/load', { slot: n });
    S = r.state; localStorage.removeItem('ln_boot'); render();
    toast(`已读取槽位 ${n}（第 ${S.day} 天）`);
  } catch (e) { toast(e.message, true); }
}
async function delSlot(n) {
  if (!(await uiConfirm('删除存档', `删除槽位 ${n} 的存档？`))) return;
  try { await api('/save/delete', { slot: n }); toast('已删除'); refreshSaves(); } catch (e) { toast(e.message, true); }
}

function render() { renderHud(); renderPatients(); renderDrugs(); renderFollow(); renderScales(); renderTests(); renderAudits(); renderRxLog(); renderStats(); renderLog(); renderConfig(); renderSavesList(); refreshOpenRxWidgets(); }

/* 药品/处置引进或采购后，已打开的患者处方窗口要同步出现新项目（不重置已填剂量/频次等） */
function refreshOpenRxWidgets() {
  if (!S || !S.drugs) return;
  const use = (S.stats && S.stats.serviceUse) || {};
  document.querySelectorAll('#svc-rows tr').forEach((tr) => {
    const sel = tr.querySelector('.svc-sel'); if (!sel) return;
    const cur = sel.value;
    const list = (S.services || []).filter((s) => s.owned !== false).slice()
      .sort((a, b) => ((use[b.id] || 0) - (use[a.id] || 0)) || a.name.localeCompare(b.name, 'zh'));
    sel.innerHTML = list.map((s) => `<option value="${s.id}">${s.name}（${s.price} cyen，已用${use[s.id] || 0}次）</option>`).join('');
    if (list.some((s) => s.id === cur)) sel.value = cur;
    if (sel.onchange) sel.onchange();
  });
  document.querySelectorAll('#rx-rows tr').forEach((tr) => {
    const hid = tr.querySelector('.rx-drug');
    const d = hid && S.drugs.find((x) => x.id === hid.value);
    if (d) {
      const specSel = tr.querySelector('.rx-spec');
      if (specSel) {
        const prev = specSel.value;
        specSel.innerHTML = specOptions(d);
        if ([...specSel.options].some((o) => o.value === prev)) specSel.value = prev;
        else {
          const first = (d.specs || []).find((s) => s.stock > 0);
          if (first) specSel.value = first.sid;
        }
        if (specSel.value !== prev && specSel.onchange) specSel.onchange();
        else calcRx();
      }
    }
    const panel = tr.querySelector('.drug-panel');
    if (panel && !panel.classList.contains('hidden')) renderDrugPanelInto(tr, panel);
  });
}

function renderHud() {
  $('#hud-day').textContent = S.day;
  $('#hud-cash').textContent = money(S.cash);
  $('#hud-rep').textContent = S.rep;
  $('#hud-rx').textContent = S.totalRx;
  $('#hud-slots').textContent = slotsOf(S.rep);
  $('#hud-avg').textContent = S.ratingN ? (S.ratingSum / S.ratingN).toFixed(2) : '—';
}

function renderPatients() {
  const box = $('#patient-list'); box.innerHTML = '';
  const pts = S.queue || [];
  if (!pts.length) box.appendChild(el('div', 'prow', '<span></span><span>今天没有患者了。</span><span></span><span></span><span></span><span></span>'));
  pts.forEach((p) => {
    const row = el('div', 'prow' + (p.done ? ' done' : ''));
    row.innerHTML = `
      <span class="pid">${p.pid}</span>
      <span>${p.name}${p.cured ? ' ✅' : ''}${p.revisit ? ' <span class="hint">［复诊］</span>' : ''}</span>
      <span class="hide-sm">${p.age} 岁 ${p.sex}</span>
      <span class="dx">${p.dx}</span>
      <span class="${p.cx >= 6 ? 'hard' : ''}">${p.cx >= 6 ? '复杂' : '普通'}</span>
      <span class="open"><button class="btn">${p.done ? '查看' : '接诊'}</button></span>`;
    row.querySelector('button').onclick = () => openPatient(p);
    box.appendChild(row);
  });
  const left = pts.filter((p) => !p.done).length;
  $('#clinic-hint').textContent = pts.length
    ? (left ? `还有 ${left} 位患者待接诊（今日号源 ${slotsOf(S.rep)} 个）` : '今日已全部处理完，可以点「下一天」。')
    : '今天没有患者，点击「下一天」开始接诊。';
}

/* 药品（按规格展开，按分类筛选） */
function renderDrugs() {
  const tb = $('#drug-table tbody'); tb.innerHTML = '';
  const q = ($('#drug-search')?.value || '').trim().toLowerCase();
  const cat = $('#cat-filter')?.value || '';
  S.drugs.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    .filter((d) => (!cat || catOf(d) === cat))
    .filter((d) => !q || d.name.toLowerCase().includes(q) || (d.specs || []).some((s) => s.label.includes(q)))
    .forEach((d) => {
      (d.specs || [{ sid: d.id + '_s0', label: d.spec, price: d.price, cost: d.cost, stock: d.stock, cny: d.cny }]).forEach((s) => {
        const tr = el('tr');
        tr.innerHTML = `<td>${d.name}</td><td>${CAT_NAME[catOf(d)]}</td><td>${s.label}</td><td>${d.tier}</td><td>${d.insClass || '丙'}</td><td>${d.ctrl}</td>
          <td>${s.price.toFixed(2)} <span class="hint">(${s.cny}元)</span></td>
          <td>${s.cost.toFixed(2)}</td>
          <td>${s.stock}${s.stock <= 1 ? ' ⚠' : ''}</td><td></td>`;
        const b = el('button', 'btn', '采购…');
        b.onclick = () => openRestock(d, s);
        tr.lastChild.appendChild(b);
        if (s === d.specs[0] && (/引进/.test(String(d.note || '')) || d.clsRaw || d.id.startsWith('drug_'))) {
          const cb = el('button', 'btn', '类目');
          cb.style.marginLeft = '4px';
          cb.onclick = () => openClassDialog(d);
          tr.lastChild.appendChild(cb);
        }
        tb.appendChild(tr);
      });
    });
}

function renderFollow() {
  const tb = $('#follow-body'); tb.innerHTML = '';
  const list = (S.followups || []).slice().sort((a, b) => a.day - b.day);
  if (!list.length) tb.innerHTML = '<tr><td colspan="6">暂无复诊安排</td></tr>';
  list.forEach((f) => {
    const dueIn = f.day - S.day;
    const tr = el('tr');
    tr.innerHTML = `<td>第 ${f.day} 天</td><td>${f.pid}</td><td>${f.name || ''}</td>
      <td>${f.dx}</td><td>${f.plan}</td>
      <td style="color:${dueIn <= 0 ? '#a35a00;font-weight:bold' : '#555'}">${dueIn <= 0 ? '该复诊' : dueIn + ' 天后'}</td>`;
    tb.appendChild(tr);
  });
}

function renderScales() {
  const tb = $('#scale-body'); if (!tb) return;
  tb.innerHTML = '';
  (S.scales || []).forEach((s) => {
    const tr = el('tr');
    tr.innerHTML = `<td>${s.name}${s.cn ? `<br><span class="hint">${s.cn}</span>` : ''}</td>
      <td>${s.desc || ''}</td><td>${s.max}</td>
      <td>${(s.bands || []).map(([cap, t]) => `≤${cap} ${t}`).join('；')}</td>
      <td>${s.custom ? '引进' : '基础'}${s.price ? `（${s.price} cyen）` : ''}</td>`;
    tb.appendChild(tr);
  });
  if (!(S.scales || []).length) tb.innerHTML = '<tr><td colspan="5">量表库为空</td></tr>';
}

function renderTests() {
  const tb = $('#test-body'); if (!tb) return;
  tb.innerHTML = '';
  const tq = ($('#test-name')?.value || '').trim().toLowerCase();
  (S.tests || []).filter((t) => !tq || t.name.toLowerCase().includes(tq) || String(t.cn || '').toLowerCase().includes(tq)).forEach((t) => {
    const tr = el('tr');
    tr.innerHTML = `<td>${t.name}${t.cn ? `<br><span class="hint">${t.cn}</span>` : ''}</td>
      <td>${t.desc || ''}</td><td>${t.insClass || '乙'}类</td><td>${t.price} cyen</td>
      <td>${t.custom ? '引进' : '基础'}</td>`;
    tb.appendChild(tr);
  });
  if (!(S.tests || []).length) tb.innerHTML = '<tr><td colspan="5">检查目录为空</td></tr>';
  const sb = $('#svc-body');
  if (sb) {
    sb.innerHTML = '';
    const use = (S.stats && S.stats.serviceUse) || {};
    const sq = ($('#svc-name')?.value || '').trim().toLowerCase();
    (S.services || []).slice().sort((a, b) => ((use[b.id] || 0) - (use[a.id] || 0)) || a.name.localeCompare(b.name, 'zh'))
      .filter((s) => !sq || s.name.toLowerCase().includes(sq) || String(s.cn || '').toLowerCase().includes(sq)).forEach((s) => {
      const tr = el('tr');
      tr.innerHTML = `<td>${s.name}${s.cn ? `<br><span class="hint">${s.cn}</span>` : ''}</td><td>${s.desc || ''}</td><td>${s.insClass || '丙'}类</td><td>${s.price} cyen</td><td>已用 ${use[s.id] || 0} 次</td><td>${s.custom ? '引进' : '基础'}</td>`;
      sb.appendChild(tr);
    });
    if (!(S.services || []).length) sb.innerHTML = '<tr><td colspan="6">处置目录为空</td></tr>';
  }
}
async function buyService() {
  const name = ($('#svc-name')?.value || '').trim();
  if (!name) return toast('请输入处置项目名', true);
  if ((S.services || []).some((s) => s.name === name)) return toast('该处置已存在，已为你筛选显示', true);
  try {
    const r = await api('/service/buy', { name });
    S = r.state; render();
    toast(`已引进处置「${name}」`);
  } catch (e) { toast(e.message, true); }
}

async function buyTest() {
  const name = $('#test-name').value.trim();
  if (!name) return toast('请输入检查项目名', true);
  if ((S.tests || []).some((t) => t.name === name)) return toast('该检查已存在，已为你筛选显示', true);
  try {
    const q = await api('/test/quote', { name });
    const ok = await uiConfirm('引进检查项目', `《${q.cn}》\n${q.desc}\n单次费用：${q.priceCyen} cyen\n引进费用：${q.introPriceCyen} cyen\n\n确认引进？`);
    if (!ok) return;
    const r = await api('/test/buy', { name, schema: q, introPriceCyen: q.introPriceCyen });
    S = r.state; render();
    $('#test-name').value = '';
    toast(`已引进 ${r.test.name}（-${r.test.introPrice} cyen）`);
  } catch (e) { toast(e.message, true); }
}

async function buyScale() {
  const name = $('#scale-name').value.trim();
  if (!name) return toast('请输入量表名', true);
  try {
    // 先让 AI 报价并生成结构，玩家确认后再扣费
    const q = await api('/scale/quote', { name });
    const ok = await uiConfirm('引进量表', `《${q.cn}》\n${q.desc}\n总分上限 ${q.max}，分级 ${q.bands.length} 级，条目示例 ${q.items.length} 条\n\n引进费用：${q.priceCyen} cyen\n\n确认引进？`);
    if (!ok) return;
    const r = await api('/scale/buy', { name, schema: q, priceCyen: q.priceCyen });
    S = r.state;
    render();                       // 同步 HUD（现金）与量表库
    $('#scale-name').value = '';
    toast(`已引进 ${r.scale.name}（-${r.scale.price} cyen）`);
  } catch (e) { toast(e.message, true); }
}

function renderStats() {
  const rxAll = S.stats?.rx || [];
  const inv = S.drugs.reduce((a, d) => a + (d.specs || []).reduce((x, s) => x + s.stock * s.cost, 0), 0);
  const cards = [
    ['现金', money(S.cash)], ['累计收入', money(S.stats?.earn || 0)],
    ['累计采购', money(S.stats?.spend || 0)], ['库存市值', money(inv)],
    ['净资产', money(S.cash + inv)], ['累计处方', S.totalRx],
    ['平均评价', S.ratingN ? (S.ratingSum / S.ratingN).toFixed(2) : '—'], ['声望', S.rep],
  ];
  const box = $('#stats-cards'); box.innerHTML = '';
  cards.forEach(([k, v]) => box.appendChild(el('div', 'statcard', `<div class="k">${k}</div><div class="v">${v}</div>`)));

  // 透视分析：时间范围 + 维度
  const range = $('#stats-range')?.value || '30';
  const DIM_MAP = { '按天': 'day', '按药品': 'drug', '按诊断': 'dx', '按医保类型': 'ins' };
  const dim = DIM_MAP[$('#stats-dim')?.value] || $('#stats-dim')?.value || 'day';
  const curDay = Number(S.day) || 0;
  let rx = rxAll;
  if (range !== 'all') {
    const n = Number(range);
    rx = rxAll.filter((r) => curDay - (Number(r.day) || 0) <= n);
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
  const newAgg = () => ({ n: 0, rev: 0, amount: 0, service: 0, cost: 0, profit: 0, covered: 0, selfpay: 0, ratingSum: 0, ratingN: 0, ae: 0, drgOver: 0, insRejected: 0, boxes: 0, _set: new Set() });
  const groups = {};
  const addRx = (key, r, override) => {
    const g = groups[key] = groups[key] || newAgg();
    if (!override) {
      g.n += 1; g._set.add(r.pid + '@' + r.day);
      g.rev += Number(r.fee) || 0;
      g.amount += Number(r.amount) || 0;
      g.service += Number(r.serviceTotal) || 0;
      g.cost += Number(r.cost) || 0;
      g.profit += Number(r.profit) || 0;
      g.covered += (r.covered != null ? Number(r.covered) : (Number(r.insPaid) || 0));
      g.selfpay += (r.selfpay != null ? Number(r.selfpay) : Math.max(0, (Number(r.fee) || 0) - (Number(r.covered || r.insPaid) || 0)));
      g.drgOver += Number(r.totalOver || r.drgOver) || 0;
      g.insRejected += Number(r.insRejected) || 0;
      g.boxes += Number(r.boxes) || 0;
      g.ae += Number(r.aeCount) || 0;
      if (Number(r.overall)) { g.ratingSum += Number(r.overall); g.ratingN += 1; }
    } else {
      g.n += 1; g._set.add(r.pid + '@' + r.day);
      g.amount += Number(override.amount) || 0;
      g.rev += Number(override.amount) || 0;
      g.cost += Number(override.cost) || 0;
      g.profit += (Number(override.amount) || 0) - (Number(override.cost) || 0);
      g.covered += Number(override.ins) || 0;
      g.selfpay += Number(override.selfpay) || 0;
      g.boxes += Number(override.boxes) || 0;
      g.drgOver += Number(r.totalOver || r.drgOver) || 0;
      g.insRejected += Number(r.insRejected) || 0;
      g.ae += Number(r.aeCount) || 0;
      if (Number(r.overall)) { g.ratingSum += Number(r.overall); g.ratingN += 1; }
    }
  };
  rx.forEach((r) => {
    if (dim === 'day') addRx(`第${r.day}天`, r);
    else if (dim === 'ins') addRx(r.insName || '未记录', r);
    else if (dim === 'dx') {
      const m = String(r.patient || '').match(/·\s*(.+)$/) || String(r.patient || '').match(/（(.+)）$/);
      addRx((m ? m[1] : '未记录').trim(), r);
    } else if (dim === 'drug') {
      let items = Array.isArray(r.items) && r.items.length ? r.items : null;
      if (!items) {
        const names = String(r.name || '').split('＋').filter(Boolean);
        const each = names.length ? (Number(r.amount) || 0) / names.length : 0;
        items = names.map((nm) => ({ name: nm, amount: each, cost: 0, ins: 0, selfpay: each, boxes: 0 }));
      }
      items.forEach((it) => addRx(it.name || '未记录药品', r, it));
    }
  });
  const rows = Object.entries(groups).filter(([, g]) => g.n > 0);
  if (dim === 'day') rows.sort((a, b) => parseInt(a[0].replace(/\D/g, '')) - parseInt(b[0].replace(/\D/g, '')));
  else rows.sort((a, b) => b[1].rev - a[1].rev);
  const tb = $('#stats-pivot'); tb.innerHTML = '';
  const fmt = (v) => (Number(v) || 0).toFixed(2);
  rows.forEach(([name, g]) => {
    const tr = el('tr');
    tr.innerHTML = `<td style="max-width:240px;white-space:normal;word-break:break-word">${esc(name)}</td>
      <td>${g.n}</td><td>${fmt(g.rev)}</td><td>${fmt(g.amount)}</td><td>${fmt(g.service)}</td>
      <td>${fmt(g.cost)}</td><td>${fmt(g.profit)}</td><td>${fmt(g.covered)}</td><td>${fmt(g.selfpay)}</td>
      <td>${g.ratingN ? (g.ratingSum / g.ratingN).toFixed(2) : '—'}</td><td>${g.ae}</td>
      <td>${fmt(g.drgOver)}</td><td>${fmt(g.insRejected)}</td><td>${fmt(g.boxes)}</td>`;
    tb.appendChild(tr);
  });
  if (!rows.length) tb.innerHTML = '<tr><td colspan="14">该时间范围内没有处方数据</td></tr>';
  const note = $('#stats-pivot-note');
  if (note) note.textContent = dim === 'drug'
    ? '按药品：每行统计含该药的处方；收入/药费=该药药费合计，净利=该药药费−该药成本，医保/自付为药品部分；均分取含该药处方的平均评价。旧存档无药品明细时按处方内药品平均拆分。'
    : '按天：每行一天的汇总；按诊断/医保：整组汇总（含药费、处置、诊金、医保与 DRG 数据）。旧存档缺少明细的列按可得数据近似。';
  renderStatsChart();
}

/* 可自由选择横轴 / 纵轴的柱状统计图 */
function renderStatsChart() {
  const box = $('#stats-chart');
  if (!box) return;
  const XMAP = { '日期': 'day', '处方组合': 'combo', '药品': 'drug', '诊断': 'dx', '医保类型': 'ins', '处置项目': 'service' };
  const YMAP = { '收入': 'fee', '药费': 'amount', '成本': 'cost', '净利润': 'profit', '处方数': 'count', '盒数': 'boxes', '医保实付': 'covered', '患者自付': 'selfpay', '平均评价': 'avg', '不良事件数': 'ae' };
  const xd = XMAP[$('#chart-x')?.value] || $('#chart-x')?.value || 'combo';
  const ym = YMAP[$('#chart-y')?.value] || $('#chart-y')?.value || 'fee';
  const range = $('#stats-range')?.value || '30';
  const curDay = Number(S.day) || 0;
  let rx = S.stats?.rx || [];
  if (range !== 'all') {
    const n = Number(range);
    rx = rx.filter((r) => curDay - (Number(r.day) || 0) <= n);
  }
  const groups = {};
  const ensure = (k) => (groups[k] = groups[k] || { count: 0, fee: 0, amount: 0, cost: 0, profit: 0, covered: 0, selfpay: 0, boxes: 0, ratingSum: 0, ratingN: 0, ae: 0, _seen: new Set() });
  const fullAdd = (key, r) => {
    const g = ensure(key);
    g.count += 1;
    g.fee += Number(r.fee) || 0;
    g.amount += Number(r.amount) || 0;
    g.cost += Number(r.cost) || 0;
    g.profit += Number(r.profit) || 0;
    g.covered += (r.covered != null ? Number(r.covered) : (Number(r.insPaid) || 0));
    g.selfpay += (r.selfpay != null ? Number(r.selfpay) : Math.max(0, (Number(r.fee) || 0) - (Number(r.covered != null ? r.covered : r.insPaid) || 0)));
    g.boxes += Number(r.boxes) || 0;
    g.ae += Number(r.aeCount) || 0;
    if (Number(r.overall)) { g.ratingSum += Number(r.overall); g.ratingN += 1; }
  };
  const itemAdd = (key, r, it) => {
    const g = ensure(key);
    const sig = r.pid + '@' + r.day;
    if (!g._seen.has(sig)) {
      g._seen.add(sig);
      g.count += 1;
      g.ae += Number(r.aeCount) || 0;
      if (Number(r.overall)) { g.ratingSum += Number(r.overall); g.ratingN += 1; }
    }
    const amt = Number(it.amount) || 0;
    g.fee += amt; g.amount += amt;
    g.cost += Number(it.cost) || 0;
    g.profit += amt - (Number(it.cost) || 0);
    g.covered += Number(it.ins) || 0;
    g.selfpay += (it.selfpay != null ? Number(it.selfpay) : Math.max(0, amt - (Number(it.ins) || 0)));
    g.boxes += Number(it.boxes) || 0;
  };
  rx.forEach((r) => {
    if (xd === 'day') fullAdd(`第${r.day}天`, r);
    else if (xd === 'combo') fullAdd(r.name || '未知处方', r);
    else if (xd === 'ins') fullAdd(r.insName || '未记录', r);
    else if (xd === 'dx') {
      const m = String(r.patient || '').match(/·\s*(.+)$/) || String(r.patient || '').match(/（(.+)）$/);
      fullAdd((m ? m[1] : '未记录').trim(), r);
    } else if (xd === 'drug') {
      let items = Array.isArray(r.items) && r.items.length ? r.items : null;
      if (!items) {
        const names = String(r.name || '').split('＋').filter(Boolean);
        const each = names.length ? (Number(r.amount) || 0) / names.length : 0;
        items = names.map((nm) => ({ name: nm, amount: each, cost: 0, ins: 0, selfpay: each, boxes: 0 }));
      }
      items.forEach((it) => itemAdd(it.name || '未记录药品', r, it));
    } else if (xd === 'service') {
      (r.services || []).forEach((sv) => {
        const g = ensure(sv.name || '未记录处置');
        const sig = r.pid + '@' + r.day;
        if (!g._seen.has(sig)) { g._seen.add(sig); g.count += 1; if (Number(r.overall)) { g.ratingSum += Number(r.overall); g.ratingN += 1; } }
        const amt = Number(sv.amount) || 0;
        g.fee += amt; g.amount += amt;
      });
    }
  });
  const valOf = (g) => {
    if (ym === 'avg') return g.ratingN ? g.ratingSum / g.ratingN : 0;
    if (ym === 'count') return g.count;
    return Number(g[ym]) || 0;
  };
  const labels = { fee: '收入', amount: '药费', cost: '成本', profit: '净利润', count: '处方数', boxes: '盒数', covered: '医保实付', selfpay: '患者自付', avg: '平均评价', ae: '不良事件' };
  const yi = $ ? 0 : 0;
  let rows = Object.entries(groups).map(([k, g]) => ({ k, v: valOf(g) }));
  if (xd === 'day') rows.sort((a, b) => parseInt(a.k.replace(/\D/g, '')) - parseInt(b.k.replace(/\D/g, '')));
  else rows.sort((a, b) => b.v - a.v);
  if (xd !== 'day') rows = rows.slice(0, 14);
  else if (rows.length > 20) rows = rows.slice(-20);
  if (!rows.length) { box.innerHTML = '<div class="hint" style="padding:16px">该时间范围内没有处方数据</div>'; return; }
  const maxV = Math.max(...rows.map((x) => Math.abs(x.v)), ym === 'avg' ? 5 : 1);
  const fmt = (v) => ym === 'avg' ? v.toFixed(2) : (ym === 'count' ? String(Math.round(v)) : v.toFixed(1));
  const fmtAxis = (v) => ym === 'avg' ? v.toFixed(1) : (ym === 'count' ? String(Math.round(v)) : v.toFixed(0));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
  const ticks = [1, 0.75, 0.5, 0.25, 0];
  box.innerHTML = `<div class="hint" style="margin-bottom:6px">纵轴：${labels[ym] || ym}${xd === 'day' ? '；横轴按日期排序' : '；按数值从高到低（最多 14 项）'}</div>
    <div class="vchart-wrap">
      <div class="vyaxis">${ticks.map((t) => `<div>${fmtAxis(maxV * t)}</div>`).join('')}</div>
      <div class="vplot">${rows.map((x) => {
        const h = Math.max(2, Math.round(Math.abs(x.v) / maxV * 110));
        const tip = `${x.k}：${fmt(x.v)}`;
        return `<div class="vbar" title="${esc(tip)}" data-tip="${esc(tip)}">
          <div class="vval">${fmt(x.v)}</div>
          <div class="vfill" style="height:${h}px;${x.v < 0 ? 'background:#c0504d' : ''}"></div>
          <div class="vlabel">${esc(x.k)}</div>
        </div>`;
      }).join('')}</div>
    </div>`;
}
if ($('#chart-x')) $('#chart-x').onchange = renderStatsChart;
if ($('#chart-y')) $('#chart-y').onchange = renderStatsChart;
if ($('#stats-range')) $('#stats-range').onchange = renderStats;
if ($('#stats-dim')) $('#stats-dim').onchange = renderStats;

/* 「处方」标签页：最近处方、查看详情与申诉入口（7 天时限） */
function renderRxLog() {
  const rl = $('#rx-list');
  if (!rl) return;
  const rx = S.stats?.rx || [];
  const allPts = (S.queue || []).concat(S.patients || []);
  rl.innerHTML = '';
  if (!rx.length) { rl.appendChild(el('div', 'li', '还没有处方记录')); return; }
  rx.slice(-50).reverse().forEach((r) => {
    const pt = allPts.find((x) => x.pid === r.pid && x.rx && x.rx.day === r.day);
    const appealable = pt && pt.rx && !pt.rx.appealed && (S.day - r.day) <= 7;
    const row = el('div', 'li',
      `第 ${r.day} 天 · ${r.pid} · ${r.name} ×${r.boxes} → +${r.fee} cyen · 评价 ${r.overall}` +
      (pt && pt.rx ? (pt.rx.appealed ? ' · 已申诉' : appealable ? '' : ' · 申诉时限已过') : ''));
    if (pt && pt.rx) {
      const vb = el('button', 'btn', '查看');
      vb.style.marginLeft = '8px';
      vb.onclick = () => showSettled(pt, `<div class="mh"><h3>${pt.name} <span class="hint">${pt.pid}</span></h3></div>`);
      row.appendChild(vb);
    }
    if (appealable) {
      const b = el('button', 'btn', '申诉');
      b.style.marginLeft = '8px';
      b.onclick = () => appealRx(pt);
      row.appendChild(b);
    }
    rl.appendChild(row);
  });
}

function renderLog() {
  const box = $('#day-log'); box.innerHTML = '';
  (S.log || []).slice(0, 8).forEach((l) => box.appendChild(el('div', 'li', `第 ${l.day} 天 · ${l.text}`)));
}

function renderConfig() {
  if (!CFG) return;
  $('#cfg-url').value = CFG.baseUrl || '';
  $('#cfg-model').value = CFG.model || '';
  const keyEl = $('#cfg-key');
  keyEl.value = '';
  keyEl.placeholder = CFG.hasKey ? `已加密保存（${CFG.keyMask || '****'}）· 留空不改` : 'sk-...';
  if (CFG.testKey) {
    $('#cfg-model').value = 'deepseek-chat';
    const h = $('#cfg-testkey-hint');
    if (h) h.textContent = '当前使用测试 API Key：模型固定为 deepseek-chat，更改会被恢复；如需其他模型请换成自己的 API Key。';
  } else {
    const h = $('#cfg-testkey-hint');
    if (h) h.textContent = '';
  }
}

/* ---------------- 病例文本 ---------------- */
function caseSections(p) {
  return `
    <div class="sec"><h4>主诉</h4><div class="tx">${p.cc}</div></div>
    <div class="sec"><h4>现病史</h4><div class="tx">${p.hpi}</div></div>
    <div class="sec"><h4>既往 / 查体 / 量表 / 检查</h4><div class="tx">既往：${p.pmh}<br>查体：${p.exam}<br>量表：${(p.scales || []).map((s) => `${scaleLabel(s)} ${s.score} 分（${s.interp}）`).join('；') || '未做'}<br>化验：${p.labs}<br>检查：${(p.tests || []).map((t) => `${t.name}：${t.result}`).join('<br>') || '未做'}</div></div>
    <div class="sec"><h4>诊断与风险</h4><div class="tx">${p.dx}<br><span class="hint">${p.risk}</span></div></div>`;
}
function specOptions(d) {
  return (d.specs || []).map((s) => `<option value="${s.sid}" ${s.stock <= 0 ? 'disabled' : ''}>${s.label} · ${s.price.toFixed(2)} cyen · 库存 ${s.stock}</option>`).join('');
}

/* ---------------- 药品选择：原地展开的 XP 树形目录 ---------------- */
function inStockDrugs() {
  return S.drugs.filter((d) => (d.specs || []).some((s) => s.stock > 0));
}
function drugTreeHtml() {
  const pool = inStockDrugs();
  const byCat = {};
  pool.forEach((d) => { (byCat[catOf(d)] = byCat[catOf(d)] || []).push(d); });
  return CAT_ORDER.filter((c) => byCat[c]).map((c) => {
    const items = byCat[c].sort((a, b) => a.name.localeCompare(b.name, 'zh'))
      .map((d) => {
        const specs = (d.specs || []).filter((s) => s.stock > 0).map((s) => s.label.replace('盒 ', '')).join(' / ');
        return `<div class="tree-item" data-id="${d.id}">${d.name}<span class="hint">${specs}</span></div>`;
      }).join('');
    return `<div class="tree-cat" data-cat="${c}"><span class="tbox">+</span><span class="tlabel">${CAT_NAME[c]}</span><span class="cnt">（${byCat[c].length}）</span></div>
      <div class="tree-kids hidden" data-kids="${c}">${items}</div>`;
  }).join('');
}
function renderDrugPanelInto(tr, panel) {
  panel.innerHTML = drugTreeHtml();
  panel.onclick = (e) => e.stopPropagation();
  panel.querySelectorAll('.tree-cat').forEach((cat) => {
    cat.onclick = () => {
      const kids = panel.querySelector(`[data-kids="${cat.dataset.cat}"]`);
      kids.classList.toggle('hidden');
      cat.querySelector('.tbox').textContent = kids.classList.contains('hidden') ? '+' : '−';
    };
  });
  panel.querySelectorAll('.tree-item').forEach((it) => {
    it.onclick = (e) => {
      e.stopPropagation();
      const d = S.drugs.find((x) => x.id === it.dataset.id);
      tr.querySelector('.rx-drug').value = d.id;
      tr.querySelector('.rx-drug-btn').textContent = d.name + ' ▾';
      panel.classList.add('hidden');
      if (tr._syncSpecs) tr._syncSpecs();
    };
  });
}
function toggleDrugPanel(tr, ev) {
  ev.stopPropagation();
  const panel = tr.querySelector('.drug-panel');
  const isHidden = panel.classList.contains('hidden');
  document.querySelectorAll('.drug-panel').forEach((p) => p.classList.add('hidden'));
  if (!isHidden) return;
  renderDrugPanelInto(tr, panel);
  panel.classList.remove('hidden');
}
/* 患者弹窗局部刷新：只更新量表/检查/问答，不动已填医嘱 */
function scaleLabel(s) {
  // 避免出现「GAD-7（广泛性焦虑障碍量表（7项，自评））」双括号：内层括号改成逗号
  return `${s.name}${s.cn ? '（' + String(s.cn).replace(/[（(]/g, '，').replace(/[）)]/g, '').replace(/，+/g, '，') + '）' : ''}`;
}
function scalesHtml(p) {
  return (p.scales || []).map((s) => `${scaleLabel(s)}：${s.score} 分（${s.interp}）${s.summary ? ' — ' + s.summary : ''}`).join('<br>') || '<span class="hint">尚未做量表</span>';
}
function testsHtml(p) {
  return (p.tests || []).map((t) => `<div><b>${t.name}</b>（${t.insClass || '乙'}类 · 医保 ${t.ins != null ? t.ins : 0} / 自付 ${t.selfpay != null ? t.selfpay : t.price} cyen）：${t.result}</div>`).join('') || '<span class="hint">尚未做检查</span>';
}
function qaHtml(p) {
  return (p.qa || []).map((x) => `<div style="margin:4px 0"><b>问：</b>${x.q}<br><b>答：</b>${x.a}</div>`).join('') || '<span class="hint">还没有提问。</span>';
}
function refreshPatientSections(p) {
  const sc = $('#pt-scales'); if (sc) sc.innerHTML = scalesHtml(p);
  const ts = $('#pt-tests'); if (ts) ts.innerHTML = testsHtml(p);
  const qa = $('#pt-qa'); if (qa) qa.innerHTML = qaHtml(p);
}

function openPatient(p) {
  const dupDlg = dlgStack.find((d) => d.dataset && d.dataset.pid === p.pid);
  if (dupDlg) { bringFront(dupDlg); return; }
  const head = `<div class="mh"><h3>${p.name} <span class="hint">${p.pid}</span></h3>
      <div class="meta">${p.age} 岁 · ${p.sex} · ${p.job} ｜ ${p.econ.ins}｜月入约 ${p.econ.inc} 元｜自费承受 ${p.econ.self} ｜ ${p.cx >= 6 ? '复杂病例' : '普通病例'} ｜ ${p.src === 'ai' ? 'AI 生成' : '病例库'}</div></div>`;
  if (p.done && p.rx) return showSettled(p, head);

  const owned = (S.scales || []).filter((s) => s.owned);
  const ownedTests = (S.tests || []).filter((t) => t.owned);
  const scaleLines = scalesHtml(p);
  const testLines = testsHtml(p);
  const qaLines = qaHtml(p);

  const c = openDialog(`${p.name}（${p.pid}）`, `
    ${head}${p.revisit ? `<div class="hint">复诊患者 · 上次方案：${p.priorPlan || '—'}${p.followupNote ? '（' + p.followupNote + '）' : ''}</div>` : ''}${caseSections(p)}
    <div class="sec"><h4>量表</h4><div class="tx" id="pt-scales">${scaleLines}</div>
      <div class="rx-foot" style="margin-top:6px">
        <select id="pt-scale-sel" class="input">${owned.map((s) => { const done = (p.scales || []).some((x) => x.sid === s.id); return `<option value="${s.id}" ${done ? 'disabled' : ''}>${s.name}${s.cn ? ' · ' + String(s.cn).replace(/[（(].*?[）)]/g, '').trim() : ''}（满分 ${s.max}，${s.price || s.priceCyen || 8} cyen）${done ? ' · 已开' : ''}</option>`; }).join('')}</select>
        <button id="pt-scale-go" class="btn">开量表</button>
      </div></div>
    <div class="sec"><h4>检查（每次按项目收费）</h4><div class="tx" id="pt-tests">${testLines}</div>
      <div class="rx-foot" style="margin-top:6px">
        <select id="pt-test-sel" class="input">${ownedTests.map((t) => `<option value="${t.id}">${t.name}${t.cn ? ' · ' + t.cn : ''}（${t.price} cyen）</option>`).join('')}</select>
        <button id="pt-test-go" class="btn">开检查</button>
      </div></div>
    <div class="sec"><h4>向患者补充提问（可多轮）</h4><div class="tx" id="pt-qa">${qaLines}</div>
      <div class="rx-foot" style="margin-top:6px">
        <input id="pt-q" class="input" style="flex:1" placeholder="例：最近一个月睡得着吗？有没有出现过伤害自己的念头？">
        <button id="pt-ask" class="btn">问患者</button>
      </div></div>
    <div class="rx">
      <div class="rx-head"><span>医嘱（可联用多种药物）</span></div>
      <table class="rx-table"><thead><tr>
        <th style="width:20%">药品</th><th style="width:19%">规格</th><th style="width:11%">剂量</th>
        <th style="width:13%">频次</th><th style="width:10%">疗程(周)</th><th style="width:10%">盒数</th><th style="width:12%">小计</th><th style="width:5%"></th>
      </tr></thead><tbody id="rx-rows"></tbody></table>
      <div class="rx-foot">
        <button id="rx-add" class="btn">＋ 添加药品</button>
        <span class="hint">诊金固定 10 cyen；处置项目另计费</span>
      </div>
      <div class="sec"><h4>处置项目（自由添加，另计费）</h4>
        <table class="rx-table"><thead><tr><th style="width:46%">项目</th><th style="width:14%">次数</th><th style="width:20%">小计</th><th style="width:10%">医保</th><th style="width:10%"></th></tr></thead>
          <tbody id="svc-rows"></tbody></table>
        <div class="rx-foot" style="margin-top:6px">
          <button id="svc-add" class="btn">＋ 添加处置</button>
          <span class="hint">诊金固定 10 cyen；处置另计费，医保按甲乙丙系数报销</span>
        </div>
      </div>
      <div class="sec"><h4>处方模板</h4>
        <div class="rx-foot" style="margin-top:4px">
          <select id="tpl-sel" class="input" style="max-width:360px">${(S.templates || []).map((t) => `<option value="${t.id}">${t.name}${t.auto ? '（自动）' : ''}</option>`).join('') || '<option value="">（暂无模板）</option>'}</select>
          <button id="tpl-apply" class="btn">套用模板</button>
          <button id="tpl-save" class="btn">存为模板…</button>
          <button id="tpl-del" class="btn">删除模板</button>
        </div>
      </div>
      <div class="sec"><h4>医生思路（主观部分）</h4>
        <textarea id="rx-subj" class="input" rows="2" placeholder="例：考虑双相 II 抑郁，先以喹硫平单药滴定，2 周评估转躁风险…"></textarea></div>
      <div class="sec"><h4>给药房／药师的说明（调剂要点）</h4>
        <textarea id="rx-pharm" class="input" rows="2" placeholder="例：超说明书用于睡眠，请核对剂量；需交代嗜睡与驾驶注意…"></textarea></div>
      <div class="sec"><h4>给患者的说明（用药交代）</h4>
        <textarea id="rx-pat" class="input" rows="3" placeholder="例：早饭后服，2–4 周起效，不要自行停药；出现心慌/皮疹随时来诊；4 周后复诊。"></textarea></div>
      <div class="rx-foot"><span style="flex:1"></span>
        <button id="rx-go" class="btn primary">开方结算</button>
        <button id="rx-cancel" class="btn">关闭</button></div>
    </div>`);
  const _pd = c.closest('.dialog'); if (_pd) _pd.dataset.pid = p.pid;
  c.querySelector('#rx-cancel').onclick = closeDialog;
  c.querySelector('#rx-add').onclick = () => addRxRow();
  c.querySelector('#svc-add').onclick = () => addSvcRow();
  // 处方模板：套用 / 保存 / 删除
  c.querySelector('#tpl-apply').onclick = () => {
    const t = (S.templates || []).find((x) => x.id === c.querySelector('#tpl-sel').value);
    if (!t) return toast('没有可套用的模板', true);
    c.querySelector('#rx-rows').innerHTML = '';
    c.querySelector('#svc-rows').innerHTML = '';
    (t.items || []).forEach((it) => addRxRow(it));
    (t.services || []).forEach((s) => addSvcRow(s));
    toast(`已套用模板：${t.name}`);
  };
  c.querySelector('#tpl-save').onclick = async () => {
    const name = ((await uiPrompt('保存为处方模板', '模板名称（留空自动命名）', '', '例：抑郁 SSRI 4 周方案')) || '').trim();
    const items = [...c.querySelectorAll('#rx-rows tr')].map((tr) => ({
      drug: tr.querySelector('.rx-drug').value, spec: tr.querySelector('.rx-spec').value,
      dose: tr.querySelector('.rx-dose').value, freq: tr.querySelector('.rx-freq').value,
      weeks: Number(tr.querySelector('.rx-weeks').value) || 0,
    })).filter((x) => x.drug);
    const services = [...c.querySelectorAll('#svc-rows tr')].map((tr) => ({
      id: tr.querySelector('.svc-sel').value, times: Number(tr.querySelector('.svc-times').value) || 1,
    })).filter((x) => x.id);
    if (!items.length && !services.length) return toast('请至少添加一种药品或一项处置', true);
    try {
      const r = await api('/template/save', { name, items, services });
      S = r.state; render();
      toast('已保存为处方模板');
    } catch (e) { toast(e.message, true); }
  };
  c.querySelector('#tpl-del').onclick = async () => {
    const id = c.querySelector('#tpl-sel').value;
    if (!id) return;
    try {
      const r = await api('/template/delete', { id });
      S = r.state; render();
      toast('已删除模板');
    } catch (e) { toast(e.message, true); }
  };
  c.querySelector('#rx-go').onclick = () => doPrescribe(p);
  c.querySelector('#pt-scale-go').onclick = () => adminScale(p);
  c.querySelector('#pt-test-go').onclick = () => adminTest(p);
  c.querySelector('#pt-ask').onclick = () => askPatient(p);
  // 复诊患者：默认按上次方案预填医嘱（未改动即沿用原方案）
  const prior = (p.revisit && Array.isArray(p.priorItems) && p.priorItems.length) ? p.priorItems : [];
  if (prior.length) { prior.forEach((x) => addRxRow(x)); toast('已按上次方案预填医嘱，可直接修改'); }
  else addRxRow();
}

/* 开检查 */
async function adminTest(p) {
  const sid = $('#pt-test-sel').value;
  if (!sid) return toast('没有可用检查项目', true);
  const btn = $('#pt-test-go');
  if (btn) { btn.disabled = true; btn.textContent = '检查中…'; }
  try {
    const r = await api('/test/admin', { pid: p.pid, sid });
    S = r.state;
    const fresh = S.queue.find((x) => x.pid === p.pid) || p;
    toast(`${r.result.name}：${r.result.result.slice(0, 40)}（患者支付 +${r.result.price} cyen）`);
    renderHud();
    refreshPatientSections(fresh);
    if (btn) { btn.disabled = false; btn.textContent = '开检查'; }
  } catch (e) {
    toast(e.message, true);
    if (btn) { btn.disabled = false; btn.textContent = '开检查'; }
  }
}

/* 开量表 */
async function adminScale(p) {
  const sid = $('#pt-scale-sel').value;
  if (!sid) return toast('没有可用量表', true);
  try {
    const r = await api('/scale/admin', { pid: p.pid, sid });
    S = r.state;
    const fresh = S.queue.find((x) => x.pid === p.pid) || p;
    toast(`完成 ${r.result.name}：${r.result.score} 分（${r.result.interp}，患者支付 +${r.result.price || 0} cyen）`);
    renderHud();
    refreshPatientSections(fresh);
  } catch (e) { toast(e.message, true); }
}

/* 向患者补充提问 */
async function askPatient(p) {
  const q = $('#pt-q').value.trim();
  if (!q) return toast('请输入问题', true);
  const btn = $('#pt-ask');
  btn.disabled = true; btn.textContent = '询问中…';
  try {
    const r = await api('/askpatient', { pid: p.pid, q });
    S = r.state;
    if (!r.usedLLM) toast('离线模式：患者回答由本地规则模拟（配置 API 后可自由问答）');
    const fresh = S.queue.find((x) => x.pid === p.pid) || p;
    refreshPatientSections(fresh);
    const qi = $('#pt-q'); if (qi) qi.value = '';
  } catch (e) { toast(e.message, true); }
  const b = $('#pt-ask'); if (b) { b.disabled = false; b.textContent = '问患者'; }
}

function showSettled(p, head) {
  const dupDlg = dlgStack.find((d) => d.dataset && d.dataset.pid === p.pid);
  if (dupDlg) { bringFront(dupDlg); return; }
  const r = p.rx;
  const bd = r.breakdown || null;
  const rows = r.items.map((it) => {
    const amt = it.amount != null ? it.amount : it.price * it.boxes;
    const ins = it.ins != null ? it.ins : 0;
    const self = it.selfpay != null ? it.selfpay : amt;
    return `<tr><td>${it.name}</td><td>${it.spec}</td><td>${it.insClass || '丙'}</td><td>${it.dose || '—'}</td><td>${it.freq || '—'}</td>
      <td>${it.weeks ? it.weeks + ' 周' : '—'}</td><td>${it.boxes}</td>
      <td>${amt.toFixed(2)}</td><td>${ins.toFixed(2)}</td><td>${self.toFixed(2)}</td></tr>`;
  }).join('');
  const insName = bd ? bd.insName : (p.econ?.ins || '自费');
  const money = (v) => (Number(v) || 0).toFixed(2);
  // 兼容旧存档的结算数据（旧记录诊金未纳入医保）
  const payTotal = bd ? (bd.consultIns != null ? bd.selfpay : bd.selfpay + (bd.consult || 0)) : 0;
  const c = openDialog(`${p.name}（${p.pid}）· 已结算`, `
    ${head}${caseSections(p)}
    ${r.ev.meme ? '<div class="warn">⚠ SCP 异常效应：患者症状完全缓解。已标记「痊愈」，无需复诊。</div>' : ''}
    ${r.complaint ? `<div class="warn">⚠ 患者已向鱼峰区卫健委投诉（${r.complaint.kind === 'side' ? '副作用' : r.complaint.kind === 'ineff' ? '疗效差' : r.complaint.kind === 'difficult' ? '态度沟通' : '费用高'}），稽查将提前。</div>` : ''}
    <div class="rx">
      <div class="rx-head"><span>医嘱记录（第 ${r.day} 天）</span></div>
      <table class="rx-table"><thead><tr><th>药品</th><th>规格</th><th>医保</th><th>剂量</th><th>频次</th><th>疗程</th><th>盒数</th>
        <th>金额</th><th>医保公付</th><th>自费</th></tr></thead><tbody>${rows}</tbody></table>
      ${bd ? `<div class="sec"><h4>费用与收入（${insName}）</h4><div class="tx">
        药费合计：<b>${money(bd.drugTotal)} cyen</b>｜处置合计：<b>${money(bd.serviceTotal || 0)} cyen</b><br>
        医保应报（甲1.0/乙0.6/丙0，含诊金甲类）：<b>${money(bd.coveredRaw)} cyen</b>｜医保报销上限（总金额×${(bd.rate * 100).toFixed(0)}%）：<b>${money(bd.insAllowed)} cyen</b><br>
        医保实付：<b>${money(bd.covered)} cyen</b>｜超额拒付（机构承担）：<b>${money(bd.insRejected || 0)} cyen</b><br>
        诊金（固定 10 cyen，甲类）：医保应报 ${money(bd.consultIns || 0)}｜患者自付 ${money((bd.consult || 0) - (bd.consultIns || 0))} cyen<br>
        <span class="hint">DRG/DIP 总金额标准：本次总金额 ${money(bd.totalAmount)} cyen；分组总额标准 ${money(bd.cap != null ? bd.cap : 0)} cyen；超标准 ${money(bd.totalOver || 0)} cyen（稽查重点）</span><br>
        患者支付合计（药费+处置+诊金自付）：<b>${money(payTotal)} cyen</b><br>
        <span style="color:#1a6b1a">收入（医保实付 + 患者支付）：<b>${money(bd.income)} cyen</b></span><br>
        药品成本：<b>${money(bd.cost)} cyen</b>｜净利润：<b>${money(bd.profit != null ? bd.profit : bd.income - bd.cost)} cyen</b>
      </div></div>` : ''}
      ${r.feedback ? `<div class="sec"><h4>患者评价（${({green:'很满意',blue:'一般',yellow:'有些不满',orange:'不满',red:'非常不满'})[r.feedback.level] || (r.feedback.mood === 'angry' ? '不满' : '满意')}）</h4>
        <div class="tx" style="background:${({green:'#e3f6e3',blue:'#e3f0fb',yellow:'#fff6cc',orange:'#ffe3c2',red:'#ffd9d9'})[r.feedback.level] || (r.feedback.mood === 'angry' ? '#ffe4e1' : '#e8f7e8')}">「${r.feedback.text}」
        ${r.feedback.kind ? '<br><span class="hint">患者不满意，声望 -1</span>' : ''}</div></div>` : ''}
      ${(r.services && r.services.length) ? `<div class="sec"><h4>处置项目</h4><div class="tx">${r.services.map((s) => `${s.name}${s.times > 1 ? '×' + s.times : ''}（${Number(s.amount != null ? s.amount : s.price).toFixed(2)} cyen）`).join('；')}</div></div>` : ''}
      ${r.subjective ? `<div class="sec"><h4>医生思路（病历）</h4><div class="tx">${r.subjective}</div></div>` : ''}
      ${r.pharmNote ? `<div class="sec"><h4>给药房说明</h4><div class="tx">${r.pharmNote}</div></div>` : ''}
      ${r.patientNote ? `<div class="sec"><h4>给患者的说明</h4><div class="tx" style="background:#ffffe1">${r.patientNote}</div></div>` : ''}
      <div class="result">
        <div class="dims">
          <div class="dim"><b>${r.ev.eff.toFixed(1)}</b><span>疗效</span></div>
          <div class="dim"><b>${r.ev.eco.toFixed(1)}</b><span>经济</span></div>
          <div class="dim"><b>${r.ev.appr.toFixed(1)}</b><span>合理性</span></div>
          <div class="dim"><b>+${r.fee}</b><span>收入 cyen</span></div>
          <div class="dim"><span>综合</span><b class="stars">${starsOf(r.ev.overall)}</b></div>
        </div>
        ${r.ev.dupes ? '<div class="hint">同时开了同类药物，合理性被扣分。</div>' : ''}
        ${((r.ev.adverse && r.ev.adverse.length) ? r.ev.adverse : (!r.ev.adverse ? (r.ev.warnings || []) : [])).map((w) => `<div class="warn">⚠ ${w}</div>`).join('')}
        ${(r.ev.suggestions && r.ev.suggestions.length) ? `<div class="hint">建议性提示（不计入稽查不良事件）：${r.ev.suggestions.join('；')}</div>` : ''}
        ${r.comment ? `<div>${r.comment}</div>` : ''}
        ${r.quote ? `<div class="quote">「${r.quote}」</div>` : ''}
        ${r.appeal ? `<div class="sec"><h4>申诉记录</h4><div class="tx">
          <b>申诉材料：</b>${r.appealReason ? r.appealReason : '（未保存）'}<br>
          <b>复核回复：</b>${r.appeal.reason || '（无）'}<br>
          <b>结果：</b>${r.appeal.ok ? '✅ 申诉成功，综合分 ' + r.appeal.overall : '❌ 维持原评价'}
        </div></div>` : ''}
      </div>
      <div class="rx-foot"><span style="flex:1"></span>
        ${!r.appealed ? '<button id="rx-appeal" class="btn">申诉评价</button>' : ''}
        <button id="rx-close2" class="btn primary">关闭</button></div>
    </div>`);
  const _sd = c.closest('.dialog'); if (_sd) _sd.dataset.pid = p.pid;
  c.querySelector('#rx-close2').onclick = closeDialog;
  const ab = c.querySelector('#rx-appeal');
  if (ab) ab.onclick = () => appealRx(p);
}

async function appealRx(p) {
  const dlg = openDialog('申诉处方评价', `
    <div class="sec"><p style="line-height:1.8">请写下你的申诉理由（会作为复核依据）。可以引用指南条款、说明书、适应证依据或说明评价过严之处。</p></div>
    <div class="sec"><textarea id="ap-rx-reason" class="input" rows="5" style="width:100%" placeholder="例：该患者为广泛性焦虑伴失眠，舍曲林 25mg 起始符合说明书谨慎起始原则；劳拉西泮 0.5mg qd 为短期桥接，剂量低、疗程注明 4 周内减停，不存在长期依赖风险。"></textarea></div>
    <div class="rx-foot"><span style="flex:1"></span>
      <button id="ap-rx-cancel" class="btn">取消</button>
      <button id="ap-rx-submit" class="btn primary">提交申诉</button></div>`);
  dlg.querySelector('#ap-rx-cancel').onclick = closeDialog;
  dlg.querySelector('#ap-rx-submit').onclick = async () => {
    const reason = dlg.querySelector('#ap-rx-reason').value.trim();
    if (!reason) return toast('请填写申诉理由', true);
    const btn = dlg.querySelector('#ap-rx-submit');
    btn.disabled = true; btn.textContent = '复核中…';
    try {
      const r = await api('/appeal/rx', { pid: p.pid, reason });
      S = r.state; render();
      const fresh = S.queue.find((x) => x.pid === p.pid) || p;
      toast(r.result.ok ? `申诉成功：${r.result.reason}（综合 ${r.result.overall}）` : `申诉被驳回：${r.result.reason}`, !r.result.ok);
      closeDialog(dlg.closest('.dialog'));
      showSettled(fresh, `<div class="mh"><h3>${fresh.name} <span class="hint">${fresh.pid}</span></h3></div>`);
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = '提交申诉'; }
  };
}

function addRxRow(pre) {
  const tb = $('#rx-rows');
  if (!tb) return;
  if (tb.children.length >= 4) return toast('最多同时开 4 种药', true);
  const tr = el('tr');
  tr.innerHTML = `<td><div class="picker">
      <button type="button" class="btn rx-drug-btn">选择药品… ▾</button>
      <div class="drug-panel hidden"></div>
      <input type="hidden" class="rx-drug" value="">
    </div></td>
    <td><select class="input rx-spec"></select></td>
    <td><select class="input rx-dose"></select></td>
    <td><select class="input rx-freq">${FREQS.map((f) => `<option>${f}</option>`).join('')}</select></td>
    <td><input class="input rx-weeks" type="number" min="0.5" max="24" step="0.5" value="4" style="width:56px"></td>
    <td class="rx-boxes">—</td>
    <td class="rx-sub">—</td><td><button type="button" class="btn rx-del">删</button></td>`;
  const syncDose = () => {
    const d = S.drugs.find((x) => x.id === tr.querySelector('.rx-drug').value);
    const sid = tr.querySelector('.rx-spec').value;
    const s = d && (d.specs || []).find((z) => z.sid === sid);
    const sel = tr.querySelector('.rx-dose');
    sel.innerHTML = s ? doseOptions(s.label, null, d) : '<option>按说明书</option>';
    // 中成药/饮片：频次默认用说明书频次（玩家仍可改）
    if (d && d.tcmDose && d.tcmDose.freq) {
      const f = tr.querySelector('.rx-freq');
      if (f) { f.value = d.tcmDose.freq; }
    }
    calcRx();
  };
  const syncSpecs = () => {
    const d = S.drugs.find((x) => x.id === tr.querySelector('.rx-drug').value);
    const sel = tr.querySelector('.rx-spec');
    sel.innerHTML = d ? specOptions(d) : '';
    const firstInStock = d && (d.specs || []).find((s) => s.stock > 0);
    if (firstInStock) sel.value = firstInStock.sid;
    syncDose();
  };
  tr._syncSpecs = syncSpecs;
  tr.querySelector('.rx-drug-btn').onclick = (e) => toggleDrugPanel(tr, e);
  tr.querySelector('.rx-spec').onchange = syncDose;
  tr.querySelector('.rx-dose').onchange = calcRx;
  tr.querySelector('.rx-freq').onchange = calcRx;
  tr.querySelector('.rx-weeks').oninput = calcRx;
  tr.querySelector('.rx-del').onclick = () => { tr.remove(); calcRx(); };
  // 默认不预选药品，必须手动点「选择药品…」（避免误开排序第一的药）
  tr.querySelector('.rx-drug').value = '';
  tr.querySelector('.rx-drug-btn').textContent = '选择药品… ▾';
  tb.appendChild(tr);
  syncSpecs();
  if (pre && pre.drug) {
    const drug = S.drugs.find((x) => x.id === pre.drug);
    if (drug) {
      tr.querySelector('.rx-drug').value = drug.id;
      tr.querySelector('.rx-drug-btn').textContent = drug.name + ' ▾';
      syncSpecs();
      const specSel = tr.querySelector('.rx-spec');
      if (pre.spec && [...specSel.options].some((o) => o.value === pre.spec)) specSel.value = pre.spec;
      syncDose();
      const doseSel = tr.querySelector('.rx-dose');
      if (pre.dose && [...doseSel.options].some((o) => o.value === pre.dose)) doseSel.value = pre.dose;
      if (pre.freq) tr.querySelector('.rx-freq').value = pre.freq;
      if (pre.weeks) tr.querySelector('.rx-weeks').value = pre.weeks;
      calcRx();
    }
  }
}
function addSvcRow(pre) {
  const tb = $('#svc-rows');
  if (!tb) return;
  if (tb.children.length >= 6) return toast('最多同时添加 6 项处置', true);
  const use = (S.stats && S.stats.serviceUse) || {};
  const list = (S.services || []).filter((s) => s.owned !== false)
    .slice().sort((a, b) => ((use[b.id] || 0) - (use[a.id] || 0)) || a.name.localeCompare(b.name, 'zh'));
  if (!list.length) return toast('处置目录为空', true);
  const tr = el('tr');
  tr.innerHTML = `<td><select class="input svc-sel">${list.map((s) => `<option value="${s.id}">${s.name}（${s.price} cyen，已用${use[s.id] || 0}次）</option>`).join('')}</select></td>
    <td><input class="input svc-times" type="number" min="1" max="20" step="1" value="1" style="width:64px"></td>
    <td class="svc-sub">—</td><td class="svc-cls">—</td>
    <td><button type="button" class="btn svc-del">删</button></td>`;
  const calc = () => {
    const s = (S.services || []).find((x) => x.id === tr.querySelector('.svc-sel').value) || list.find((x) => x.id === tr.querySelector('.svc-sel').value);
    const n = Math.max(1, Number(tr.querySelector('.svc-times').value) || 1);
    tr.querySelector('.svc-sub').textContent = s ? (s.price * n).toFixed(2) + ' cyen' : '—';
    tr.querySelector('.svc-cls').textContent = s ? (s.insClass || '丙') + '类' : '—';
  };
  tr.querySelector('.svc-sel').onchange = calc;
  tr.querySelector('.svc-times').oninput = calc;
  tr.querySelector('.svc-del').onclick = () => tr.remove();
  tb.appendChild(tr);
  if (pre && pre.id) {
    const sel = tr.querySelector('.svc-sel');
    if ([...sel.options].some((o) => o.value === pre.id)) sel.value = pre.id;
    tr.querySelector('.svc-times').value = Math.max(1, Number(pre.times) || 1);
  }
  calc();
}

function calcRx() {
  document.querySelectorAll('#rx-rows tr').forEach((tr) => {
    const d = S.drugs.find((x) => x.id === tr.querySelector('.rx-drug').value);
    const sid = tr.querySelector('.rx-spec').value;
    const s = d && (d.specs || []).find((z) => z.sid === sid);
    const weeks = Number(tr.querySelector('.rx-weeks').value) || 0;
    const doseTxt = tr.querySelector('.rx-dose').value;
    const freq = tr.querySelector('.rx-freq').value;
    let boxes = 0;
    let pack = 0, perDay = 0;
    if (s && weeks > 0) {
      const st = parseStrength(s.label);
      pack = parsePackCount(s.label);
      const doseMg = doseToMg(doseTxt);
      if (st && doseMg && pack > 0) {
        perDay = (doseMg / st.mg) * freqMult(freq);
        boxes = Math.max(0, Math.round((perDay * weeks * 7 / pack) * 100) / 100);
      } else if (d && d.tcmDose) {
        // 中成药/饮片：与化学药一致，每次量 × 频次 × 天数 ÷ 每盒量
        const td = d.tcmDose;
        const m = String(doseTxt).match(/^\s*(\d+(?:\.\d+)?)/);
        const perDose = m ? Number(m[1]) : td.perDose;
        perDay = perDose * freqMult(freq);
        pack = td.pack;
        boxes = Math.max(0.25, Math.round((perDay * weeks * 7 / td.pack) * 100) / 100);
      } else {
        const mm = String(doseTxt).match(/^\s*(\d+(?:\.\d+)?)\s*×/);
        const mult = mm ? Number(mm[1]) : 1;
        boxes = Math.max(0.25, Math.round((weeks / 4) * mult * 100) / 100);
      }
    }
    tr.dataset.boxes = String(boxes);
    const days = boxes && perDay ? Math.round((boxes * pack) / perDay) : 0;
    tr.querySelector('.rx-boxes').innerHTML = boxes ? boxes.toFixed(2) + ' 盒' + (days ? `<br><span class="hint">≈${days}天</span>` : '') : '—';
    tr.querySelector('.rx-sub').textContent = s && boxes ? (s.price * boxes).toFixed(2) + ' cyen' : '—';
  });
}

async function doPrescribe(p) {
  const items = [...document.querySelectorAll('#rx-rows tr')].map((tr) => ({
    drug: tr.querySelector('.rx-drug').value,
    spec: tr.querySelector('.rx-spec').value,
    dose: tr.querySelector('.rx-dose').value,
    freq: tr.querySelector('.rx-freq').value,
    weeks: Number(tr.querySelector('.rx-weeks').value) || 0,
    boxes: Number(tr.dataset.boxes || 0),
  })).filter((x) => x.drug && x.boxes > 0);
  const services = [...document.querySelectorAll('#svc-rows tr')].map((tr) => ({
    id: tr.querySelector('.svc-sel').value,
    times: Math.max(1, Number(tr.querySelector('.svc-times').value) || 1),
  }));
  if (!items.length && !services.some((x) => x.id)) return toast('无药物处方需至少添加一项处置（如 CBT、心理教育）', true);
  const cbt = services.some((s) => s.id === 'cbt');
  const subjective = $('#rx-subj').value.trim();
  const pharmNote = $('#rx-pharm').value.trim();
  const patientNote = $('#rx-pat').value.trim();
  $('#rx-go').disabled = true;
  const ld = showLoading('开方结算', '药师在核对剂量与相互作用，患者在外面等消息……');
  try {
    const r = await api('/prescribe', { pid: p.pid, items, cbt, services, subjective, pharmNote, patientNote });
    S = r.state; render();
    ld.close();
    const fresh = S.queue.find((x) => x.pid === p.pid) || p;
    status(`已结算：${r.ev.names.join('＋')}　+${r.ev.fee} cyen`);
    const srcDlg = document.querySelector('#rx-rows');
    if (srcDlg) closeDialog(srcDlg.closest('.dialog'));
    showSettled(fresh, `<div class="mh"><h3>${fresh.name} <span class="hint">${fresh.pid}</span></h3><div class="meta">结算完成 · 可点「查看」再次打开</div></div>`);
    maybeShowRevoked();
  } catch (e) {
    ld.close();
    if (/吊销|游戏结束/.test(e.message || '')) { maybeShowRevoked(true); return; }
    toast(e.message, true);
    if (/离线模式/.test(e.message)) { showOfflineBlock(e.message); return; }
    if (/库存不足/.test(e.message)) {
      const c = openDialog('库存不足', `
        <div class="sec"><p style="line-height:1.8">${e.message}</p>
          <p class="hint">可以先去药房补货，再回来重新开方（已填内容仍保留）。</p></div>
        <div class="rx-foot"><span style="flex:1"></span>
          <button id="go-pharm" class="btn primary">去药房采购</button>
          <button id="go-close" class="btn">知道了</button></div>`);
      c.querySelector('#go-close').onclick = closeDialog;
      c.querySelector('#go-pharm').onclick = () => {
        const dm = String(e.message || '').match(/^(.+?)（[^（）]*）库存不足/);
        const drugName = dm ? dm[1] : '';
        closeDialog();
        const tab = document.querySelector('.tab[data-tab="pharmacy"]');
        if (tab) tab.click();
        const mainWin = document.querySelector('.window'); if (mainWin) bringFront(mainWin);
        if (drugName) {
          const search = $('#drug-search'); if (search) search.value = drugName;
          const cf = $('#cat-filter'); if (cf) cf.value = '';
          renderDrugs();
          // 把匹配该药品的行置于药房列表最上方
          const rows = [...document.querySelectorAll('#drug-table tbody tr')];
          const exact = rows.find((tr) => (tr.querySelector('td')?.textContent || '').trim() === drugName);
          if (exact) {
            const tb = exact.parentElement;
            rows.filter((tr) => tr !== exact && (tr.querySelector('td')?.textContent || '').trim() === drugName).forEach((tr) => tb.prepend(tr));
            tb.prepend(exact);
          }
          const wrap = document.querySelector('#tab-pharmacy .tablewrap');
          if (wrap) wrap.scrollTop = 0;
        }
      };
    }
  }
  $('#rx-go').disabled = false;
}

/* ---------------- 采购 ---------------- */
const buyFactor = (q) => { const n = Math.max(1, Number(q) || 1); return 0.80 + 1.30 / (1 + Math.pow(n / 16, 1.8)); };

function openRestock(d, s) {
  const c = openDialog('药品采购', `
    <div class="sec"><h4>${d.name} · ${s.label}</h4><div class="tx">
      零售价：${s.price.toFixed(2)} cyen（${s.cny} 元）　基准进价：${s.cost.toFixed(2)} cyen<br>
      该规格库存：${s.stock}　（${d.name} 全部规格合计 ${d.stock}）<br>
      <span class="hint">采购单价随数量平滑下降：10 盒以内一律高于零售价，越多越便宜，最终趋近基准进价的 80%。</span>
    </div></div>
    <div class="form" style="padding:0">
      <label>采购数量 <input id="rs-qty" class="input" type="number" min="1" max="999" value="6" style="width:120px"></label>
      <div class="tx" style="margin-top:8px" id="rs-info">—</div>
    </div>
    <div class="rx-foot" style="margin-top:12px">
      <span style="flex:1"></span>
      <button id="rs-ok" class="btn primary">确定采购</button>
      <button id="rs-cancel" class="btn">取消</button>
    </div>`);
  const qty = c.querySelector('#rs-qty');
  const info = c.querySelector('#rs-info');
  const calc = () => {
    const n = Math.max(1, Math.min(999, Number(qty.value) || 1));
    const unit = Math.round(s.cost * buyFactor(n) * 100) / 100;
    const total = Math.round(unit * n * 100) / 100;   // 与后端一致：先取整单价，再取整合计
    const vsRetail = unit / s.price;
    const margin = s.price - unit;                       // 每盒毛利（按零售价卖出）
    const marginPct = (margin / s.price) * 100;
    const totalProfit = margin * n;
    // 单价低于零售价的最小进货量（最多找 200 盒）
    let breakeven = null;
    for (let k = 1; k <= 200; k++) { if (s.cost * buyFactor(k) < s.price) { breakeven = k; break; } }
    const affordable = total <= S.cash;
    info.innerHTML =
      `单价 <b>${unit.toFixed(2)}</b> cyen（零售的 ${(vsRetail * 100).toFixed(0)}%）　合计 <b>${total.toFixed(2)}</b> cyen　采购后库存 <b>${(s.stock + n).toFixed(1)}</b><br>` +
      `每盒毛利：<b>${margin.toFixed(2)}</b> cyen（毛利率 ${marginPct.toFixed(0)}%）　按零售价卖完预计毛利 <b>${totalProfit.toFixed(2)}</b> cyen<br>` +
      `现金余额：<b>${S.cash.toFixed(2)}</b> cyen ${affordable ? '' : '<span style="color:#a00000">（不足以支付本次采购）</span>'}` +
      (vsRetail > 1
        ? `<br><span style="color:#a35a00">⚠ 零星采购附加费：单价高于零售价，进 ${breakeven ? breakeven + ' 盒起' : '大量'} 才低于零售价。</span>`
        : `<br><span style="color:#1a6b1a">✓ 单价低于零售价，每盒可赚 ${margin.toFixed(2)} cyen${breakeven && n < breakeven ? '' : ''}。</span>`);
  };
  qty.oninput = calc; calc();
  c.querySelector('#rs-cancel').onclick = closeDialog;
  c.querySelector('#rs-ok').onclick = async () => {
    const n = Math.max(1, Math.min(999, Number(qty.value) || 1));
    try {
      const r = await api('/restock', { drug: d.id, spec: s.sid, qty: n });
      S = r.state; render(); closeDialog(); toast(`采购 ${n} 盒，单价 ${r.unit}，支出 ${r.total} cyen`);
    } catch (e) { toast(e.message, true); }
  };
}

/* ---------------- 引进新药 ---------------- */
function openIntroduce(prefill) {
  const hasKey = !!CFG?.hasKey;
  const c = openDialog('引进新药', `
    <div class="form" style="padding:0">
      <p class="hint">${hasKey ? '已配置 API：只填药名即可，规格与价格由 AI 补全（中国市场常见规格与零售价）。' : '未配置 API：请手动填写规格与人民币零售价。'}</p>
      <label>药名 <input id="in-name" class="input" placeholder="如 布南色林" value="${String(prefill || '').replace(/"/g, '&quot;')}"></label>
      <label>规格 <input id="in-spec" class="input" placeholder="盒 10mg×14片（可留空）"></label>
      <label>人民币零售价（元/盒） <input id="in-cny" class="input" type="number" min="1" placeholder="${hasKey ? '可留空' : '必填'}"></label>
      <label>要点（可留空） <input id="in-note" class="input" placeholder="嗜睡、体重增加…"></label>
    </div>
    <div class="rx-foot"><span style="flex:1"></span>
      <button id="in-ok" class="btn primary">引进</button>
      <button id="in-cancel" class="btn">取消</button></div>`);
  c.querySelector('#in-cancel').onclick = closeDialog;
  c.querySelector('#in-ok').onclick = async () => {
    const name = c.querySelector('#in-name').value.trim();
    if (!name) return toast('请填药名', true);
    const cnyRaw = c.querySelector('#in-cny').value.trim();
    const body = { name,
      spec: c.querySelector('#in-spec').value.trim() || undefined,
      cny: cnyRaw ? Number(cnyRaw) : undefined,
      note: c.querySelector('#in-note').value.trim() || undefined };
    if (!CFG?.hasKey && !body.cny) return toast('未配置 API 时必须填价格', true);
    try {
      const r = await api('/introduce', body);
      S = r.state; render(); closeDialog(); toast(`已引进 ${r.drug.name}（${r.drug.price} cyen/盒）`);
    } catch (e) { toast(e.message, true); }
  };
}

/* ---------------- 其他 ---------------- */
/* 加载弹窗：等待 LLM 等耗时操作时显示，完成/失败后关闭 */
function showLoading(title, msg) {
  openDialog(title || '请稍候', `
    <div class="sec" style="text-align:center;padding:34px 10px">
      <div style="font-size:26px;margin-bottom:10px">⏳</div>
      <div style="font-size:14px">${msg || '正在处理…'}</div>
      <div class="hint" style="margin-top:8px">诊室外人声嘈杂，稍等片刻……</div>
    </div>`);
  const dlgEl = dlgStack[dlgStack.length - 1];
  return { close: () => closeDialog(dlgEl) };
}

async function newDay() {
  const btn = $('#btn-newday');
  if (btn) btn.disabled = true;
  const ld = showLoading('下一天', '候诊区又坐满了人，正在安排明日的号源……');
  try {
    const r = await api('/newday');
    S = r.state; render();
    ld.close();
    toast(`第 ${S.day} 天：${S.queue.length} 位患者${r.src === 'ai' ? '（AI 生成病例）' : ''}`);
    if (r.audit) showAudit(r.audit);
    if (Array.isArray(r.noShows) && r.noShows.length) showNoShows(r.noShows);
    maybeShowRevoked();
    // 离线模式：每天弹一次提醒（内含开始引导的全部身份选项）
    if (!CFG.hasKey) setTimeout(() => showWelcome({ offlineDay: S.day }), 400);
  } catch (e) {
    ld.close();
    if (/吊销|游戏结束/.test(e.message || '')) maybeShowRevoked(true);
    else toast(e.message, true);
  }
  finally { if (btn) btn.disabled = false; }
}

/* 今日爽约提醒（应复诊当天未到的患者） */
function showNoShows(list) {
  const rows = list.map((x) => `<div style="padding:6px 0;border-bottom:1px solid #eee">
    <b>${x.name || '患者'}</b>（${x.pid || ''}）${x.dx ? '· ' + x.dx : ''}
    ${x.urgent ? '<span style="color:#c00">【高风险】</span>' : ''}
    <div class="hint">${x.reason || '今日未到诊'}</div></div>`).join('');
  const c = openDialog('今日爽约提醒', `<div class="sec"><p style="margin-top:0">今天有 <b>${list.length}</b> 位到期复诊患者没有来：</p>${rows}
    <p class="hint">爽约原因与上次处方/患者风险有关；带「高风险」标记的患者建议尽快主动随访。</p></div>
    <div class="rx-foot"><span style="flex:1"></span><button id="ns-ok" class="btn primary">知道了</button></div>`);
  c.querySelector('#ns-ok').onclick = closeDialog;
}

/* 声望归零：鱼峰区卫健委吊销执照通知（游戏结束） */
let revokedShownFor = null;
function maybeShowRevoked(force) {
  if (!force && !(S && S.revoked)) return;
  const key = (S && S.revoked && S.revoked.day) || 'revoked';
  if (!force && revokedShownFor === key) return;
  revokedShownFor = key;
  const day = (S && S.revoked && S.revoked.day) || (S && S.day) || 0;
  const doc = {
    org: '柳州市鱼峰区卫生健康委员会',
    title: '关于吊销医疗机构执业许可证的通知',
    no: `柳鱼卫医罚字〔${new Date().getFullYear()}〕第 ${String(day).padStart(3, '0')} 号`,
    meta: ['受送达单位：广西壮族自治区精神卫生中心全科诊室', '法定代表人/负责人：玩家（门诊医生）'],
    sections: [
      { h: '一、吊销依据', p: [`经查，你单位在执业活动中多次因处方管理、医保基金使用及患者投诉等问题被责令整改，机构不良执业行为记分已累计达到吊销标准，声誉归零。上述行为违反了《医疗机构管理条例》《处方管理办法》等有关规定。`] },
      { h: '二、处理决定', p: [`自第 ${day} 天起吊销你单位《医疗机构执业许可证》，责令立即停止执业活动，并收回相关证照。本通知送达之日起，游戏结束。`] },
      { h: '三、权利告知', p: ['如不服本决定，可自收到本通知之日起六十日内依法申请行政复议，或六个月内向人民法院提起行政诉讼。'] },
    ],
    sign: ['检查人员：鱼峰区卫生健康委员会', `报告日期：第 ${day} 天`],
    note: '（本文书为游戏内模拟内容，不具备任何法律效力。）',
  };
  const c = openDialog('吊销执业执照 · 游戏结束', `<div class="sec">${docHtml(doc)}</div>
    <div class="rx-foot"><span style="flex:1"></span><button id="rev-reset" class="btn primary">重新开档</button><button id="rev-close" class="btn">关闭</button></div>`);
  c.querySelector('#rev-close').onclick = closeDialog;
  c.querySelector('#rev-reset').onclick = async () => {
    try {
      const r = await api('/reset', {});
      S = r.state; if (r.config) CFG = r.config;
      revokedShownFor = null;
      closeDialog(c.closest('.dialog'));
      render();
      if (!S.department) showDepartmentChooser();
      else toast('已重新开档，请重新开始');
    } catch (e) { toast(e.message, true); }
  };
}

function docHtml(d) {
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  return `<div class="doc">
    <div class="doc-org">${esc(d.org)}文件</div>
    <div class="doc-rule"></div>
    <div class="doc-no">${esc(d.no)}</div>
    <div class="doc-title">${esc(d.title)}</div>
    <div class="doc-meta">${(d.meta || []).map((m) => `<div>${esc(m)}</div>`).join('')}</div>
    ${(d.sections || []).map((s) => `<div class="doc-sec"><h4>${esc(s.h)}</h4>${s.p.map((p) => `<p>${esc(p)}</p>`).join('')}</div>`).join('')}
    <div class="doc-sign">${(d.sign || []).map((x) => `<div>${esc(x)}</div>`).join('')}</div>
    <div class="doc-note">${esc(d.note || '')}</div>
  </div>`;
}

function showAudit(a) {
  const pct = (v) => (v * 100).toFixed(1) + '%';
  const c = openDialog('鱼峰区卫健委稽查 · 稽查报告', `
    <div class="sec">${a.doc ? docHtml(a.doc) : `<pre class="report">${a.text || ''}</pre>`}</div>
    <div class="sec"><table class="listview"><tbody>
      <tr><td>周期处方金额</td><td><b>${a.amount.toFixed(2)} cyen</b></td></tr>
      <tr><td>目录外用药金额</td><td><b>${a.outAmount.toFixed(2)} cyen（${pct(a.outAmountRatio)}）</b> <span class="hint">控制线 33%</span></td></tr>
      <tr><td>不良事件</td><td><b>${a.aeCount} 起</b>，严重度累计 <b>${a.aeScore.toFixed(1)}</b></td></tr>
    </tbody></table></div>
    <div class="sec"><p style="line-height:1.9"><b>处理结论：</b>${a.verdict}</p>
      ${a.fine ? `<p style="color:#a00000">罚款：<b>${a.fine} cyen</b></p>` : ''}
      ${a.repLoss ? `<p style="color:#a00000">声望：<b>-${a.repLoss}</b></p>` : ''}
      ${!a.fine && !a.repLoss ? '<p class="hint">本次未产生处罚。</p>' : ''}
    </div>
    ${a.appeal ? `<div class="sec"><h4>申诉记录与复核回复</h4><div class="tx">
      <b>申诉材料：</b>${a.appeal.reason || a.appealReason || '（未保存）'}<br>
      <b>复核回复：</b>${a.appeal.note || a.appeal.text || '（无）'}<br>
      <b>结果：</b><span style="color:${a.appeal.ok ? '#1a6b1a' : '#a00000'}">${a.appeal.text}</span>
    </div></div>` : (a.appealed ? '<div class="sec"><p class="hint">该次稽查已申诉（记录缺失）</p></div>' : '')}
    <div class="rx-foot"><span style="flex:1"></span>
      ${!a.appealed ? '<button id="audit-appeal" class="btn">申诉</button>' : ''}
      <button id="audit-ok" class="btn primary">知道了</button></div>`);
  c.querySelector('#audit-ok').onclick = closeDialog;
  const ab = c.querySelector('#audit-appeal');
  if (ab) ab.onclick = () => appealAudit(a);
}

async function appealAudit(a) {
  const dlg = openDialog('稽查处罚申诉', `
    <div class="sec"><p style="line-height:1.8">请撰写申诉材料（会提交给鱼峰区卫健委复核）。可说明：指控事实有误、用药有指南/说明书依据、目录外用药的正当理由、不良事件归因等。</p>
      <p class="hint">本次稽查：目录外金额占比 ${(a.outAmountRatio * 100).toFixed(1)}%；不良事件 ${a.aeCount} 起（严重度 ${a.aeScore}）；结论：${a.verdict}</p>
      <div class="tx" style="background:#f7f7ef;margin-top:6px"><b>可核实依据示例（复核会逐条核对，空泛理由一律维持）</b><br>
        ① 指南条款：《××指南》第×条／推荐级别；<br>
        ② 说明书依据：药品说明书「用法用量」原文（剂量、频次、疗程）；<br>
        ③ 病例事实：该患者既往用药失败记录、共病、知情同意记录；<br>
        ④ 目录依据：该药/处置属于医保甲/乙类或已备案的目录外使用理由；<br>
        ⑤ 不良事件归因：时间关系、停药后转归、排除其他原因的记录。</div>
    </div>
    <div class="sec"><textarea id="ap-a-reason" class="input" rows="6" style="width:100%" placeholder="例：所涉处方均为二线用药且有既往治疗失败记录，符合《精神药品临床应用指导原则》；目录外用药系患者拒绝一线方案后知情选择，已签署知情同意并留存记录。"></textarea></div>
    <div class="rx-foot"><span style="flex:1"></span>
      <button id="ap-a-cancel" class="btn">取消</button>
      <button id="ap-a-submit" class="btn primary">提交申诉</button></div>`);
  dlg.querySelector('#ap-a-cancel').onclick = closeDialog;
  dlg.querySelector('#ap-a-submit').onclick = async () => {
    const reason = dlg.querySelector('#ap-a-reason').value.trim();
    if (reason.length < 20) return toast('申诉材料太短，至少写 20 个字', true);
    const btn = dlg.querySelector('#ap-a-submit');
    btn.disabled = true; btn.textContent = '复核中…';
    try {
      const r = await api('/audit/appeal', { id: a.id != null ? a.id : a.idx, index: a.id != null ? a.id : a.idx, reason });
      S = r.state; render();
      const rep = r.report;
      toast(rep.appeal.ok ? `申诉成功：${rep.appeal.text}` : `申诉被驳回：${rep.appeal.text}`, !rep.appeal.ok);
      closeDialog(dlg.closest('.dialog'));
      showAudit(rep);
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = '提交申诉'; }
  };
}

function renderAudits() {
  const tb = $('#audit-body');
  if (!tb) return;
  const nx = S.audit && S.audit.nextDay ? `下次稽查预计第 ${S.audit.nextDay} 天` : '';
  const el2 = $('#audit-next'); if (el2) el2.textContent = nx;
  const list = (S.audit && S.audit.history) || [];
  tb.innerHTML = '';
  if (!list.length) { tb.innerHTML = '<tr><td colspan="9">暂无稽查记录</td></tr>'; return; }
  list.slice().reverse().forEach((a) => {
    const tr = el('tr');
    tr.innerHTML = `<td>第 ${a.day} 天</td><td>${a.from}–${a.to}</td><td>${a.amount.toFixed(2)}</td>
      <td>${a.outAmount.toFixed(2)}（${(a.outAmountRatio * 100).toFixed(1)}%）</td>
      <td>${a.aeCount} 起/${a.aeScore.toFixed(1)}</td><td>${(a.severity * 100).toFixed(0)}</td>
      <td>${a.verdict}</td><td>${a.fine}</td>
      <td><button class="btn audit-view-btn" data-id="${a.id != null ? a.id : a.idx}">查看</button> ${a.appealed ? (a.appeal ? (a.appeal.ok ? '申诉成功' : '申诉驳回') : '已申诉') : `<button class="btn audit-appeal-btn" data-id="${a.id != null ? a.id : a.idx}">申诉</button>`}</td>`;
    tb.appendChild(tr);
  });
  tb.querySelectorAll('.audit-view-btn').forEach((b) => {
    b.onclick = () => {
      const a = list.find((x) => String(x.id != null ? x.id : x.idx) === b.dataset.id);
      if (a) showAudit(a);
    };
  });
  tb.querySelectorAll('.audit-appeal-btn').forEach((b) => {
    b.onclick = () => {
      const a = list.find((x) => String(x.id != null ? x.id : x.idx) === b.dataset.id);
      if (a) appealAudit(a);
    };
  });
}
/* 站内输入弹窗（替代原生 prompt，避免冻结页面与系统框破坏 XP 风格） */
function uiPrompt(title, label, value, placeholder) {
  return new Promise((resolve) => {
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
    const isPw = /密码/.test(String(title || '') + String(label || '') + String(placeholder || ''));
    const c = openDialog(title, `
      <div class="sec"><label>${esc(label || '')}<input id="uip" class="input" type="${isPw ? 'password' : 'text'}" autocomplete="${isPw ? 'new-password' : 'off'}" style="width:100%;margin-top:6px" value="${esc(value || '')}" placeholder="${esc(placeholder || '')}"></label></div>
      <div class="rx-foot"><span style="flex:1"></span><button id="uip-cancel" class="btn">取消</button><button id="uip-ok" class="btn primary">确定</button></div>`);
    const inp = c.querySelector('#uip');
    const done = (v) => { closeDialog(c.closest('.dialog')); resolve(v); };
    c.querySelector('#uip-ok').onclick = () => done(inp.value.trim());
    c.querySelector('#uip-cancel').onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value.trim()); if (e.key === 'Escape') done(null); };
    setTimeout(() => inp.focus(), 30);
  });
}
function uiConfirm(title, msg) {
  return new Promise((resolve) => {
    const c = openDialog(title, `
      <div class="sec"><p style="line-height:1.8">${String(msg || '').replace(/\n/g, '<br>')}</p></div>
      <div class="rx-foot"><span style="flex:1"></span><button id="uic-no" class="btn">取消</button><button id="uic-yes" class="btn primary">确定</button></div>`);
    c.querySelector('#uic-no').onclick = () => { closeDialog(c.closest('.dialog')); resolve(false); };
    c.querySelector('#uic-yes').onclick = () => { closeDialog(c.closest('.dialog')); resolve(true); };
  });
}

/* 离线拦截：API 功能不再用预设文案；给出警告与配置入口 */
function showOfflineBlock(msg) {
  const c = openDialog('离线模式提醒', `
    <div class="sec"><div class="warn">${msg || '当前为离线模式，该功能需要 AI。'}</div>
      <p class="hint" style="margin-top:8px">离线模式下不再提供预设点评/评价答案；配置 API Key（或测试密钥）后可继续获得完整玩法。</p></div>
    <div class="rx-foot"><span style="flex:1"></span>
      <button id="off-close" class="btn">知道了</button>
      <a id="off-cfg" href="#" class="btn primary" style="text-decoration:none">去配置 API</a></div>`);
  c.querySelector('#off-close').onclick = closeDialog;
  c.querySelector('#off-cfg').onclick = (e) => { e.preventDefault(); closeDialog(); showWelcome(); };
}

async function ask() {
  const q = $('#ask-input').value.trim();
  if (!q) return toast('请输入问题', true);
  $('#btn-ask').disabled = true;
  $('#ask-answer').textContent = '查询中…（AI 可能需几秒）';
  try {
    const r = await api('/ask', { q });
    if (r.offline) { $('#ask-answer').textContent = ''; showOfflineBlock(r.missing); $('#btn-ask').disabled = false; return; }
    $('#ask-answer').textContent = r.answer;
    status(r.usedLLM ? '助手：LLM 回答' : '助手：离线收录模式');
  } catch (e) { $('#ask-answer').textContent = '出错了：' + e.message; }
  $('#btn-ask').disabled = false;
}
async function saveConfig() {
  try {
    const key = $('#cfg-key').value.trim();
    let masterPassword;
    if (key) {
      masterPassword = await uiPrompt('设置主密码', '设置主密码（至少 4 位，用于加密保存 API Key；忘记需重填 Key）', '', '主密码（≥4 位）');
      if (!masterPassword || masterPassword.length < 4) return toast('需要至少 4 位主密码才能保存 API Key', true);
    }
    const r = await api('/config', {
      baseUrl: $('#cfg-url').value.trim(),
      apiKey: key || undefined,
      masterPassword: masterPassword || undefined,
      model: $('#cfg-model').value.trim(),
    });
    CFG = { ...(CFG || {}), ...r.config }; renderConfig(); toast('已保存');
  } catch (e) { toast(e.message, true); }
}

/* ---------------- 背景轮播（柳州实景） ---------------- */
const BG_LIST = ['bg/3.jpg', 'bg/4.jpg', 'bg/0.webp', 'bg/1.webp', 'bg/5.jpg', 'bg/2.webp', 'bg/6.jpg', 'bg/7.jpg'];
let bgIdx = 0;
function rotateBg(fast) {
  const a = document.getElementById('bgA'), b = document.getElementById('bgB');
  if (!a || !b) return;
  const useA = !a.classList.contains('show');
  const layer = useA ? a : b, other = useA ? b : a;
  layer.style.backgroundImage = `url('${BG_LIST[bgIdx % BG_LIST.length]}')`;
  bgIdx += 1;
  layer.classList.add('show');
  other.classList.remove('show');
  if (fast) { layer.style.transition = 'none'; setTimeout(() => (layer.style.transition = ''), 60); }
}

/* ---------------- 窗口：拖动与缩放 ---------------- */
function initWindow() {
  const win = document.querySelector('.window');
  if (!win) return;
  const g = readGeom('lc_win');
  const vw = innerWidth, vh = innerHeight;
  const w = Math.min(g?.w || 1240, vw - 16);
  const h = Math.min(g?.h || Math.min(880, vh - 40), vh - 16);
  const x = Math.min(Math.max(0, g?.x ?? Math.round((vw - w) / 2)), Math.max(0, vw - 200));
  const y = Math.min(Math.max(0, g?.y ?? 18), Math.max(0, vh - 80));
  win.style.left = x + 'px'; win.style.top = y + 'px';
  win.style.width = w + 'px'; win.style.height = h + 'px';
  makeFloating(win, { minW: 760, minH: 460, key: 'lc_win' });
  addEventListener('resize', () => {
    const r = win.getBoundingClientRect();
    if (r.right > innerWidth) win.style.left = Math.max(0, innerWidth - r.width) + 'px';
    if (r.bottom > innerHeight) win.style.top = Math.max(0, innerHeight - r.height) + 'px';
  });
}

/* ---------------- 启动向导 ---------------- */
let TESTKEY = { configured: false, masked: null };

function closeWizardDialogs() {
  dlgStack.slice().forEach((d) => { if (d.dataset && d.dataset.wizard === '1') { const i = dlgStack.indexOf(d); if (i >= 0) dlgStack.splice(i, 1); d.remove(); } });
  resumeDepartmentIfNeeded();
}
/* 配置流程结束（保存 Key / 测试 Key / 离线跳过 / 关闭弹窗）后，若还没选科室，必须回到科室选择 */
function resumeDepartmentIfNeeded() {
  if (!(S && !S.department && !deptChooserOpen)) return;
  setTimeout(() => { if (S && !S.department && !deptChooserOpen) showDepartmentChooser(); }, 30);
}
function showWelcome(opts) {
  const offlineDay = opts && opts.offlineDay;
  const c = openDialog(offlineDay ? `离线模式提醒（第 ${offlineDay} 天）` : '欢迎来到柳州模拟器 Expansion', `
    <div class="sec"><h2 style="font-size:16px;margin-bottom:8px">柳州模拟器 · Liuzhou Nerves Expansion</h2>
      ${offlineDay ? `<div class="warn" style="margin-bottom:10px">⚠ 你当前处于<b>离线模式</b>（第 ${offlineDay} 天）：AI 病例、处方点评、用药助手、量表评定不可用，评价退回规则引擎。配置 API 后即可获得完整玩法。</div>` : ''}
      <p style="line-height:1.8">这是一款多科室门诊经营游戏（Expansion 实验分支，对应本体 V1.4.16-alpha-1227）。部分功能（AI 病例、处方点评、用药助手、非精神科生成）需要调用大模型 API。<br>
      请先配置身份/API；关闭本向导后会回到<b>科室选择</b>。</p>
      <p style="line-height:1.8">申请测试密钥或有反馈意见：可发邮件至 <a href="mailto:huangjr26@outlook.com">huangjr26@outlook.com</a>、<a href="mailto:tuberosum@foxmail.com">tuberosum@foxmail.com</a>（不常查看邮箱，建议两个邮箱都发；申请测试密钥请提供通信方式和个人基本信息）。</p></div>
    <div class="sec">
      <label style="display:block;margin-bottom:4px">测试密钥（仅受邀测试者需要；访客可留空）</label>
      <input id="w-token" class="input" style="width:100%" placeholder="粘贴测试密钥">
      <div id="w-token-hint" class="hint" style="margin-top:4px">请输入测试密钥；没有的话可直接访客登入或离线游玩。</div>
    </div>
    <div class="sec" style="display:flex;flex-direction:column;gap:10px">
      <button id="w-test" class="btn primary" style="padding:10px;font-size:14px" disabled>我是邀请的测试者（需先填写有效测试密钥）</button>
      <button id="w-guest" class="btn" style="padding:10px;font-size:14px">访客登入</button>
    </div>
    <p class="hint" style="color:#a35a00">⚠ 离线模式无法获得完整玩法：AI 病例生成、处方点评、用药助手、量表评定等功能将不可用或严重降级，病例与评价会退回固定模板和规则引擎，游戏体验会明显受损。建议配置 API 后再开始。</p>
    <div style="margin-top:8px;text-align:left;padding:0 2px">
      <a href="#" id="w-skip" style="color:#1a4f8a;font-size:12px;text-decoration:underline">暂不配置，先离线游玩</a>
    </div>`);
  if (dlgStack[dlgStack.length - 1]) dlgStack[dlgStack.length - 1].dataset.wizard = '1';
  let tokenOk = false;
  const inp = c.querySelector('#w-token');
  const btn = c.querySelector('#w-test');
  const hint = c.querySelector('#w-token-hint');
  const check = async () => {
    const t = inp.value.trim();
    tokenOk = false; btn.disabled = true;
    btn.textContent = '我是邀请的测试者（需先填写有效测试密钥）';
    if (!t) { hint.textContent = TESTKEY && TESTKEY.configured ? '请输入管理员发给你的测试密钥。' : '本机未配置测试密钥，请自带 Key 或离线游玩。'; return; }
    hint.textContent = '校验中…';
    try {
      const r = await api('/testkey/verify', { token: t });
      tokenOk = true;
      btn.disabled = false;
      btn.textContent = '我是邀请的测试者（可调用测试 API）';
      hint.textContent = '密钥有效，可进入测试者选项。';
    } catch (e) {
      hint.textContent = '密钥无效：' + e.message;
    }
  };
  inp.oninput = () => { clearTimeout(inp._t); inp._t = setTimeout(check, 400); };
  inp.onchange = check;
  btn.onclick = () => { if (tokenOk) showTester(inp.value.trim()); };
  c.querySelector('#w-guest').onclick = () => showKeyForm('guest');
  c.querySelector('#w-skip').onclick = (e) => { e.preventDefault(); closeWizardDialogs(); toast('已跳过配置，可在「设置」里重新配置'); };
  // 直接点 ✕ 关闭时也视为离线；若还没选科室，之后会重新弹出科室选择
  const dlgEl = dlgStack[dlgStack.length - 1];
  if (dlgEl) {
    const x = dlgEl.querySelector('.wb.close');
    if (x) x.onclick = () => { closeWizardDialogs(); toast('已跳过配置'); };
  }
}

function showTester(token) {
  const usable = !!token;   // 已经通过服务端校验的 token 即可用，不再依赖 testkey.txt
  const c = openDialog('测试者选项', `
    <div class="sec"><p style="line-height:1.8">测试密钥已通过校验。可以选择使用测试 API Key，或自带 Key。</p></div>
    <div class="sec" style="display:flex;flex-direction:column;gap:10px">
      <button id="t-use" class="btn primary" style="padding:10px" ${usable ? '' : 'disabled'}>调用测试 API Key（希望你节制使用）</button>
      <button id="t-own" class="btn" style="padding:10px">我自带了 API Key（你是天使）</button>
      <button id="t-back" class="btn" style="padding:6px">返回</button>
    </div>
    <p class="hint">${usable ? '测试 Key 已就绪。所有请求都会消耗其额度，请勿频繁重复调用。' : '测试 Key 不可用，请选择自带 Key。'}</p>`);
  c.querySelector('#t-use').onclick = async () => {
    const masterPassword = await uiPrompt('设置主密码', '请设置主密码（至少 4 位），测试 Key 将用它加密保存在本机；忘记需重新配置', '', '主密码（≥4 位）');
    if (!masterPassword || masterPassword.length < 4) return toast('需要至少 4 位主密码', true);
    try {
      await api('/testkey/use', { token, masterPassword });
      localStorage.setItem('ln_boot', 'test');
      CFG.hasKey = true;
      CFG.testKey = true;
      CFG.model = 'deepseek-chat';
      closeWizardDialogs();
      toast('已启用测试 API Key（模型固定为 deepseek-chat），请节制使用');
      bootWizardDone();
    } catch (e) { toast(e.message, true); }
  };
  c.querySelector('#t-own').onclick = () => showKeyForm('own');
  c.querySelector('#t-back').onclick = showWelcome;
}

function showKeyForm(mode) {
  const isGuest = mode === 'guest';
  const c = openDialog(isGuest ? '访客登入' : '填写你的 API Key', `
    <div class="sec">
      <p style="line-height:1.8"><b>关于 API Key 的说明（请务必阅读）</b></p>
      <ul style="line-height:1.8;margin-left:18px">
        <li>你的 API Key <b>只保存在本机</b>的 <code>config.json</code> 文件里，不会上传到任何第三方服务器。</li>
        <li>游戏内所有 AI 请求都经由<b>本机运行的服务</b>转发到你填写的接口地址；关闭本机服务后不会再有请求。</li>
        <li>请勿在公共电脑上填写；如与他人共用本机，请在使用后到「设置 → 完全重置」中清除。</li>
        <li>Key 的额度、计费与安全由你与所选服务商负责，本项目不承担相关责任。</li>
        <li>AI 生成内容仅用于游戏，不构成任何医疗建议。</li>
      </ul>
    </div>
    <div class="form" style="padding:0">
      <label>接口地址 <input id="k-url" class="input" placeholder="https://api.deepseek.com/v1" value="${CFG?.baseUrl || 'https://api.deepseek.com/v1'}"></label>
      <label>API Key <input id="k-key" class="input" type="password" placeholder="sk-..."></label>
      <label>主密码（≥4 位，用于加密保存 Key）<input id="k-pass" class="input" type="password" placeholder="本机加密口令，忘记需重填 Key"></label>
      <label>模型 <input id="k-model" class="input" placeholder="deepseek-chat" value="${CFG?.model || 'deepseek-chat'}"></label>
    </div>
    <div class="rx-foot" style="margin-top:8px">
      <span style="flex:1"></span>
      <button id="k-save" class="btn primary">保存并进入</button>
      <button id="k-skip" class="btn">离线进入（体验不完整）</button>
    </div>`);
  c.querySelector('#k-save').onclick = async () => {
    const apiKey = c.querySelector('#k-key').value.trim();
    const masterPassword = c.querySelector('#k-pass').value;
    if (!apiKey) return toast('请填写 API Key（或选择离线进入）', true);
    if (masterPassword.length < 4) return toast('主密码至少 4 位，用于加密保存 API Key', true);
    try {
      const r = await api('/config', {
        baseUrl: c.querySelector('#k-url').value.trim(),
        apiKey,
        masterPassword,
        model: c.querySelector('#k-model').value.trim(),
      });
      CFG = { ...(CFG || {}), ...r.config };
      closeWizardDialogs();
      toast('API 已保存到本机 config.json');
      bootWizardDone();
    } catch (e) { toast(e.message, true); }
  };
  c.querySelector('#k-skip').onclick = () => {
    closeWizardDialogs();
    toast('已进入离线模式');
  };
}

function bootWizardDone() {
  localStorage.setItem('ln_wizard_done', '1');
  renderConfig();
}

/* ---------------- 初始化 ---------------- */
let autoUpdateShown = false;
async function autoCheckUpdate() {
  if (autoUpdateShown) return;
  try {
    const r = await api('/update');
    if (!r || !r.ok || !r.hasUpdate) return;
    autoUpdateShown = true;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
    const c = openDialog('发现新版本', `<div class="sec"><p style="line-height:1.8">检测到新版本 <b>${esc(r.latest || '')}</b>（当前 ${esc(r.current || APP_VER)}）。<br>可以前往 GitHub 发布页查看更新内容。</p></div>
      <div class="rx-foot"><span style="flex:1"></span><button id="upd-open" class="btn primary">查看发布页</button><button id="upd-close" class="btn">稍后再说</button></div>`);
    const dlg = c.closest('.dialog');
    if (dlg) { dlg.style.width = 'min(460px, 94vw)'; dlg.style.height = 'auto'; dlg.style.minHeight = '0'; }
    c.querySelector('#upd-close').onclick = closeDialog;
    c.querySelector('#upd-open').onclick = () => { if (r.html_url) window.open(r.html_url, '_blank', 'noopener'); closeDialog(); };
  } catch (e) { /* 离线/网络失败静默，不打扰游戏 */ }
}
async function boot() {
  const r = await api('/state');
  S = r.state; CFG = r.config; CNY = r.cny; TESTKEY = r.testkey || TESTKEY;
  APP_VER = r.ver || ''; APP_NAME = r.verName || ''; APP_EDITION = r.edition || 'Liuzhou Nerves Expansion'; APP_BASE_VERSION = r.baseVersion || 'V1.4.16-alpha-1227';
  const verEl = $('#ver'); if (verEl) verEl.textContent = APP_EDITION + ' ' + (r.ver || '') + (r.verName ? ' (' + r.verName + ')' : '');
  // 分类筛选下拉
  const cf = $('#cat-filter');
  if (cf && cf.options.length <= 1) {
    CAT_ORDER.forEach((c) => {
      const o = document.createElement('option');
      o.value = c; o.textContent = CAT_NAME[c];
      cf.appendChild(o);
    });
  }
  rotateBg(true);
  setInterval(() => rotateBg(false), 9000);
  render(); status('就绪');
  refreshSaves();
  setTimeout(() => maybeShowRevoked(), 500);
  setTimeout(autoCheckUpdate, 900);
  // Expansion：全新存档先选择科室；选择之前不自动推进到第 1 天
  if (!S.department) { showDepartmentChooser(); return; }
  if (!(S.queue || []).length) { try { const n = await api('/newday'); S = n.state; } catch (e) {} }
  render();
  // 启动流程：先解锁加密 Key → 明文 Key 提示设主密码 → 无 Key 显示向导
  if (CFG && CFG.locked) showUnlockDialog();
  else if (CFG && CFG.plainKey) showSetMasterDialog();
  else if (!CFG || !CFG.hasKey) showWelcome();
}

/* ---------------- Expansion：科室选择 ---------------- */
let APP_EDITION = 'Liuzhou Nerves Expansion', APP_BASE_VERSION = 'V1.4.16-alpha-1227';
async function showDepartmentChooser() {
  if (deptChooserOpen) return;
  deptChooserOpen = true;
  let info;
  try { info = await api('/departments'); } catch (e) { deptChooserOpen = false; toast('读取科室列表失败：' + e.message, true); return; }
  const presets = (info.presets || []).filter((p) => p.id !== 'psychiatry');
  const c = openDialog('选择科室', `
    <div class="sec"><p style="line-height:1.8"><b>${info.edition || APP_EDITION} ${info.version || APP_VER}</b><br>
      对应本体：<b>Liuzhou Nerves ${info.baseVersion || APP_BASE_VERSION}</b>（选择精神科时完全沿用本体内容）</p>
      <p class="hint">非精神科科室（含全科与自定义科室）的基础用药、处置与检查由 LLM 即时生成，首次进入请耐心等待（可能数十秒）；需要先配置可用的 API Key / 测试密钥。</p>
      <p class="hint">若当前存档已有本体进度：选择精神科可继续原进度；选择其他科室会提示重新开档并清空进度（API 配置保留）。</p>
      <div id="dept-msg" class="hint" style="min-height:18px"></div></div>
    <div class="sec"><h4>精神科</h4>
      <button class="btn primary" data-dept="psychiatry" style="width:100%;padding:8px">精神科（Liuzhou Nerves ${info.baseVersion || APP_BASE_VERSION} 本体）</button></div>
    <div class="sec"><h4>预设其他科室</h4>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        ${presets.map((p) => `<button class="btn" data-dept="${p.id}" title="${String(p.desc || '').replace(/"/g, '&quot;')}">${p.name}</button>`).join('')}
      </div></div>
    <div class="sec"><h4>自定义科室</h4>
      <div class="rx-foot" style="justify-content:flex-start">
        <input id="dept-custom" class="input" style="flex:1;min-width:180px" maxlength="20" placeholder="例：皮肤科、眼科、耳鼻喉科…">
        <button id="dept-custom-go" class="btn">生成并进入</button>
      </div>
      <p class="hint">自定义科室名最多 20 字；将按该科室生成基础配置。</p></div>
    <div class="rx-foot"><span style="flex:1"></span>
      <button id="dept-config" class="btn">去配置 API</button></div>`);
  const deptDlg = c.closest('.dialog');
  if (deptDlg) deptDlg.dataset.deptChooser = '1';
  const msg = c.querySelector('#dept-msg');
  const selectDept = async (body, label, wait) => {
    const hasProgress = (S.queue || []).some((x) => !x.done) || ((S.stats && S.stats.rx) || []).length > 0
      || Number(S.day) > 1 || (S.patients || []).length > 0;
    const isPsych = body.id === 'psychiatry';
    if (!isPsych && hasProgress) {
      const ok = await uiConfirm('重新开档', '当前存档已有本体进度。进入非精神科将重新开档并清空现有进度（API 配置保留），是否继续？');
      if (!ok) return;
      body.reset = true;
    }
    const ld = showLoading('进入科室', wait ? `正在生成「${label}」的基础用药、处置与检查，请耐心等待……` : '正在准备科室……');
    try {
      const res = await api('/department/select', body);
      S = res.state;
      if (res.config) CFG = res.config;
      ld.close();
      deptChooserOpen = false;
      closeDialog(c.closest('.dialog'));
      render();
      if (!(S.queue || []).length) { try { const n = await api('/newday'); S = n.state; } catch (e) { toast(e.message, true); } }
      render();
      toast(res.generated ? `已进入${label}：生成 ${res.generated.drugs} 种药、${res.generated.services} 项处置` : `已进入${label}（对应 Liuzhou Nerves ${APP_BASE_VERSION}）`);
      if (CFG && CFG.locked) showUnlockDialog();
      else if (CFG && CFG.plainKey) showSetMasterDialog();
      else if (!CFG || !CFG.hasKey) showWelcome();
    } catch (e) {
      ld.close();
      if (/需要.*API|LLM|AI|API Key|测试密钥/.test(e.message || '')) msg.innerHTML = '该科室需要 LLM 生成基础配置：<b>' + e.message + '</b><br>请点右下角「去配置 API」，配置完成后刷新页面（F5）再选择该科室；也可以先选择精神科。';
      else msg.textContent = '失败：' + e.message;
    }
  };
  c.querySelectorAll('[data-dept]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.dept;
      const isPsych = id === 'psychiatry';
      selectDept(isPsych ? { id: 'psychiatry' } : { id }, isPsych ? '精神科' : (btn.textContent || '该科室'), !isPsych);
    };
  });
  c.querySelector('#dept-custom-go').onclick = () => {
    const name = (c.querySelector('#dept-custom').value || '').trim();
    if (!name) { msg.textContent = '请填写自定义科室名'; return; }
    selectDept({ name }, name, true);
  };
  c.querySelector('#dept-config').onclick = () => {
    deptChooserOpen = false;
    closeDialog(c.closest('.dialog'));
    if (CFG && CFG.locked) showUnlockDialog();
    else if (CFG && CFG.plainKey) showSetMasterDialog();
    else showWelcome();
  };
}
function showUnlockDialog() {
  const c = openDialog('解锁 API Key', `
    <div class="sec"><p style="line-height:1.8">本机的 API Key 已用<b>主密码</b>加密保存在 config.json 中（不再明文存储）。请输入主密码解锁；忘记主密码的话只能重新填写 Key。</p>
      <input id="u-pass" class="input" type="password" placeholder="主密码" style="width:100%;margin-top:8px"></div>
    <div class="rx-foot"><span style="flex:1"></span>
      <button id="u-skip" class="btn">暂不解锁（离线）</button>
      <button id="u-go" class="btn primary">解锁</button></div>`);
  if (dlgStack[dlgStack.length - 1]) dlgStack[dlgStack.length - 1].dataset.wizard = '1';
  c.querySelector('#u-skip').onclick = () => closeWizardDialogs();
  c.querySelector('#u-go').onclick = async () => {
    const password = c.querySelector('#u-pass').value;
    if (!password) return toast('请输入主密码', true);
    try {
      const r = await api('/unlock', { password });
      CFG = r.config; closeWizardDialogs(); toast('已解锁'); render();
      if (S && !S.department) showDepartmentChooser();
    } catch (e) { toast(e.message, true); }
  };
}
function showSetMasterDialog() {
  const c = openDialog('设置主密码', `
    <div class="sec"><p style="line-height:1.8">检测到本机 API Key 还是<b>明文保存</b>。请设置一个主密码（至少 4 位），它只会以加密形式保护 Key，不会上传；忘记后需重新填写 Key。</p>
      <input id="sm-pass" class="input" type="password" placeholder="主密码（≥4 位）" style="width:100%;margin-top:8px"></div>
    <div class="rx-foot"><span style="flex:1"></span>
      <button id="sm-skip" class="btn">以后再说</button>
      <button id="sm-go" class="btn primary">加密保存</button></div>`);
  if (dlgStack[dlgStack.length - 1]) dlgStack[dlgStack.length - 1].dataset.wizard = '1';
  c.querySelector('#sm-skip').onclick = () => closeWizardDialogs();
  c.querySelector('#sm-go').onclick = async () => {
    const password = c.querySelector('#sm-pass').value;
    if (password.length < 4) return toast('主密码至少 4 位', true);
    try {
      const r = await api('/config', { masterPassword: password });
      CFG = r.config; closeWizardDialogs(); toast('API Key 已加密保存');
    } catch (e) { toast(e.message, true); }
  };
}
document.querySelectorAll('.tab').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    $('#tab-' + b.dataset.tab).classList.add('active');
    if (b.dataset.tab === 'stats') renderStats();
    if (b.dataset.tab === 'rxlog') renderRxLog();
  };
});
$('#btn-newday').onclick = newDay;
$('#btn-intro').onclick = () => openIntroduce(($('#drug-search')?.value || '').trim());
$('#test-name').oninput = renderTests;
$('#svc-name').oninput = renderTests;
$('#btn-reclass-all').onclick = async () => {
  if (!(await uiConfirm('整理引进药类目', '对全部引进药执行类目整理？\n有 API 时用 AI 判断，否则按名称规则归一化。'))) return;
  try {
    const r = await api('/drug/reclass', { all: true, auto: true });
    S = r.state; render();
    toast(`整理完成：${r.changed || 0} 种药品类目有更新`);
  } catch (e) { toast(e.message, true); }
};

function openClassDialog(d) {
  const opts = CAT_ORDER.filter((c) => c !== 'meme')
    .map((c) => `<option value="${c}" ${catOf(d) === c ? 'selected' : ''}>${CAT_NAME[c]}</option>`).join('');
  const c = openDialog(`${d.name} · 药品类目`, `
    <div class="sec"><p style="line-height:1.9">当前类目：<b>${CAT_NAME[catOf(d)]}</b>${d.clsRaw ? `（AI 原始输出：<code>${d.clsRaw}</code>）` : ''}</p>
      <p class="hint">类目决定规则引擎的适应症判定；无法归类时会归为「其他」，不再扣适应症分。</p></div>
    <div class="sec"><label>改为：<select id="cls-sel" class="input">${opts}</select></label></div>
    <div class="rx-foot"><span style="flex:1"></span>
      <button id="cls-ai" class="btn">AI 智能整理</button>
      <button id="cls-save" class="btn primary">保存类目</button>
      <button id="cls-cancel" class="btn">取消</button></div>`);
  c.querySelector('#cls-cancel').onclick = closeDialog;
  c.querySelector('#cls-save').onclick = async () => {
    try {
      const r = await api('/drug/reclass', { id: d.id, cls: c.querySelector('#cls-sel').value });
      S = r.state; render();
      toast('类目已更新为 ' + (CAT_NAME[catOf(r.drug)] || r.drug.cls));
      closeDialog();
    } catch (e) { toast(e.message, true); }
  };
  c.querySelector('#cls-ai').onclick = async () => {
    const btn = c.querySelector('#cls-ai');
    btn.disabled = true; btn.textContent = '整理中…';
    try {
      const r = await api('/drug/reclass', { id: d.id, auto: true });
      S = r.state; render();
      toast('AI 整理类目：' + (CAT_NAME[catOf(r.drug)] || r.drug.cls));
      closeDialog();
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = 'AI 智能整理'; }
  };
}
$('#btn-buy-scale').onclick = buyScale;
$('#btn-buy-test').onclick = buyTest;
$('#btn-save-cfg').onclick = saveConfig;
/* 主流 LLM API 接入模板 */
function testKeyActive() { return !!(CFG && CFG.testKey && !(($('#cfg-key') && $('#cfg-key').value || '').trim())); }
const LLM_PRESETS = {
  deepseek: { url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  openai: { url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  qwen: { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  kimi: { url: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  zhipu: { url: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  siliconflow: { url: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
  openrouter: { url: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat' },
  ollama: { url: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
};
if ($('#cfg-provider')) {
  $('#cfg-provider').onchange = () => {
    const v = $('#cfg-provider').value;
    if (!v) return;
    if (v === 'other') { toast('请自行填写接口地址与模型（模型也可手动输入）'); return; }
    const p = LLM_PRESETS[v];
    if (!p) return;
    $('#cfg-url').value = p.url;
    $('#cfg-model').value = testKeyActive() ? 'deepseek-chat' : p.model;
    toast('已按所选模型提供商填入地址与模型，还差 API Key（Ollama 本地模型可填任意占位 Key）');
  };
}
if ($('#cfg-model')) {
  $('#cfg-model').onchange = () => {
    if (testKeyActive() && $('#cfg-model').value.trim() !== 'deepseek-chat') {
      $('#cfg-model').value = 'deepseek-chat';
      const sel = $('#cfg-model-select'); if (sel) sel.value = 'deepseek-chat';
      toast('当前使用测试 API Key，模型只能是 deepseek-chat；要换模型请改用自己的 API Key', true);
    }
  };
}
if ($('#cfg-model-select')) {
  $('#cfg-model-select').onchange = () => {
    const val = $('#cfg-model-select').value;
    if (!val) return;
    if (testKeyActive() && val !== 'deepseek-chat') {
      $('#cfg-model-select').value = 'deepseek-chat';
      toast('当前使用测试 API Key，模型只能是 deepseek-chat；要换模型请改用自己的 API Key', true);
      return;
    }
    $('#cfg-model').value = val;
  };
}
if ($('#btn-fetch-models')) {
  $('#btn-fetch-models').onclick = async () => {
    const st = $('#cfg-model-status');
    const btn = $('#btn-fetch-models');
    btn.disabled = true; st.textContent = '正在获取模型列表…（最多 20 秒）';
    try {
      const r = await api('/models', {
        baseUrl: $('#cfg-url').value.trim(),
        apiKey: $('#cfg-key').value.trim() || undefined,
      });
      if (r.ok && Array.isArray(r.models) && r.models.length) {
        const dl = $('#cfg-model-list');
        dl.innerHTML = r.models.map((m) => `<option value="${String(m).replace(/"/g, '&quot;')}"></option>`).join('');
        const sel = $('#cfg-model-select');
        const typed = $('#cfg-model').value.trim();
        const savedModel = (CFG && CFG.model) || '';
        // 以 config.model 为准标注「当前」；测试 Key 模式固定为 deepseek-chat
        const current = testKeyActive() ? 'deepseek-chat' : (savedModel || typed);
        const models = r.models.map(String);
        const opts = ['<option value="">— 从已获取的模型中选择 —</option>'];
        for (const m of models) {
          const esc = m.replace(/"/g, '&quot;');
          opts.push(`<option value="${esc}">${esc}${m === current ? '（当前）' : ''}</option>`);
        }
        if (current && !models.includes(current)) opts.push(`<option value="${current.replace(/"/g, '&quot;')}">${current}（当前，不在列表）</option>`);
        if (typed && typed !== current && !models.includes(typed)) opts.push(`<option value="${typed.replace(/"/g, '&quot;')}">${typed}（已输入，不在列表）</option>`);
        sel.innerHTML = opts.join('');
        sel.value = (typed && models.includes(typed)) ? typed : (current || '');
        if (testKeyActive()) {
          $('#cfg-model').value = 'deepseek-chat'; sel.value = 'deepseek-chat';
          st.textContent = `获取到 ${models.length} 个模型（已填入下拉框）；当前测试 API 固定使用 deepseek-chat${models.includes('deepseek-chat') ? '' : '（不在返回列表，已在选项中补上）'}。`;
        } else {
          st.textContent = `获取到 ${models.length} 个模型：可在「已获取模型」下拉框选择，或在「模型」框继续手动填写。`;
          if (!typed) {
            $('#cfg-model').value = current || models[0];
            sel.value = $('#cfg-model').value;
          } else if (current && !models.includes(current)) {
            const first = models[0];
            const ok = await uiConfirm('切换模型', `获取到 ${models.length} 个模型，但当前模型 ${current} 不在列表中。\n是否切换为 ${first}？`);
            if (ok) { $('#cfg-model').value = first; sel.value = first; }
            else { sel.value = current; }
          }
        }
        toast(`获取到 ${models.length} 个模型`);
      } else {
        st.textContent = '获取失败：' + ((r && r.error) || '该服务未返回模型列表，可手动填写模型名');
        toast('获取模型失败', true);
      }
    } catch (e) { st.textContent = '获取失败：' + e.message; toast(e.message, true); }
    finally { btn.disabled = false; }
  };
}
if ($('#btn-test-api')) {
  $('#btn-test-api').onclick = async () => {
    const out = $('#cfg-test-result');
    const btn = $('#btn-test-api');
    btn.disabled = true; out.textContent = 'Flash 连接测试中…（最多 20 秒）';
    try {
      const t0 = Date.now();
      const r = await api('/testapi', {
        baseUrl: $('#cfg-url').value.trim(),
        apiKey: $('#cfg-key').value.trim() || undefined,
        model: $('#cfg-model').value.trim(),
      });
      const ms = Date.now() - t0;
      if (r.ok) {
        out.textContent = `✓ 连接成功（${ms} ms，模型 ${r.model || ''}）`;
        toast('API 连接成功');
      } else {
        out.textContent = `✗ 连接失败：${r.error || '未知错误'}`;
        toast('API 连接失败：' + (r.error || '未知错误'), true);
      }
    } catch (e) {
      out.textContent = '✗ 连接失败：' + e.message;
      toast(e.message, true);
    } finally { btn.disabled = false; }
  };
}
if ($('#cfg-key')) $('#cfg-key').oninput = () => { if (CFG && CFG.testKey) { const h = $('#cfg-testkey-hint'); if (h) h.textContent = $('#cfg-key').value.trim() ? '已填写新的 API Key：保存后解除测试 Key 的模型限制，保存前也可先切换模型与测试连接。' : '当前使用测试 API Key：模型固定为 deepseek-chat，更改会被恢复；如需其他模型请换成自己的 API Key。'; } };
$('#btn-ask').onclick = ask;
$('#ask-input').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ask(); };
$('#drug-search').oninput = renderDrugs;
$('#cat-filter').onchange = renderDrugs;
document.addEventListener('click', () => document.querySelectorAll('.drug-panel').forEach((p) => p.classList.add('hidden')));
$('#btn-buy-svc').onclick = buyService;
function openChangelog() {
  const menu = $('#dev-menu'); if (menu) menu.classList.add('hidden');
  fetch('EXPANSION_CHANGELOG.md', { cache: 'no-store' }).then((r) => r.text()).then((text) => {
    const safe = text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const c = openDialog('更新日志 · Expansion', `<div class="hint" style="margin-bottom:6px">独立更新日志 · 对应 Liuzhou Nerves 本体 ${APP_BASE_VERSION}</div><pre class="report" style="max-height:520px;font-family:inherit">${safe}</pre>
      <div class="rx-foot"><span style="flex:1"></span><button id="cl-close" class="btn primary">知道了</button></div>`);
    c.querySelector('#cl-close').onclick = closeDialog;
  }).catch((e) => toast('读取更新日志失败：' + e.message, true));
}
if ($('#dev-changelog')) $('#dev-changelog').onclick = openChangelog;
/* ---------------- 开发者菜单 ---------------- */
$('#menu-dev').onclick = (e) => {
  e.stopPropagation();
  const menu = $('#dev-menu');
  if (!menu.classList.contains('hidden')) { menu.classList.add('hidden'); return; }
  const r = $('#menu-dev').getBoundingClientRect();
  const wr = document.querySelector('.window').getBoundingClientRect();
  menu.style.left = (r.left - wr.left) + 'px';
  menu.style.top = (r.bottom - wr.top) + 'px';
  menu.classList.remove('hidden');
};
document.addEventListener('click', (e) => {
  if (!e.target.closest('#menu-dev') && !e.target.closest('#dev-menu')) {
    const m = $('#dev-menu'); if (m) m.classList.add('hidden');
  }
});
$('#dev-audit').onclick = async () => {
  $('#dev-menu').classList.add('hidden');
  try {
    const r = await api('/audit/trigger');
    S = r.state; render();
    showAudit(r.audit);
  } catch (e) { toast(e.message, true); }
};

/* ---------------- 顶部菜单栏 ---------------- */
function hideMenus() { document.querySelectorAll('.dropdown').forEach((m) => m.classList.add('hidden')); }
function goTab(name) { const b = document.querySelector(`.tab[data-tab="${name}"]`); if (b) b.click(); }
const MENU_MAP = { 'menu-file': 'file-menu', 'menu-view': 'view-menu', 'menu-dev': 'dev-menu', 'menu-help': 'help-menu' };
Object.entries(MENU_MAP).forEach(([mid, did]) => {
  const span = $('#' + mid), menu = $('#' + did);
  if (!span || !menu) return;
  span.onclick = (e) => {
    e.stopPropagation();
    const open = !menu.classList.contains('hidden');
    hideMenus();
    if (open) return;
    const r = span.getBoundingClientRect();
    const mr = document.querySelector('.menubar').getBoundingClientRect();
    menu.style.left = (r.left - mr.left) + 'px';
    menu.style.top = (mr.height) + 'px';
    menu.classList.remove('hidden');
  };
});
document.addEventListener('click', (e) => { if (!e.target.closest('.menubar')) hideMenus(); });
$('#m-newday').onclick = () => { hideMenus(); newDay(); };
$('#m-saves').onclick = () => { hideMenus(); goTab('settings'); };
$('#m-refresh').onclick = () => { hideMenus(); location.reload(); };
$('#m-close-all').onclick = () => { hideMenus(); dlgStack.slice().forEach((d) => { if (!(d.dataset && d.dataset.deptChooser === '1' && deptChooserOpen)) closeDialog(d); }); toast('已关闭可关闭的弹窗'); };
$('#m-reset-layout').onclick = () => { hideMenus(); Object.keys(localStorage).filter((k) => /^lc_/.test(k)).forEach((k) => localStorage.removeItem(k)); location.reload(); };
$('#m-wizard').onclick = () => { hideMenus(); showWelcome(); };
$('#m-reset').onclick = async () => {
  hideMenus();
  if (!(await uiConfirm('重新开档', '重新开档？\n进度、药房、量表会清空，API 配置保留。'))) return;
  const r = await api('/reset', {});
  S = r.state; render();
  if (!S.department) showDepartmentChooser(); else showWelcome();
  toast('已重新开档');
};
$('#m-reset-all').onclick = async () => {
  hideMenus();
  if (!(await uiConfirm('完全重置', '完全重置？\n进度清空，并删除已保存的 API Key（需要重新填写）。'))) return;
  const r = await api('/reset', { full: true });
  CFG = { ...(CFG || {}), hasKey: false, locked: false, plainKey: false, keyEnc: null };
  S = r.state; render();
  if (!S.department) showDepartmentChooser(); else showWelcome();
  toast('已完全重置（含 API 配置）');
};
$('#m-help-howto').onclick = () => {
  hideMenus();
  openDialog('玩法说明', `<div class="sec"><div class="tx" style="line-height:1.9">
    ① 门诊接诊患者，阅读病例后可开量表/检查/提问；② 在医嘱表添加药品与处置，填写剂量频次疗程后「开方结算」；③ 医保按甲乙丙分类报销，DRG/DIP 双轨控制总金额与报销上限，超标会进稽查；④ 稽查会罚款记分，可用「处方」记录在 7 天内申诉；⑤ 复诊患者会自动回到门诊并默认预填原方案；⑥ 处方模板可手动保存，同一方案用满 3 次会自动成模板。<br>
    申请测试密钥或反馈意见：<a href="mailto:huangjr26@outlook.com">huangjr26@outlook.com</a>、<a href="mailto:tuberosum@foxmail.com">tuberosum@foxmail.com</a>（不常查看邮箱，建议两个邮箱都发；申请测试密钥请提供通信方式和个人基本信息）。</div></div>
    <div class="rx-foot"><span style="flex:1"></span><button id="howto-close" class="btn primary">知道了</button></div>`);
  document.querySelector('#howto-close').onclick = closeDialog;
};
$('#m-help-about').onclick = () => {
  hideMenus();
  const repo = 'https://github.com/tuberosum-jr/Liuzhou-Nerves';
  const releases = repo + '/releases';
  const c = openDialog('关于', `<div class="sec"><div class="tx" style="line-height:1.9"><b>柳州模拟器 · Liuzhou Nerves Expansion</b><br>
    版本：${APP_VER || ''}${APP_NAME ? ' (' + APP_NAME + ')' : ''}<br>
    对应本体：Liuzhou Nerves ${APP_BASE_VERSION || 'V1.4.16-alpha-1227'}（选择精神科时内容与本体的该版本一致）<br>
    这是独立实验分支：非精神科科室的基础用药/处置/检查由 LLM 生成，整体仍在早期阶段，欢迎反馈。<br>
    一款精神科/多科室门诊处方与经营模拟游戏；内容均为虚构，不构成任何医疗建议。<br>背景图片来源于网络，版权归原作者及权利方所有；如涉侵权请联系删除，我们深表歉意。<br>
    申请测试密钥或反馈意见：<a href="mailto:huangjr26@outlook.com">huangjr26@outlook.com</a>、<a href="mailto:tuberosum@foxmail.com">tuberosum@foxmail.com</a>（不常查看邮箱，建议两个邮箱都发；申请测试密钥请提供通信方式和个人基本信息）。<br>
    GitHub 仓库：<a href="${repo}" target="_blank" rel="noopener">${repo}</a><br>
    发布页：<a href="${releases}" target="_blank" rel="noopener">${releases}</a></div></div>
    <div class="sec"><h4>检查更新</h4><div id="about-update" class="hint">点击「检查更新」获取 GitHub 最新 Release 版本。</div></div>
    <div class="rx-foot"><span style="flex:1"></span><button id="about-check" class="btn">检查更新</button><button id="about-close" class="btn primary">知道了</button></div>`);
  c.querySelector('#about-close').onclick = closeDialog;
  c.querySelector('#about-check').onclick = async () => {
    const out = c.querySelector('#about-update');
    const btn = c.querySelector('#about-check');
    btn.disabled = true; out.textContent = '正在检查 GitHub 最新 Release…';
    try {
      const r = await api('/update');
      out.textContent = '';
      if (!r.ok) {
        out.textContent = '检查失败：' + (r.error || '网络不可用') + '；可手动打开发布页查看。';
        const a = document.createElement('a'); a.href = releases; a.target = '_blank'; a.rel = 'noopener'; a.textContent = ' 打开 Releases';
        out.appendChild(a);
      } else {
        const msg = document.createElement('div');
        msg.textContent = `当前版本 ${r.current || '—'}，最新 Release ${r.latest || '—'}：` + (r.hasUpdate ? '发现新版本！' : '已是最新版本。');
        out.appendChild(msg);
        const a = document.createElement('a'); a.href = r.html_url || releases; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '查看发布页';
        out.appendChild(a);
      }
    } catch (e) { out.textContent = '检查失败：' + e.message; }
    finally { btn.disabled = false; }
  };
};

initWindow();
boot().catch((e) => toast('加载失败：' + e.message, true));
