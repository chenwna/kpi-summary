(function () {
  const $ = s => document.querySelector(s);
  const clean = KPI.utils.clean;
  const r2 = KPI.utils.round;

  const state = {
    ratio: null,
    persons: [],
    maps: {},
    manual: {},
    active: 0,
    dept: null,
    collapsed: {},
    edits: {},
    colW: {},
    sumEval: {},
    sumEvent: {},
    sumAdd: {},
    sumDept: null,
    opts: { carryTemplate: true },
    seq: 1
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function escAttr(s) {
    return esc(s).replace(/'/g, "&#39;");
  }

  function cellInput(i, field, val) {
    /* 文本类字段用可换行编辑区：指标名称/指标性质与模板文本列 */
    if (field.charAt(0) === "t" || field === "item" || field === "pillar") {
      return '<div class="cell-input cell-area" contenteditable="true" data-i="' + i + '" data-field="' + field + '">' +
        esc(val == null ? "" : val) + "</div>";
    }
    return '<input class="cell-input" data-i="' + i + '" data-field="' + field +
      '" value="' + esc(val == null ? "" : val) + '">';
  }

  let toastTimer = null;  function toast(msg, isErr) {
    const el = $("#toast");
    el.textContent = msg;
    el.className = "toast" + (isErr ? " err" : "");
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isErr ? 4200 : 2200);
  }

  function fmt(n, d) {
    if (n == null || !isFinite(n)) return "—";
    const v = r2(n, d == null ? 2 : d);
    return (v > 0 ? "+" : "") + v.toFixed(d == null ? 2 : d);
  }

  function fmtScore(n) {
    if (n == null || !isFinite(n)) return "—";
    return r2(n, 2).toFixed(2);
  }

  function pctText(v) {
    if (v == null) return "未填";
    return Math.round(v * 100) + "%";
  }

  function currentModel() {
    return state.persons[state.active] ? state.persons[state.active].model : null;
  }

  function scoreNum(t) {
    const m = String(t == null ? "" : t).match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : null;
  }

  function editedRows(p) {
    const ed = state.edits[p.id] || {};
    const cols = p.model.cols;
    return p.model.rows.map((r, i) => {
      const e = ed[i];
      if (!e) return r;
      const out = Object.assign({}, r);
      out.cells = (r.cells || []).slice();
      if (e.no !== undefined) { out.no = e.no; out.cells[cols.no] = e.no; }
      if (e.pillar !== undefined) { out.pillar = e.pillar; out.cells[cols.pillar] = e.pillar; }
      if (e.item !== undefined) { out.item = e.item; out.cells[cols.item] = e.item; }
      if (e.score !== undefined) {
        out.scoreText = e.score;
        out.scoreNum = scoreNum(e.score);
        out.cells[cols.score] = e.score;
      }
      Object.keys(e).forEach(k => {
        if (k.charAt(0) !== "t") return;
        const c = Number(k.slice(1));
        out.cells[c] = e[k];
        if (c === cols.j) out.jNum = scoreNum(e[k]);
        if (c === cols.l) out.lNum = scoreNum(e[k]);
      });
      return out;
    });
  }

  function computePerson(p) {
    const rows = editedRows(p);
    const ed = state.edits[p.id] || {};
    const touched = Object.keys(ed).some(i => ed[i].score !== undefined);
    const base = touched ? rows.reduce((s, r) => s + (r.scoreNum != null ? r.scoreNum : 0), 0) : p.model.base;
    const model = Object.assign({}, p.model, { rows: rows, base: base });
    const mapping = rows.map(r => {
      const k = clean(r.item);
      const v = state.maps[k];
      return (v === undefined || v === null || v < 0) ? null : v;
    });
    const manualByIdx = {};
    const man = state.manual[p.id] || {};
    rows.forEach((r, i) => {
      /* 空字符串表示用户显式留空，必须原样传给计算层，不能当作“未填”回退到模板 */
      if (man[i] !== undefined) manualByIdx[i] = man[i];
    });
    return KPI.compute(model, mapping, manualByIdx, state.ratio ? state.ratio.items : null, {
      useTemplate: state.opts.carryTemplate,
      decimals: 2
    });
  }

  function ensureMaps(model) {
    if (!state.ratio) return;
    model.rows.forEach(r => {
      const k = clean(r.item);
      if (state.maps[k] === undefined) {
        state.maps[k] = KPI.autoMap(r.item, state.ratio.items, r.preferCompany);
      }
    });
  }

  function addModel(fileName, model) {
    const p = { id: "p" + (state.seq++), file: fileName, model: model };
    state.persons.push(p);
    ensureMaps(model);
    if (state.persons.length === 1) state.active = 0;
    return p;
  }

  function addKpiFile(file, buf) {
    const model = KPI.parseKpi(buf);
    const p = addModel(file.name, model);
    attachSummaryRaw([p], buf, file.name);
    return p;
  }

  /* ---------- 汇总页数据 ---------- */
  const CFG = (typeof KPI_CONFIG !== "undefined" && KPI_CONFIG) || {};
  const SUMMARY_KEY = (CFG.storage && CFG.storage.summary) || "kpi-summary-v1";
  const EVAL_KEY = (CFG.storage && CFG.storage.eval) || "kpi-summary-eval-v1";
  const RATIO_KEY = "kpi-ratio-v1";
  const DETAIL_KEY = "kpi-detail-v1";

  /* ---------- 导入数据本地暂存 ---------- */
  let detailTimer = null, importSeq = 0;
  function saveRatioState() {
    try {
      if (state.ratio) localStorage.setItem(RATIO_KEY, JSON.stringify(state.ratio));
      else localStorage.removeItem(RATIO_KEY);
    } catch (e) { /* 配额不足时忽略 */ }
  }
  function loadRatioState() {
    try {
      const s = JSON.parse(localStorage.getItem(RATIO_KEY) || "null");
      if (s && Array.isArray(s.items)) { state.ratio = s; return true; }
    } catch (e) { /* 忽略损坏数据 */ }
    return false;
  }
  function saveDetailState() {
    clearTimeout(detailTimer);
    detailTimer = setTimeout(() => {
      try {
        localStorage.setItem(DETAIL_KEY, JSON.stringify({
          manual: state.manual, edits: state.edits, collapsed: state.collapsed, maps: state.maps
        }));
      } catch (e) { /* 忽略 */ }
    }, 250);
  }
  function loadDetailState() {
    try {
      const s = JSON.parse(localStorage.getItem(DETAIL_KEY) || "null");
      if (!s) return;
      if (s.manual) state.manual = s.manual;
      if (s.edits) state.edits = s.edits;
      if (s.collapsed) state.collapsed = s.collapsed;
      if (s.maps) state.maps = s.maps;
    } catch (e) { /* 忽略损坏数据 */ }
  }

  const FILE_DB = "kpi-files-v1", FILE_STORE = "files";
  function idbOpen() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(FILE_DB, 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(FILE_STORE)) r.result.createObjectStore(FILE_STORE);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  function idbReq(fn) {
    return new Promise((res, rej) => {
      const r = fn();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idbPut(key, val) {
    const db = await idbOpen();
    try { await idbReq(() => db.transaction(FILE_STORE, "readwrite").objectStore(FILE_STORE).put(val, key)); }
    finally { db.close(); }
  }
  async function idbGetAll() {
    const db = await idbOpen();
    try { return await idbReq(() => db.transaction(FILE_STORE, "readonly").objectStore(FILE_STORE).getAll()); }
    finally { db.close(); }
  }
  async function idbClear() {
    const db = await idbOpen();
    try { await idbReq(() => db.transaction(FILE_STORE, "readwrite").objectStore(FILE_STORE).clear()); }
    finally { db.close(); }
  }
  function persistKpiFile(name, buf) {
    const key = "kpi:" + String(Date.now()).padStart(13, "0") + ":" + String(importSeq++).padStart(4, "0");
    idbPut(key, { name: name, bytes: buf.slice(0) }).catch(() => {});
  }
  async function restoreImports() {
    let recs = [];
    try { recs = await idbGetAll(); } catch (e) { return; }
    if (!recs || !recs.length) return;
    for (const rec of recs) {
      try {
        const models = KPI.parseKpiAll(rec.bytes);
        const added = models.map(m => addModel(models.length > 1 ? rec.name + " · " + m.sheetName : rec.name, m));
        attachSummaryRaw(added, rec.bytes, rec.name);
      } catch (e) { /* 单个文件损坏时跳过 */ }
    }
    loadDetailState();
    render();
  }

  function attachSummaryRaw(persons, buf, fileName) {
    let raws = [];
    try { raws = KPI.parseKpiSummaryAll(buf, fileName); } catch (e) { raws = []; }
    if (!raws.length) return;
    persons.forEach((p, i) => {
      if (!p) return;
      const raw = raws.find(x => x.sheetName === p.model.sheetName) || raws[i] || raws[0];
      if (raw) p.summaryRaw = raw;
    });
  }

  function loadSummaryStore() {
    try {
      const s = JSON.parse(localStorage.getItem(SUMMARY_KEY) || "null");
      if (s && Array.isArray(s.people)) return s;
    } catch (e) { /* 忽略损坏数据 */ }
    return { month: "", people: [] };
  }

  function summaryPersonKey(x) {
    return [x.fileName || "", x.name || "", x.dept || ""].join("|");
  }

  function summaryMonth(p) {
    const hit = String((p.model.info.period || "") + " " + (p.summaryRaw && p.summaryRaw.month) || "")
      .match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
    if (hit) return hit[1] + "年" + Number(hit[2]) + "月";
    return (p.summaryRaw && p.summaryRaw.month) || "";
  }

  function cellNum(v) {
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "" && isFinite(Number(v))) return Number(v);
    return null;
  }

  function buildSummaryPayload(p, res) {
    const raw = p.summaryRaw;
    if (!raw) return null;
    const payload = JSON.parse(JSON.stringify(raw));
    delete payload.sheetName;
    const byRow = {};
    res.rows.forEach(r => { byRow[r.row + 1] = r; });
    payload.rows.forEach(rr => {
      const r = byRow[rr.r];
      if (!r) return;
      const cells = r.cells || [];
      const pick = (i, fallback) => {
        /* 单元格被清空时保留“空”，不能回退到源表旧值，否则汇总显示旧数据 */
        const v = cells[i];
        return (v === undefined || v === null) ? fallback : v;
      };
      rr.no = pick(0, rr.no);
      rr.dir = pick(1, rr.dir);
      rr.key = String(pick(2, rr.key)).trim();
      const sc = pick(3, null);
      if (sc !== null) {
        const n = cellNum(sc);
        rr.score = n;
        rr.scoreText = n === null ? String(sc).trim() : "";
      }
      rr.target = pick(4, rr.target);
      rr.dept = pick(5, rr.dept);
      rr.source = pick(6, rr.source);
      rr.rule = pick(7, rr.rule);
      rr.evalText = pick(8, rr.evalText);
      const selfCell = pick(9, null);
      if (selfCell !== null) {
        const n = cellNum(selfCell);
        if (n !== null) rr.self = n;
        else delete rr.self;
      }
      rr.check = r2(r.deduct, 2);
      const gmCell = pick(11, null);
      if (gmCell !== null) {
        const n = cellNum(gmCell);
        if (n !== null) rr.gm = n;
        else delete rr.gm;
      }
    });
    payload.sumScore = r2(payload.rows.reduce((s, x) => s + (typeof x.score === "number" ? x.score : 0), 0), 2);
    payload.sumSelf = r2(payload.rows.reduce((s, x) => s + (typeof x.self === "number" ? x.self : 0), 0), 2);
    payload.sumCheck = r2(payload.rows.reduce((s, x) => s + (typeof x.check === "number" ? x.check : 0), 0), 2);
    /* 自评总分随单元格留空/修改实时重算，避免沿用源表合计行的旧值 */
    payload.totalSelf = r2(res.selfTotal, 2);
    if (res.base != null) payload.totalScore = r2(res.base, 2);
    payload.month = summaryMonth(p) || payload.month || "";
    payload.order = payload.order || p.model.order || 9999;
    payload.name = p.model.info.name || payload.name;
    payload.dept = p.model.info.dept || payload.dept;
    payload.post = p.model.info.post || payload.post;
    return payload;
  }

  function saveToSummary(payload) {
    if (!payload) return false;
    const store = loadSummaryStore();
    const key = summaryPersonKey(payload);
    const old = store.people.find(x => summaryPersonKey(x) === key);
    const oldEval = old && old.eval ? old.eval : {};
    payload.eval = {
      deptHead: oldEval.deptHead === undefined ? null : oldEval.deptHead,
      leader: oldEval.leader === undefined ? null : oldEval.leader,
      panel: oldEval.panel === undefined ? null : oldEval.panel,
      exec: oldEval.exec === undefined ? null : oldEval.exec,
      sign: oldEval.sign || ""
    };
    const idx = store.people.findIndex(x => summaryPersonKey(x) === key);
    if (idx >= 0) store.people[idx] = payload; else store.people.push(payload);
    store.month = payload.month || store.month || "";
    try {
      localStorage.setItem(SUMMARY_KEY, JSON.stringify(store));
      return true;
    } catch (e) {
      return false;
    }
  }

  function usedRatioIdx() {
    const set = new Set();
    state.persons.forEach(p => editedRows(p).forEach(r => {
      const v = state.maps[clean(r.item)];
      if (v != null && v >= 0) set.add(v);
    }));
    return set;
  }

  function renderRatio() {
    const card = $("#ratioCard");
    const chip = $("#chipRatio");
    const popTable = $("#ratioPopupTable");
    const popCount = $("#ratioPopCount");
    const tip = $("#tipRatioFile");
    if (!state.ratio) {
      card.hidden = true;
      chip.hidden = true;
      if (popCount) popCount.textContent = "未导入";
      if (popTable) popTable.innerHTML =
        '<tbody><tr><td class="ratio-pop-empty">尚未导入完成率表<br>可通过「导入 → 导入完成率表…」添加</td></tr></tbody>';
      if (tip) { tip.className = "menu-tip empty"; tip.textContent = "尚未导入完成率表"; }
      return;
    }
    chip.hidden = false;
    chip.innerHTML = '<div class="name">' + esc(state.ratio.file) + "</div>" +
      '<div style="color:var(--muted)">' + state.ratio.items.length + " 项指标</div>";
    if (tip) {
      tip.className = "menu-tip";
      tip.innerHTML = "<b>" + esc(state.ratio.file) + "</b>" +
        '<span class="cnt">' + state.ratio.items.length + " 项指标</span>";
    }
    card.hidden = false;
    const used = usedRatioIdx();
    const rows = state.ratio.items.map((it, i) => {
      const empty = it.ratio == null;
      return '<tr class="' + (used.has(i) ? "match-row" : "") + '">' +
        '<td class="no">' + esc(it.no) + "</td>" +
        '<td class="name">' + esc(it.name) + "</td>" +
        '<td class="kind">' + esc(it.kind) + "</td>" +
        '<td><span class="pct-box"><input class="pct-input' + (empty ? " empty" : "") + '" type="number" step="1" min="0" max="200" data-idx="' + i +
        '" value="' + (empty ? "" : Math.round(it.ratio * 100)) + '"><span class="pct-sign">%</span></span></td>' +
        "</tr>";
    }).join("");
    const html =
      "<thead><tr><th>序号</th><th>指标或事项</th><th>性质</th><th style='width:86px'>完成率</th></tr></thead><tbody>" +
      rows + "</tbody>";
    $("#ratioTable").innerHTML = html;
    if (popTable) popTable.innerHTML = html;
    if (popCount) popCount.textContent = state.ratio.items.length + " 项 · 可直接改百分比";
  }

  function deptName(p) {
    return (p.model.info.dept || "").trim() || "未识别部门";
  }

  function depts() {
    const list = [];
    state.persons.forEach(p => {
      const d = deptName(p);
      if (list.indexOf(d) < 0) list.push(d);
    });
    return list;
  }

  function inDept(p) {
    return !state.dept || deptName(p) === state.dept;
  }

  function keepActive() {
    if (!state.persons.length) return;
    if (inDept(state.persons[state.active])) return;
    const idx = state.persons.findIndex(p => inDept(p));
    state.active = idx >= 0 ? idx : 0;
  }

  function renderFilter() {
    const bar = $("#personFilter");
    const ds = $("#deptSelect"), ps = $("#personSelect");
    if (state.persons.length < 2) { bar.hidden = true; ds.innerHTML = ""; ps.innerHTML = ""; return; }
    bar.hidden = false;
    const list = depts();
    if (state.dept && list.indexOf(state.dept) < 0) state.dept = null;
    ds.innerHTML = ['<option value="">全部部门（' + state.persons.length + "）</option>"]
      .concat(list.map(d => '<option value="' + esc(d) + '"' + (state.dept === d ? " selected" : "") + ">" +
        esc(d) + "（" + state.persons.filter(p => deptName(p) === d).length + "）</option>"))
      .join("");
    ps.innerHTML = state.persons.map((p, i) => {
      if (!inDept(p)) return "";
      const res = computePerson(p);
      const name = p.model.info.name || p.file.replace(/\.xlsx?$/i, "");
      return '<option value="' + i + '"' + (i === state.active ? " selected" : "") + ">" +
        esc(name + "　" + fmtScore(res.total)) + "</option>";
    }).join("");
  }

  function renderTotals(res) {
    const gm = res.gmTotal != null ? res.gmTotal : res.selfTotal;
    const sub = v => '<div class="total-sub ' + (v < 0 ? "neg" : (v > 0 ? "pos" : "")) + '">加减 ' + fmt(v) + "</div>";
    $("#totals").innerHTML = [
      ["分值基数", fmtScore(res.base), "", ""],
      ["自评得分", fmtScore(res.selfTotal), res.selfTotal < 60 ? "neg" : "pos", sub(res.selfTotal - res.base)],
      ["考核得分", fmtScore(res.total), res.total < 60 ? "neg" : "pos", sub(res.total - res.base)],
      ["总经理考核得分", fmtScore(gm), gm < 60 ? "neg" : "pos", sub(gm - res.base)],
      ["得分率", res.base ? (res.total / res.base * 100).toFixed(1) + "%" : "—", "",
        '<div class="bar"><i style="width:' + Math.max(0, Math.min(100, res.base ? res.total / res.base * 100 : 0)) + '%"></i></div>']
    ].map(([k, v, cls, extra]) =>
      '<div class="total-item"><div class="k">' + k + '</div><div class="v ' + cls + '">' + v + "</div>" + (extra || "") +
      "</div>").join("");
  }

  /* 编辑过程中只刷新加减数字，避免整表重绘导致输入框失焦 */
  function refreshNumbers() {
    const p = state.persons[state.active];
    if (!p) return;
    const res = computePerson(p);
    renderTotals(res);
    $("#pScore").textContent = fmtScore(res.total);
    $("#pScore").className = "score-num" + (res.total < 60 ? " neg" : "");
    const table = $("#kpiTable");
    res.rows.forEach((r, i) => {
      const td = table.querySelector('[data-final="' + i + '"]');
      if (!td) return;
      td.textContent = fmtScore(r.score);
      td.style.color = r.deduct < 0 ? "var(--bad)" : (r.deduct > 0 ? "var(--good)" : "inherit");
    });
    scheduleSummaryRefresh();
  }

  let sumRefreshTimer = null;
  function scheduleSummaryRefresh() {
    clearTimeout(sumRefreshTimer);
    sumRefreshTimer = setTimeout(() => { renderSummary(); }, 120);
  }

  function renderPerson() {
    const p = state.persons[state.active];
    if (!p) return;
    const model = p.model;
    const res = computePerson(p);
    const info = model.info;
    $("#pName").textContent = (info.name || "未识别姓名") + " · " + (info.dept || "部门未识别");
    $("#pMeta").textContent = [info.post, (info.period || "").replace(/\s+/g, ""), p.file].filter(Boolean).join("　|　");
    $("#pScore").textContent = fmtScore(res.total);
    $("#pScore").className = "score-num" + (res.total < 60 ? " neg" : "");

    const maxCol = model.maxCol != null ? model.maxCol : 11;
    let lastCol = 0;
    for (let c = 0; c <= maxCol; c++) {
      let has = !!(model.headers && model.headers[c] && String(model.headers[c]).trim());
      if (!has) has = res.rows.some(r => r.cells && r.cells[c] && String(r.cells[c]).trim());
      if (has) lastCol = c;
    }
    const defs = [];
    for (let c = 0; c <= lastCol; c++) {
      const label = (model.headers && model.headers[c]) || ("列" + (c + 1));
      if (label.indexOf("说明") >= 0 || label.indexOf("细则") >= 0) continue;
      defs.push({ kind: "tpl", c: c, label: label });
      if (c === model.cols.score) defs.push({ kind: "ratio", label: "完成率项" });
    }
    defs.push({ kind: "final", label: "折算得分" });
    defs.push({ kind: "note", label: "说明" });

    function defWidth(d) {
      if (d.kind === "ratio") return 158;
      if (d.kind === "final") return 74;
      if (d.kind === "note") return 132;
      if (d.c === model.cols.item) return 210;
      if (d.c === model.cols.no) return 46;
      if (d.c === model.cols.pillar) return 108;
      if (d.c === model.cols.score) return 62;
      if (d.c === model.cols.k) return 88;
      const t = d.label || "";
      if (t.indexOf("说明") >= 0 || t.indexOf("细则") >= 0) return 260;
      if (t.indexOf("自我评价") >= 0) return 120;
      if (t.indexOf("目标值") >= 0) return 100;
      if (t.indexOf("考核") >= 0) return 88;
      return 78;
    }

    const fieldOf = {};
    fieldOf[model.cols.no] = "no";
    fieldOf[model.cols.pillar] = "pillar";
    fieldOf[model.cols.item] = "item";
    fieldOf[model.cols.score] = "score";

    const rows = res.rows.map((r, i) => {
      const key = clean(r.item);
      const mi = state.maps[key];
      const hasMap = mi != null && mi >= 0;
      const manBag = state.manual[p.id] || {};
      const manualBlank = manBag[i] === "";
      const opts = state.ratio ? state.ratio.items.map((it, j) =>
        '<option value="' + j + '"' + (hasMap && mi === j ? " selected" : "") + ">" +
        esc(it.name.length > 11 ? it.name.slice(0, 11) + "…" : it.name) +
        (state.ratio.items[j].ratio != null ? " " + pctText(state.ratio.items[j].ratio) : " 未填") +
        "</option>").join("") : "";

      let ratioCell;
      if (!state.ratio) {
        ratioCell = '<span style="color:#a4b0bd" title="导入指标完成率表后自动折算">—</span>';
      } else {
        ratioCell = '<select class="sel' + (hasMap ? " auto" : "") + '" data-i="' + i + '"' +
          (hasMap ? ' title="' + esc(state.ratio.items[mi].name) + " " + pctText(state.ratio.items[mi].ratio) + '"' : "") +
          '><option value="-1"' + (!hasMap ? " selected" : "") + ">（不关联·手填）</option>" + opts + "</select>";
      }

      let note;
      if (r.origin === "自动") note = '<span class="badge auto">按完成率自动</span>';
      else if (r.origin === "手填") note = '<span class="badge manual">手填</span>' + (hasMap ? ' <button class="link-reset" data-i="' + i + '">恢复自动</button>' : "");
      else if (manualBlank) note = '<span class="badge tpl">留空</span> <button class="link-reset" data-i="' + i + '">恢复自动</button>';
      else if (r.origin === "模板(自评)") note = '<span class="badge tpl">模板自评</span>';
      else if (r.origin === "模板") note = '<span class="badge tpl">模板已有</span>';
      else note = '<span style="color:#a4b0bd">—</span>';

      const tds = defs.map(d => {
        if (d.kind === "ratio") return '<td class="c-ratio" tabindex="-1">' + ratioCell + "</td>";
        if (d.kind === "final") {
          return '<td class="c-final" data-final="' + i + '" tabindex="-1" style="color:' + (r.deduct < 0 ? "var(--bad)" : (r.deduct > 0 ? "var(--good)" : "inherit")) + '">' + fmtScore(r.score) + "</td>";
        }
        if (d.kind === "note") return '<td class="c-note" tabindex="-1">' + note + "</td>";
        const c = d.c;
        if (c === model.cols.k) {
          return '<td class="c-deduct" tabindex="-1"><input class="num-input ' + (r.origin === "自动" ? "auto" : (r.origin === "手填" ? "manual" : "")) +
            '" type="number" step="0.01" data-i="' + i + '" value="' + (manualBlank ? "" : r2(r.deduct, 2)) + '"></td>';
        }
        const cls = c === model.cols.no ? "c-no" : c === model.cols.pillar ? "c-pillar" :
          c === model.cols.item ? "c-item" : c === model.cols.score ? "c-score" : "c-t";
        const val = r.cells && r.cells[c] !== undefined ? r.cells[c] : "";
        return '<td class="' + cls + '" tabindex="-1">' + cellInput(i, fieldOf[c] || ("t" + c), val) + "</td>";
      }).join("");
      return '<tr data-i="' + i + '" class="' + (i % 2 ? "tick" : "") + '">' + tds + "</tr>";
    }).join("");

    const colgroup = "<colgroup>" + defs.map((d, i) => {
      const w = state.colW[i] || defWidth(d);
      return "<col" + (w ? ' style="width:' + w + 'px"' : "") + ">";
    }).join("") + "</colgroup>";
    const th = (label, i) => "<th>" + esc(label) + '<span class="col-grip" data-col="' + i + '" title="拖动调整列宽"></span></th>';
    $("#kpiTable").innerHTML = colgroup +
      "<thead><tr>" + defs.map((d, i) => th(d.label, i)).join("") + "</tr></thead>" +
      "<tbody>" + rows + "</tbody>";

    renderTotals(res);
  }

  /* ---------- 汇总表（直接在测算页汇总） ---------- */
  function sumKeyOf(p) {
    const info = p.model.info;
    return [p.file || "", info.name || "", info.dept || ""].join("|");
  }

  function sumEvalOf(p) {
    const k = sumKeyOf(p);
    if (!state.sumEval[k]) state.sumEval[k] = {};
    return state.sumEval[k];
  }

  function summaryEventText(raw) {
    if (!raw || !raw.rows || !raw.rows.length) return "";
    const rows = raw.rows;
    const checks = rows.filter(r => typeof r.check === "number" && r.check !== 0);
    const selfs = rows.filter(r => typeof r.self === "number" && r.self !== 0);
    const pending = rows.filter(r => typeof r.score !== "number" && r.scoreText &&
      /倒扣|扣分制|N\/A/i.test(r.scoreText));
    const checkText = checks.map(r =>
      String(r.key).replace(/\s+/g, "") + " " + fmt(r.check) + " 分").join("、");
    const selfText = selfs.map(r =>
      String(r.key).replace(/\s+/g, "") +
      (r.evalText ? "—" + String(r.evalText).replace(/\s+/g, " ") : "") +
      "，自评 " + fmt(r.self) + " 分").join("；");
    const lines = [];
    if (checks.length) {
      lines.push("1. 考核得分：" + checkText + "。");
    }
    if (selfs.length) {
      lines.push((lines.length + 1) + ". 自评事件：" + selfText +
        "；自评得分 " + fmtScore(raw.totalSelf != null ? raw.totalSelf : 100 + raw.sumSelf) + " 分。");
    }
    if (pending.length) {
      const names = [];
      pending.forEach(r => {
        const n = String(r.key).replace(/\s+/g, "");
        if (n && names.indexOf(n) < 0) names.push(n);
      });
      lines.push((lines.length + 1) + ". 扣分制项：" + names.join("、") + "未填列扣分，本月计 0 分。");
    }
    if (!lines.length) lines.push("本月无关键事件加减分记录（源表未填列）。");
    return lines.join("\n");
  }

  /* 关键事件首行固定为「1. 经济指标：综合考评」，可编辑；后续自动依据顺延编号 */
  const SUM_EVENT_HEAD = "1. 经济指标：综合考评";
  function withEventHead(text) {
    const s = String(text || "").replace(/\r/g, "").replace(/^\n+/, "").replace(/\n+$/, "");
    if (!s) return SUM_EVENT_HEAD;
    const first = s.split("\n")[0];
    if (first.indexOf("经济指标") >= 0) return s;
    const lines = s.split("\n").map(line =>
      line.replace(/^(\s*)(\d+)([.、])/, (all, sp, n, dot) => sp + (Number(n) + 1) + dot));
    return SUM_EVENT_HEAD + "\n" + lines.join("\n");
  }

  function sumInputCell(key, field, val, rowspan) {
    return '<td class="c" tabindex="-1"' + (rowspan > 1 ? ' rowspan="' + rowspan + '"' : "") +
      '><input class="cell-input" type="number" step="0.01" data-skey="' +
      escAttr(key) + '" data-sf="' + field + '" value="' +
      (typeof val === "number" && isFinite(val) ? String(r2(val, 2)) : "") + '"></td>';
  }

  /* 每行加减分：手动改过按保存值；否则按行分类取对应合计，考核得分与自评得分分开，不混合。
     同时返回 parts（各明细项），用于导出时写入 Excel SUM 公式。 */
  function sumAddLinesOf(p, lines, payload, res) {
    const key = sumKeyOf(p);
    const saved = state.sumAdd[key];
    if (saved) return { vals: lines.map((_, i) => saved[i]), parts: lines.map(() => null) };
    const vals = lines.map(() => undefined);
    const parts = lines.map(() => null);
    const norm = s => String(s == null ? "" : s).replace(/\s+/g, "");
    const sum = arr => r2(arr.reduce((s, x) => s + x, 0), 2);
    if (payload) {
      lines.forEach((line, i) => {
        const t = norm(line);
        if (!t) return;
        if (t.indexOf("考核得分") >= 0) {
          const ps = (payload.rows || [])
            .filter(r => typeof r.check === "number" && r.check !== 0)
            .map(r => r2(r.check, 2));
          parts[i] = ps;
          vals[i] = sum(ps);
        } else if (t.indexOf("自评") >= 0) {
          const ps = (payload.rows || [])
            .filter(r => typeof r.self === "number" && r.self !== 0)
            .map(r => r2(r.self, 2));
          parts[i] = ps;
          vals[i] = sum(ps);
        } else if (t.indexOf("扣分制") >= 0) {
          vals[i] = 0;
          parts[i] = [];
        }
      });
      if (vals.every(v => v === undefined)) {
        /* 没有明确的“考核/自评”行时，把考核得分按指标名分配到对应事件行 */
        const rows = payload.rows || [];
        rows.forEach(r => {
          const k = norm(r.key);
          const v = typeof r.check === "number" ? r.check : 0;
          if (!k || !v) return;
          const idx = lines.findIndex(line => norm(line).indexOf(k) >= 0);
          if (idx >= 0) {
            vals[idx] = r2((vals[idx] || 0) + v, 2);
            (parts[idx] = parts[idx] || []).push(r2(v, 2));
          }
        });
      }
    }
    if (vals.every(v => v === undefined) && res && res.totalDeduct) {
      vals[0] = r2(res.totalDeduct, 2);
      parts[0] = [vals[0]];
    }
    return { vals: vals, parts: parts };
  }

  function sumAddCell(key, line, val) {
    return '<td class="c" tabindex="-1"><input class="cell-input" type="number" step="0.01" data-skey="' +
      escAttr(key) + '" data-sf="addLine" data-sline="' + line + '" value="' +
      (typeof val === "number" && isFinite(val) ? String(r2(val, 2)) : "") + '"></td>';
  }

  const SUM_ROW_SEP = "\u2029"; // 行分隔符：行内手动换行保留为 \n

  /* 汇总表的“关键事件”按行拆分；兼容旧数据（旧版用 \n 分隔行） */
  function sumEventRowsOf(p) {
    const key = sumKeyOf(p);
    if (state.sumEvent[key] !== undefined) {
      const saved = String(state.sumEvent[key]).replace(/\r/g, "");
      const rows = saved.indexOf(SUM_ROW_SEP) >= 0 ? saved.split(SUM_ROW_SEP) : saved.split("\n");
      return rows.length ? rows : [""];
    }
    let payload = null;
    try { payload = buildSummaryPayload(p, computePerson(p)); } catch (e) { payload = null; }
    const rows = String(withEventHead(summaryEventText(payload))).replace(/\r/g, "").split("\n");
    while (rows.length < 3) rows.push("");
    return rows;
  }

  function renderSummary() {
    const table = $("#sumTable");
    if (!table) return;
    const deptOf = p => (p.model.info.dept || "").trim() || "未识别部门";
    const depts = [];
    state.persons.forEach(p => {
      const d = deptOf(p);
      if (depts.indexOf(d) < 0) depts.push(d);
    });
    if (state.sumDept && depts.indexOf(state.sumDept) < 0) state.sumDept = null;
    const sel = $("#sumDeptSelect");
    if (sel) {
      const opts = ['<option value="">全部部门（' + state.persons.length + "）</option>"];
      depts.forEach(d => {
        const n = state.persons.filter(p => deptOf(p) === d).length;
        opts.push('<option value="' + esc(d) + '"' + (state.sumDept === d ? " selected" : "") +
          ">" + esc(d) + "（" + n + "）</option>");
      });
      sel.innerHTML = opts.join("");
    }
    const list = state.sumDept ? state.persons.filter(p => deptOf(p) === state.sumDept) : state.persons;
    const cnt = $("#sumCount");
    if (cnt) cnt.textContent = state.persons.length ? "当前 " + list.length + " 人" : "";
    if (!state.persons.length) {
      table.innerHTML = '<tbody><tr><td class="sum-empty">暂无数据，请先在「KPI 指标明细」导入 KPI 表。</td></tr></tbody>';
      return;
    }
    const heads = ["序号", "姓名", "部门", "岗位", "关键事件加减分依据", "加减分", "自评得分",
      "部门负责人<br>评定分数", "分管领导<br>评定分数", "绩效小组<br>评定分数",
      "公司领导<br>评定分数", "本人<br>确认签字"];
    // 参考 Excel 模板比例：序号/姓名/部门/岗位收窄，依据列最宽，评定列留足两行表头
    const widths = [4, 5.5, 6.5, 6.5, 31.2, 5.5, 5.8, 7, 7, 6.5, 6.5, 8];
    const period = String((state.persons[0].model.info.period || "")).replace(/\s+/g, "");
    const title = period + "管理人员绩效考核结果统计表" +
      (state.sumDept ? "（" + state.sumDept + "）" : "");
    let h = '<colgroup>' + widths.map(w => '<col style="width:' + w + '%">').join("") +
      '</colgroup><thead><tr class="sum-title-row"><th colspan="12">' + esc(title) + "</th></tr>" +
      '<tr class="sum-head-row">' + heads.map(x => "<th>" + x + "</th>").join("") + "</tr></thead><tbody>";

    list.forEach((p, i) => {
      const info = p.model.info;
      const res = computePerson(p);
      let payload = null;
      try { payload = buildSummaryPayload(p, res); } catch (e) { payload = null; }
      const key = sumKeyOf(p);
      const ev = sumEvalOf(p);
      const self = ev.self !== undefined ? ev.self
        : (payload && payload.totalSelf != null ? payload.totalSelf
          : (payload ? r2(100 + payload.sumSelf, 2) : res.selfTotal));
      const lines = sumEventRowsOf(p);
      const addCalc = sumAddLinesOf(p, lines, payload, res);
      const addLines = addCalc.vals;
      const n = lines.length;
      h += '<tr data-pid="' + p.id + '">';
      h += '<td class="c" rowspan="' + n + '" tabindex="-1">' + (i + 1) + "</td>";
      h += '<td class="c nm" rowspan="' + n + '" tabindex="-1">' + esc(info.name || "未识别姓名") + "</td>";
      h += '<td class="c" rowspan="' + n + '" tabindex="-1">' + esc(info.dept || "—") + "</td>";
      h += '<td class="c" rowspan="' + n + '" tabindex="-1">' + esc(info.post || "—") + "</td>";
      // 依据列按行拆分：首行不跨行，后续行自然落入同一列，避免溢出成第 13 列
      h += '<td class="evt" tabindex="-1"><div class="sum-event" contenteditable="true" data-skey="' +
        escAttr(key) + '" data-sf="event" data-sline="0" spellcheck="false">' + esc(lines[0]) + "</div></td>";
      h += sumAddCell(key, 0, addLines[0]);
      h += sumInputCell(key, "self", self, n);
      ["deptHead", "leader", "panel", "exec"].forEach(f => { h += sumInputCell(key, f, ev[f], n); });
      h += '<td class="c" rowspan="' + n + '" tabindex="-1"><input class="cell-input" type="text" data-skey="' + escAttr(key) +
        '" data-sf="sign" value="' + escAttr(ev.sign || "") + '" placeholder="签字"></td>';
      h += "</tr>";
      for (let k = 1; k < n; k++) {
        h += '<tr class="sum-line-row"><td class="evt" tabindex="-1"><div class="sum-event" contenteditable="true" data-skey="' +
          escAttr(key) + '" data-sf="event" data-sline="' + k + '" spellcheck="false">' +
          esc(lines[k]) + "</div></td>" + sumAddCell(key, k, addLines[k]) + "</tr>";
      }
    });
    h += '<tr class="sum-foot-row"><td colspan="6">绩效小组审核：</td><td colspan="6">总经理审批：</td></tr>';
    table.innerHTML = h + "</tbody>";
  }

  function renderList() {
    const el = $("#kpiList");
    const popEl = $("#kpiListPop");
    const popCount = $("#kpiPopCount");
    if (!state.persons.length) {
      el.innerHTML = "";
      if (popCount) popCount.textContent = "未导入";
      if (popEl) popEl.innerHTML = '<div class="ratio-pop-empty">尚未导入部门KPI表<br>点右上角上传按钮导入</div>';
      return;
    }
    const groups = new Map();
    state.persons.forEach((p, i) => {
      const dept = (p.model.info.dept || "").trim() || "未识别部门";
      if (!groups.has(dept)) groups.set(dept, []);
      groups.get(dept).push(i);
    });
    const html = Array.from(groups).map(([dept, idxs]) => {
      const collapsed = !!state.collapsed[dept];
      return '<div class="file-group' + (collapsed ? " collapsed" : "") + '">' +
        '<div class="file-group-head" data-fold="' + esc(dept) + '" title="点击折叠/展开">' +
        '<span class="fold">▾</span><span class="dept">' + esc(dept) + "</span>" +
        '<span class="count">' + idxs.length + " 人</span></div>" +
        '<div class="file-group-body">' + idxs.map(i => {
          const p = state.persons[i];
          const info = p.model.info;
          return '<div class="file-item">' +
            '<div class="who"><b>' + esc(info.name || "未识别") + '</b><span title="' + esc(p.file) + '">' + esc(p.file) + "</span></div>" +
            '<button class="x" data-rm="' + i + '" title="移除">×</button></div>';
        }).join("") + "</div></div>";
    }).join("");
    el.innerHTML = html;
    if (popEl) popEl.innerHTML = html;
    if (popCount) popCount.textContent = state.persons.length + " 人 · " + groups.size + " 个部门";
  }

  function render() {
    const has = state.persons.length > 0;
    $("#work").hidden = !has;
    $("#btnExportOne").disabled = !has;
    $("#btnExportPersons").disabled = !has;
    $("#btnExportAll").disabled = !has;
    $("#btnExportSumCur").disabled = !has;
    syncChrome();
    renderRatio();
    renderList();
    if (!has) {
      $("#personFilter").hidden = true;
      $("#deptSelect").innerHTML = "";
      $("#personSelect").innerHTML = "";
      renderSummary();
      return;
    }
    if (state.dept && depts().indexOf(state.dept) < 0) state.dept = null;
    keepActive();
    renderFilter();
    renderPerson();
    renderSummary();
  }

  function readBuf(file) {
    // 安全基线：限制单个导入文件大小，避免恶意/异常压缩包造成内存与解析阻塞
    const limitMB = (CFG.limits && CFG.limits.maxFileMB) || 20;
    if (file && typeof file.size === "number" && file.size > limitMB * 1024 * 1024) {
      return Promise.reject(new Error(
        "文件「" + (file.name || "未命名") + "」超过 " + limitMB + "MB，已拒绝解析"));
    }
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(fr.error);
      fr.readAsArrayBuffer(file);
    });
  }

  async function handleRatioFile(file) {
    try {
      const buf = await readBuf(file);
      const parsed = KPI.parseRatio(buf);
      parsed.file = file.name;
      state.ratio = parsed;
      saveRatioState();
      toast("完成率表已读入：" + parsed.items.length + " 项指标");
      ensureMapsAll();
      render();
    } catch (e) {
      toast(e.message || "完成率表解析失败", true);
    }
  }

  function ensureMapsAll() {
    state.persons.forEach(p => p.model.rows.forEach(r => {
      const k = clean(r.item);
      state.maps[k] = KPI.autoMap(r.item, state.ratio.items, r.preferCompany);
    }));
  }

  async function handleKpiFiles(files) {
    let list = Array.from(files || []);
    const maxFiles = (CFG.limits && CFG.limits.maxFiles) || 60;
    if (list.length > maxFiles) {
      toast("一次最多导入 " + maxFiles + " 个文件，已忽略其余 " + (list.length - maxFiles) + " 个", true);
      list = list.slice(0, maxFiles);
    }
    for (const f of list) {
      try {
        const buf = await readBuf(f);
        const models = KPI.parseKpiAll(buf);
        persistKpiFile(f.name, buf);
        const added = models.map(m => addModel(models.length > 1 ? f.name + " · " + m.sheetName : f.name, m));
        attachSummaryRaw(added, buf, f.name);
        toast("已读入 " + f.name + (models.length > 1 ? "（" + models.length + " 人）" : ""));
      } catch (e) {
        toast(f.name + "：" + (e.message || "解析失败"), true);
      }
    }
    render();
  }

  /* ---------- 事件 ---------- */
  function bindDrop(dzId, inputId, handler, multiple) {
    const dz = $(dzId), input = $(inputId);
    dz.addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      if (input.files && input.files.length) handler(multiple ? Array.from(input.files) : input.files[0]);
      input.value = "";
    });
    ["dragenter", "dragover"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add("over"); }));
    ["dragleave", "drop"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove("over"); }));
    dz.addEventListener("drop", e => {
      const files = Array.from(e.dataTransfer.files || []).filter(f => /\.(xlsx|xls|csv)$/i.test(f.name));
      if (!files.length) return toast("请上传 .xlsx / .xls / .csv 文件", true);
      handler(multiple ? files : files[0]);
    });
  }

  bindDrop("#dzRatio", "#fileRatio", handleRatioFile, false);
  bindDrop("#dzKpi", "#fileKpi", handleKpiFiles, true);

  /* 完成率编辑：输入即时写入状态，change 后重绘（侧栏与弹层共用） */
  document.addEventListener("input", e => {
    const inp = e.target.closest && e.target.closest(".pct-input");
    if (!inp || !state.ratio) return;
    const idx = Number(inp.dataset.idx);
    const v = inp.value === "" ? null : Number(inp.value) / 100;
    state.ratio.items[idx].ratio = (v != null && isFinite(v)) ? v : null;
    saveRatioState();
  });
  document.addEventListener("change", e => {
    const inp = e.target.closest && e.target.closest(".pct-input");
    if (!inp || !state.ratio) return;
    const idx = Number(inp.dataset.idx);
    const v = inp.value === "" ? null : Number(inp.value) / 100;
    state.ratio.items[idx].ratio = (v != null && isFinite(v)) ? v : null;
    saveRatioState();
    render();
  });

  /* 菜单栏弹层（完成率核对 / 部门KPI表）：点击开合，鼠标离开 200ms 后自动收起 */
  (function initMenuPops() {
    const init = (wrapSel, popSel, btnSel, width) => {
      const wrap = $(wrapSel), pop = $(popSel), btn = $(btnSel);
      if (!wrap || !pop || !btn) return;
      let timer = null;
      const open = () => {
        clearTimeout(timer);
        pop.hidden = false;
        btn.setAttribute("aria-expanded", "true");
        const r = btn.getBoundingClientRect();
        const w = Math.min(width, window.innerWidth - 16);
        pop.style.width = w + "px";
        let left = 0;
        if (r.left + w + 8 > window.innerWidth) left = window.innerWidth - 8 - w - r.left;
        pop.style.left = left + "px";
      };
      const close = () => {
        if (pop.hidden) return;
        const act = document.activeElement;
        if (act && pop.contains(act) && act.blur) act.blur();
        pop.hidden = true;
        btn.setAttribute("aria-expanded", "false");
      };
      const schedule = () => { clearTimeout(timer); timer = setTimeout(close, 200); };
      btn.addEventListener("click", e => {
        e.stopPropagation();
        if (pop.hidden) open(); else close();
      });
      wrap.addEventListener("mouseenter", () => clearTimeout(timer));
      wrap.addEventListener("mouseleave", schedule);
      document.addEventListener("click", e => {
        if (!pop.hidden && !wrap.contains(e.target)) close();
      });
      document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    };
    init("#ratioPopWrap", "#ratioPop", "#btnRatioPop", 440);
    init("#kpiPopWrap", "#kpiPop", "#btnKpiPop", 420);
    const importBtn = $("#btnKpiPopImport");
    if (importBtn) importBtn.addEventListener("click", e => {
      e.stopPropagation();
      $("#fileKpi").click();
    });
  })();

  let colDrag = null;
  document.addEventListener("pointerdown", e => {
    const grip = e.target.closest(".col-grip");
    if (!grip) return;
    colDrag = { col: Number(grip.dataset.col), x: e.clientX, w: grip.parentElement.getBoundingClientRect().width };
    document.body.classList.add("col-resizing");
    if (grip.setPointerCapture) { try { grip.setPointerCapture(e.pointerId); } catch (err) {} }
    e.preventDefault();
  });
  document.addEventListener("pointermove", e => {
    if (!colDrag) return;
    const w = Math.max(40, Math.round(colDrag.w + e.clientX - colDrag.x));
    state.colW[colDrag.col] = w;
    const col = document.querySelectorAll("#kpiTable colgroup col")[colDrag.col];
    if (col) col.style.width = w + "px";
  });
  const endColDrag = () => {
    if (!colDrag) return;
    colDrag = null;
    document.body.classList.remove("col-resizing");
  };
  document.addEventListener("pointerup", endColDrag);
  document.addEventListener("pointercancel", endColDrag);

  document.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && e.target.classList &&
        e.target.classList.contains("cell-input") && !e.target.classList.contains("cell-area")) {
      e.preventDefault();
      e.target.blur();
    }
  });

  function storeCellEdit(el, val) {
    const p = state.persons[state.active];
    if (!p) return null;
    const i = Number(el.dataset.i), f = el.dataset.field;
    const orig = p.model.rows[i];
    if (!orig) return null;
    const ed = state.edits[p.id] || (state.edits[p.id] = {});
    const e2 = ed[i] || (ed[i] = {});
    const origVal = f.charAt(0) === "t"
      ? ((orig.cells && orig.cells[Number(f.slice(1))]) || "")
      : orig[f];
    if (val === String(origVal == null ? "" : origVal)) delete e2[f];
    else e2[f] = val;
    if (f === "item") {
      const oldK = clean(orig.item), newK = clean(val);
      if (oldK !== newK) {
        if (state.maps[newK] === undefined && state.maps[oldK] !== undefined) state.maps[newK] = state.maps[oldK];
        if (state.ratio && state.maps[newK] === undefined) {
          state.maps[newK] = KPI.autoMap(val, state.ratio.items, orig.preferCompany);
        }
      }
    }
    saveDetailState();
    return f;
  }

  function applyCellEdit(el, val) {
    const f = storeCellEdit(el, val);
    if (f == null) return;
    render();
    if (f === "item") renderRatio();
  }

  function areaText(el) {
    return String(el.innerText || "")
      .replace(/\r/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/\n+$/g, "");
  }

  document.addEventListener("focusin", e => {
    if (e.target.classList && e.target.classList.contains("cell-area")) e.target.__text = areaText(e.target);
  });
  document.addEventListener("focusout", e => {
    const el = e.target;
    if (!el.classList || !el.classList.contains("cell-area")) return;
    const t = areaText(el);
    if (el.__text === t) return;
    applyCellEdit(el, t);
  });

  document.addEventListener("change", e => {
    if (e.target.id === "deptSelect") {
      state.dept = e.target.value || null;
      keepActive();
      render();
      return;
    }
    if (e.target.id === "personSelect") {
      state.active = Number(e.target.value);
      renderPerson();
      renderFilter();
      renderSummary();
      syncChrome();
      return;
    }
    const cell = e.target.closest(".cell-input");
    if (cell) {
      applyCellEdit(cell, cell.value);
      return;
    }
    const sel = e.target.closest(".sel");
    if (sel) {
      const p = state.persons[state.active];
      if (!p) return;
      const row = editedRows(p)[Number(sel.dataset.i)];
      if (!row) return;
      state.maps[clean(row.item)] = sel.value === "-1" ? null : Number(sel.value);
      saveDetailState();
      render();
      return;
    }
    const num = e.target.closest(".num-input");
    if (num) {
      const pid = state.persons[state.active] ? state.persons[state.active].id : null;
      if (!pid) return;
      const i = Number(num.dataset.i);
      if (!state.manual[pid]) state.manual[pid] = {};
      if (num.value === "" || !isFinite(Number(num.value))) state.manual[pid][i] = "";
      else state.manual[pid][i] = Number(num.value);
      saveDetailState();
      renderPerson();
      renderFilter();
      renderSummary();
    }
  });

  /* 编辑时实时同步加减分：不重绘整表，避免输入焦点丢失 */
  document.addEventListener("input", e => {
    const t = e.target;
    if (!t || !t.closest || !t.closest("#kpiTable")) return;
    if (t.classList.contains("num-input")) {
      const p = state.persons[state.active];
      if (!p) return;
      const i = Number(t.dataset.i);
      if (!state.manual[p.id]) state.manual[p.id] = {};
      if (t.value === "" || !isFinite(Number(t.value))) state.manual[p.id][i] = "";
      else state.manual[p.id][i] = Number(t.value);
      saveDetailState();
      refreshNumbers();
      return;
    }
    if (t.classList.contains("cell-area")) {
      storeCellEdit(t, areaText(t));
      refreshNumbers();
    }
  });

  document.addEventListener("click", e => {
    const fold = e.target.closest("[data-fold]");
    if (fold) {
      const d = fold.dataset.fold;
      state.collapsed[d] = !state.collapsed[d];
      saveDetailState();
      renderList();
      return;
    }
    const reset = e.target.closest(".link-reset");
    if (reset) {
      const pid = state.persons[state.active].id;
      if (state.manual[pid]) delete state.manual[pid][reset.dataset.i];
      saveDetailState();
      renderPerson(); renderFilter(); renderSummary();
      return;
    }
    const rm = e.target.closest("[data-rm]");
    if (rm) {
      const i = Number(rm.dataset.rm);
      state.persons.splice(i, 1);
      if (state.active >= state.persons.length) state.active = Math.max(0, state.persons.length - 1);
      render();
    }
  });

  $("#optManualHold").addEventListener("change", e => { state.opts.carryTemplate = e.target.checked; render(); });

  /* ---------- 单元格右键菜单 ---------- */
  const cellMenu = $("#cellMenu");
  let menuCtx = null;

  function closeMenu() {
    cellMenu.hidden = true;
    menuCtx = null;
  }

  function blankRow(p) {
    const n = (p && p.model.maxCol != null ? p.model.maxCol : 11) + 1;
    const cells = [];
    for (let i = 0; i < n; i++) cells.push("");
    return {
      row: null, no: "", pillar: "", item: "", dept: "", preferCompany: false,
      scoreNum: null, scoreText: "", kNum: null, jNum: null, lNum: null, cells: cells
    };
  }

  function shiftRowMaps(pid, from, delta) {
    ["edits", "manual"].forEach(bag => {
      const m = state[bag][pid];
      if (!m) return;
      const out = {};
      Object.keys(m).forEach(k => {
        const i = Number(k);
        if (i < from) out[i] = m[k];
        else if (i === from) { if (delta > 0) out[i + delta] = m[k]; }
        else out[i + delta] = m[k];
      });
      state[bag][pid] = out;
    });
  }

  function showMenu(e, html) {
    cellMenu.innerHTML = html;
    cellMenu.hidden = false;
    const w = cellMenu.offsetWidth, h = cellMenu.offsetHeight;
    cellMenu.style.left = Math.max(8, Math.min(e.clientX, window.innerWidth - w - 8)) + "px";
    cellMenu.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - h - 8)) + "px";
  }

  document.addEventListener("contextmenu", e => {
    /* KPI 明细表 */
    const kpiTd = e.target.closest("#kpiTable tbody td");
    if (kpiTd) {
      e.preventDefault();
      const tr = kpiTd.closest("tr");
      const i = Number(tr.dataset.i);
      let field = "";
      const inp = kpiTd.querySelector("input[data-field]");
      if (inp) field = inp.dataset.field;
      else if (kpiTd.classList.contains("c-ratio")) field = "ratio";
      else if (kpiTd.classList.contains("c-deduct")) field = "deduct";
      menuCtx = { kind: "kpi", i: i, field: field };
      showMenu(e,
        '<button data-act="insertAbove">在上方插入行</button>' +
        '<button data-act="insertBelow">在下方插入行</button>' +
        '<button data-act="deleteRow">删除整行</button>' +
        '<div class="sep"></div>' +
        '<button data-act="clear"' + (field ? "" : " disabled") + ">清除内容</button>");
      return;
    }

    /* 汇总表：按“关键事件行”插入/删除，合并单元格保持正确跨行 */
    const sumTd = e.target.closest("#sumTable tbody td");
    if (!sumTd || sumTd.closest(".sum-foot-row")) return;
    e.preventDefault();
    let head = sumTd.closest("tr");
    while (head && !head.dataset.pid) head = head.previousElementSibling;
    if (!head || !head.dataset.pid) return;
    const p = state.persons.find(x => String(x.id) === String(head.dataset.pid));
    if (!p) return;
    const key = sumKeyOf(p);
    const evEl = sumTd.querySelector(".sum-event");
    const lineEl = sumTd.querySelector("[data-sline]");
    const line = lineEl ? Number(lineEl.dataset.sline) : 0;
    let field = "";
    if (evEl) field = "event";
    else {
      const inp = sumTd.querySelector("input[data-sf]");
      if (inp) field = inp.dataset.sf;
    }
    const n = sumEventRowsOf(p).length;
    menuCtx = { kind: "sum", pid: p.id, key: key, line: line, field: field };
    showMenu(e,
      '<button data-act="insertAbove">在上方插入行</button>' +
      '<button data-act="insertBelow">在下方插入行</button>' +
      '<button data-act="deleteRow"' + (n > 1 ? "" : " disabled") + '>删除整行</button>' +
      '<div class="sep"></div>' +
      '<button data-act="clear"' + (field ? "" : " disabled") + ">清除内容</button>");
  });

  /* 汇总表右键操作：以“关键事件行”为单位，人员块合并单元格自动跟随 */
  function handleSumMenu(ctx, act) {
    const p = state.persons.find(x => String(x.id) === String(ctx.pid));
    if (!p) return;
    const key = ctx.key;
    const lines = sumEventRowsOf(p);
    if (act === "insertAbove" || act === "insertBelow") {
      const at = act === "insertAbove" ? ctx.line : ctx.line + 1;
      lines.splice(at, 0, "");
      state.sumEvent[key] = lines.join(SUM_ROW_SEP);
      if (Array.isArray(state.sumAdd[key])) state.sumAdd[key].splice(at, 0, undefined);
    } else if (act === "deleteRow") {
      if (lines.length <= 1) return;
      lines.splice(ctx.line, 1);
      state.sumEvent[key] = lines.join(SUM_ROW_SEP);
      if (Array.isArray(state.sumAdd[key])) state.sumAdd[key].splice(ctx.line, 1);
    } else if (act === "clear") {
      if (ctx.field === "event") {
        lines[ctx.line] = "";
        state.sumEvent[key] = lines.join(SUM_ROW_SEP);
      } else if (ctx.field === "addLine") {
        const res = computePerson(p);
        let payload = null;
        try { payload = buildSummaryPayload(p, res); } catch (err) { payload = null; }
        const vals = sumAddLinesOf(p, lines, payload, res).vals;
        vals[ctx.line] = "";
        state.sumAdd[key] = vals;
      } else if (ctx.field) {
        if (!state.sumEval[key]) state.sumEval[key] = {};
        state.sumEval[key][ctx.field] = "";
      }
    }
    renderSummary();
    saveSumStore();
  }

  cellMenu.addEventListener("mousedown", e => e.preventDefault());
  cellMenu.addEventListener("click", e => {
    const btn = e.target.closest("button[data-act]");
    if (!btn || !menuCtx) return;
    const act = btn.dataset.act;
    const ctx = menuCtx;
    closeMenu();
    if (ctx.kind === "sum") { handleSumMenu(ctx, act); return; }

    const p = state.persons[state.active];
    const i = ctx.i, field = ctx.field;
    if (!p) return;
    if (act === "insertAbove" || act === "insertBelow") {
      const at = act === "insertAbove" ? i : i + 1;
      shiftRowMaps(p.id, at, 1);
      p.model.rows.splice(at, 0, blankRow(p));
      render();
    } else if (act === "deleteRow") {
      shiftRowMaps(p.id, i, -1);
      p.model.rows.splice(i, 1);
      render();
    } else if (act === "clear") {
      if (state.edits[p.id] && state.edits[p.id][i]) delete state.edits[p.id][i][field];
      /* 考核得分清除后保留空白（计入 0 分），与输入框清空语义一致 */
      if (field === "deduct") {
        if (!state.manual[p.id]) state.manual[p.id] = {};
        state.manual[p.id][i] = "";
      }
      if (field === "ratio") {
        const row = editedRows(p)[i];
        if (row) state.maps[clean(row.item)] = null;
      }
      render();
      renderRatio();
    }
  });

  document.addEventListener("click", e => {
    if (!e.target.closest("#cellMenu")) closeMenu();
  });
  document.addEventListener("scroll", closeMenu, true);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") closeMenu();
  });

  /* ---------- 导出 ---------- */
  function safeName(s) {
    return String(s || "").replace(/[\\/:*?"<>|]/g, "").trim();
  }

  function download(wb, filename) {
    try {
      KPI.writeWorkbook(wb, filename);
      toast("已生成：" + filename);
    } catch (e) {
      toast("导出失败：" + (e.message || e), true);
    }
  }

  function downloadBytes(bytes, filename, mime) {
    try {
      const blob = new Blob([bytes], { type: mime || "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 800);
      toast("已生成：" + filename);
    } catch (e) {
      toast("导出失败：" + (e.message || e), true);
    }
  }

  let dirty = false;
  function markDirty() {
    if (dirty) return;
    dirty = true;
    $("#btnSavePerson").classList.add("dirty");
  }
  $("#kpiTable").addEventListener("input", markDirty);
  $("#kpiTable").addEventListener("change", markDirty);

  $("#btnSavePerson").addEventListener("click", () => {
    if (!currentModel()) { toast("请先导入部门KPI表", true); return; }
    const ae = document.activeElement;
    if (ae && ae.blur && ae !== document.body) ae.blur();
    render();
    dirty = false;
    $("#btnSavePerson").classList.remove("dirty");
    const p = state.persons[state.active];
    let payload = null;
    try {
      payload = p ? buildSummaryPayload(p, computePerson(p)) : null;
    } catch (e) {
      payload = null;
    }
    if (saveToSummary(payload)) {
      const link = $("#btnSummary");
      if (link) link.classList.add("has-data");
      toast("已保存，已加入汇总表");
    } else if (payload) {
      toast("已保存，但写入汇总表失败（浏览器存储不可用）", true);
    } else {
      toast("已保存，已重新计算（未生成汇总数据）", true);
    }
  });

  /* 汇总表导出的人员行：当前汇总表与全部部门汇总表共用，保证字段一致 */
  function summaryPersonRow(p, no) {
    const info = p.model.info || {};
    const dept = (info.dept || "").trim() || "未识别部门";
    const res = computePerson(p);
    let payload = null;
    try { payload = buildSummaryPayload(p, res); } catch (e) { payload = null; }
    const ev = sumEvalOf(p);
    const self = ev.self !== undefined ? ev.self
      : (payload && payload.totalSelf != null ? payload.totalSelf
        : (payload ? r2(100 + payload.sumSelf, 2) : res.selfTotal));
    const lines = sumEventRowsOf(p);
    const addCalc = sumAddLinesOf(p, lines, payload, res);
    const addLines = addCalc.vals;
    return {
      no: no,
      name: info.name || "未识别姓名",
      dept: dept,
      post: info.post || "",
      event: lines.join("\n"),
      eventLines: lines,
      addSub: addLines[0] !== undefined ? addLines[0] : res.totalDeduct,
      addSubLines: addLines,
      addSubParts: addCalc.parts,
      self: self,
      deptHead: ev.deptHead,
      leader: ev.leader,
      panel: ev.panel,
      exec: ev.exec,
      sign: ev.sign || ""
    };
  }

  $("#btnExportOne").addEventListener("click", () => {
    const p = state.persons[state.active];
    if (!p) return;
    try {
      const res = computePerson(p);
      const wb = KPI.buildPersonWorkbook(p.model, res);
      const period = (p.model.info.period || "").replace(/\s+/g, "");
      download(wb, safeName("考核表-" + (p.model.info.name || "未命名") + "-" + period) + ".xlsx");
    } catch (e) {
      toast("导出失败：" + (e.message || e), true);
    }
  });

  $("#btnExportPersons").addEventListener("click", () => {
    if (!state.persons.length) return;
    try {
      const now = new Date();
      const stamp = now.getFullYear() + ("0" + (now.getMonth() + 1)).slice(-2) + ("0" + now.getDate()).slice(-2);
      const rootName = "KPI考核表-全部-" + stamp;
      const files = {};
      const used = {};
      const dirs = {};
      dirs[rootName + "/"] = new Uint8Array(0);
      dirs[rootName + "/整体/"] = new Uint8Array(0);
      state.persons.forEach(p => {
        const info = p.model.info || {};
        const dept = safeName((info.dept || "").trim()) || "未识别部门";
        const base = (safeName(info.name) || "未命名") + "-KPI考核表";
        const folder = rootName + "/整体/" + dept + "/";
        dirs[folder] = new Uint8Array(0);
        used[folder] = used[folder] || {};
        const n = (used[folder][base] || 0) + 1;
        used[folder][base] = n;
        const fileName = folder + base + (n > 1 ? "(" + n + ")" : "") + ".xlsx";
        const wb = KPI.buildPersonWorkbook(p.model, computePerson(p));
        files[fileName] = KPI.workbookBytes(wb);
      });
      downloadBytes(fflate.zipSync(Object.assign({}, dirs, files), { level: 6 }), rootName + ".zip", "application/zip");
    } catch (e) {
      toast("导出失败：" + (e.message || e), true);
    }
  });

  $("#btnExportAll").addEventListener("click", () => {
    if (!state.persons.length) return;
    try {
      const groups = new Map();
      state.persons.forEach(p => {
        const dept = (p.model.info.dept || "").trim() || "未识别部门";
        if (!groups.has(dept)) groups.set(dept, []);
        const list = groups.get(dept);
        list.push(summaryPersonRow(p, list.length + 1));
      });

      const now = new Date();
      const stamp = now.getFullYear() + ("0" + (now.getMonth() + 1)).slice(-2) + ("0" + now.getDate()).slice(-2);
      const rootName = "汇总表-全部-" + stamp;
      const period = String((state.persons[0].model.info.period || "")).replace(/\s+/g, "") ||
        (now.getFullYear() + "年" + (now.getMonth() + 1) + "月");
      const files = {};
      files[rootName + "/"] = new Uint8Array(0);
      files[rootName + "/整体/"] = new Uint8Array(0);
      const used = {};
      groups.forEach((people, dept) => {
        const dir = safeName(dept) || "未识别部门";
        const folder = rootName + "/整体/" + dir + "/";
        files[folder] = new Uint8Array(0);
        const base = dir + "汇总表";
        used[base] = (used[base] || 0) + 1;
        const n = used[base];
        const fileName = folder + base + (n > 1 ? "(" + n + ")" : "") + ".xlsx";
        const wb = KPI.buildSummaryWorkbook([{
          name: dept.slice(0, 28),
          title: period + "管理人员绩效考核结果统计表（" + dept + "）",
          people: people
        }]);
        files[fileName] = KPI.workbookBytes(wb);
      });
      downloadBytes(fflate.zipSync(files, { level: 6 }), rootName + ".zip", "application/zip");
    } catch (e) {
      toast("导出失败：" + (e.message || e), true);
    }
  });

  /* 导出当前汇总表：按当前部门筛选范围导出页面展示的数据 */
  $("#btnExportSumCur").addEventListener("click", () => {
    if (!state.persons.length) return;
    try {
      const deptOf = p => (p.model.info.dept || "").trim() || "未识别部门";
      const list = state.sumDept ? state.persons.filter(p => deptOf(p) === state.sumDept) : state.persons.slice();
      if (!list.length) return;
      const now = new Date();
      const stamp = now.getFullYear() + ("0" + (now.getMonth() + 1)).slice(-2) + ("0" + now.getDate()).slice(-2);
      const period = String((state.persons[0].model.info.period || "")).replace(/\s+/g, "") ||
        (now.getFullYear() + "年" + (now.getMonth() + 1) + "月");
      const label = state.sumDept || "全部";
      const people = list.map((p, i) => summaryPersonRow(p, i + 1));
      const title = period + "管理人员绩效考核结果统计表" + (state.sumDept ? "（" + state.sumDept + "）" : "");
      const wb = KPI.buildSummaryWorkbook([{ name: label.slice(0, 28), title: title, people: people }]);
      download(wb, safeName("汇总表-" + label + "-" + stamp) + ".xlsx");
    } catch (e) {
      toast("导出失败：" + (e.message || e), true);
    }
  });

  $("#btnResetAll").addEventListener("click", () => $("#btnReset").click());

  $("#btnReset").addEventListener("click", () => {
    state.ratio = null; state.persons = []; state.maps = {}; state.manual = {}; state.active = 0; state.dept = null; state.collapsed = {}; state.edits = {};
    state.sumEval = {}; state.sumEvent = {}; state.sumAdd = {}; state.sumDept = null;
    clearTimeout(detailTimer);
    clearTimeout(sumSaveTimer);
    try {
      localStorage.removeItem(SUMMARY_KEY);
      localStorage.removeItem(EVAL_KEY);
      localStorage.removeItem(RATIO_KEY);
      localStorage.removeItem(DETAIL_KEY);
    } catch (e) { /* 忽略 */ }
    idbClear().catch(() => {});
    $("#chipRatio").hidden = true;
    render();
    toast("已清空");
  });

  /* ---------- 视图切换与汇总编辑 ---------- */
  function showView(view) {
    const kpi = $("#viewKpi"), sum = $("#viewSummary");
    if (!kpi || !sum) return;
    const isSum = view === "summary";
    kpi.hidden = isSum;
    sum.hidden = !isSum;
    document.querySelectorAll("#viewSwitch .vsw").forEach(b => {
      b.classList.toggle("active", b.dataset.view === view);
    });
    document.querySelectorAll('#appMenubar [data-action="view"]').forEach(el => {
      el.classList.toggle("checked", el.dataset.view === view);
    });
    /* 导出菜单按当前视图切换：明细页导出考核表，汇总页导出汇总表 */
    document.querySelectorAll('#appMenubar [data-scope]').forEach(el => {
      el.hidden = el.dataset.scope !== view;
    });
    if (isSum) renderSummary();
  }

  const viewSwitch = $("#viewSwitch");
  if (viewSwitch) {
    viewSwitch.addEventListener("click", e => {
      const btn = e.target.closest("[data-view]");
      if (btn) showView(btn.dataset.view);
    });
  }

  const sumDeptSelect = $("#sumDeptSelect");
  if (sumDeptSelect) {
    sumDeptSelect.addEventListener("change", e => {
      state.sumDept = e.target.value || null;
      renderSummary();
    });
  }

  let sumSaveTimer = null;
  function saveSumStore() {
    clearTimeout(sumSaveTimer);
    sumSaveTimer = setTimeout(() => {
      try {
        localStorage.setItem(EVAL_KEY,
          JSON.stringify({ eval: state.sumEval, event: state.sumEvent, add: state.sumAdd }));
      } catch (e) { /* 忽略 */ }
    }, 250);
  }

  document.addEventListener("input", e => {
    const el = e.target.closest ? e.target.closest("#sumTable [data-sf]") : null;
    if (!el) return;
    const key = el.dataset.skey;
    if (!key) return;
    const sf = el.dataset.sf;
    if (sf === "addLine") {
      const arr = [];
      document.querySelectorAll('#sumTable input[data-sf="addLine"]').forEach(inp => {
        if (inp.dataset.skey !== key) return;
        const i = Number(inp.dataset.sline || 0);
        const v = inp.value === "" ? undefined : Number(inp.value);
        arr[i] = (v !== undefined && isFinite(v)) ? r2(v, 2) : undefined;
      });
      state.sumAdd[key] = arr;
      saveSumStore();
      return;
    }
    if (!state.sumEval[key]) state.sumEval[key] = {};
    if (sf === "event") {
      const parts = [];
      document.querySelectorAll("#sumTable .sum-event").forEach(c => {
        if (c.dataset.skey !== key) return;
        parts.push(String(c.innerText || "").replace(/\r/g, "").replace(/\u00a0/g, " "));
      });
      state.sumEvent[key] = parts.join(SUM_ROW_SEP).replace(new RegExp(SUM_ROW_SEP + "+$"), "");
    } else if (sf === "sign") {
      state.sumEval[key].sign = el.value;
    } else {
      const n = el.value === "" ? undefined : Number(el.value);
      state.sumEval[key][sf] = (n !== undefined && isFinite(n)) ? r2(n, 2) : undefined;
    }
    saveSumStore();
  });

  /* 汇总表事件格：Enter 默认插入手动换行（不再失焦），长文本自动换行 */

  try {
    const saved = JSON.parse(localStorage.getItem(EVAL_KEY) || "null");
    if (saved) {
      state.sumEval = saved.eval || {};
      state.sumEvent = saved.event || {};
      state.sumAdd = saved.add || {};
    }
  } catch (e) { /* 忽略 */ }

  const sideToggle = $("#sideToggle");
  if (sideToggle) {
    sideToggle.addEventListener("click", () => {
      const off = $(".layout").classList.toggle("side-off");
      sideToggle.querySelector(".st-ic").textContent = off ? "›" : "‹";
      sideToggle.querySelector(".st-tx").textContent = off ? "展开" : "收起";
    });
  }

  /* ---------- 桌面外壳：状态栏 / 菜单 / 帮助 ---------- */
  function syncChrome() {
    const has = state.persons.length > 0;
    const ratioN = state.ratio && state.ratio.items ? state.ratio.items.length : 0;
    const p = state.persons[state.active];
    const info = p && p.model ? p.model.info : null;
    const left = $("#statusLeft"), mid = $("#statusMid"), save = $("#appSaveState");
    if (left) left.textContent = "完成率 " + ratioN + " 项 · KPI " + state.persons.length + " 人";
    if (mid) mid.textContent = has && info
      ? "当前：" + (info.dept || "部门未识别") + " / " + (info.name || "未识别姓名")
      : "未打开文件";
    if (save) save.textContent = has ? "数据已保存在本机" : "就绪";
    document.querySelectorAll('#appMenubar [data-action="exportOne"]').forEach(el => { el.disabled = !has; });
    document.querySelectorAll('#appMenubar [data-action="exportPersons"]').forEach(el => { el.disabled = !has; });
    document.querySelectorAll('#appMenubar [data-action="exportAll"]').forEach(el => { el.disabled = !has; });
    document.querySelectorAll('#appMenubar [data-action="exportSumCur"]').forEach(el => { el.disabled = !has; });
  }

  const appMenubar = $("#appMenubar");
  function closeMenus() {
    if (!appMenubar) return;
    appMenubar.querySelectorAll(".menu.open").forEach(m => m.classList.remove("open"));
    appMenubar.querySelectorAll(".menu-title").forEach(b => b.setAttribute("aria-expanded", "false"));
  }
  if (appMenubar) {
    appMenubar.addEventListener("click", e => {
      const title = e.target.closest(".menu-title");
      if (title) {
        const menu = title.closest(".menu");
        const wasOpen = menu.classList.contains("open");
        closeMenus();
        if (!wasOpen) {
          menu.classList.add("open");
          title.setAttribute("aria-expanded", "true");
        }
        return;
      }
      const item = e.target.closest(".menu-item");
      if (!item || item.disabled) return;
      const act = item.dataset.action;
      closeMenus();
      if (act === "importRatio") $("#fileRatio").click();
      else if (act === "importKpi") $("#fileKpi").click();
      else if (act === "view") showView(item.dataset.view);
      else if (act === "exportOne") $("#btnExportOne").click();
      else if (act === "exportPersons") $("#btnExportPersons").click();
      else if (act === "exportSumCur") $("#btnExportSumCur").click();
      else if (act === "exportAll") $("#btnExportAll").click();
      else if (act === "toggleHold") {
        const cb = $("#optManualHold");
        if (cb) {
          cb.checked = !cb.checked;
          item.classList.toggle("checked", cb.checked);
        }
      }
      else if (act === "help") openModal();
    });
    appMenubar.addEventListener("mouseover", e => {
      if (!appMenubar.querySelector(".menu.open")) return;
      const menu = e.target.closest(".menu");
      if (!menu || menu.classList.contains("open")) return;
      closeMenus();
      menu.classList.add("open");
      const title = menu.querySelector(".menu-title");
      if (title) title.setAttribute("aria-expanded", "true");
    });
  }
  document.addEventListener("click", e => {
    if (!e.target.closest("#appMenubar")) closeMenus();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { closeMenus(); closeModal(); }
  });

  const appModal = $("#appModal");
  function openModal() {
    if (!appModal) return;
    const title = $("#modalTitle"), body = $("#modalBody");
    title.textContent = "使用说明";
    body.innerHTML =
      "<h3>使用步骤</h3><ol>" +
      "<li>导入完成率表；</li>" +
      "<li>导入一个或多个部门 KPI 表；</li>" +
      "<li>在“完成率核对”中修正百分比；</li>" +
      "<li>在 KPI 明细中检查扣分，在汇总表中编辑评定分数与关键事件；</li>" +
      "<li>导出当前考核表或汇总表。</li></ol>" +
      "<h3>编辑技巧</h3><ul>" +
      "<li>单元格内按 <code>Enter</code> 手动换行，长文本自动换行；</li>" +
      "<li>汇总表右键可插入 / 删除关键事件行、清除内容；</li>" +
      "<li>评定分数、签字、事件文本会自动保存到本机。</li></ul>";
    appModal.hidden = false;
    const x = $("#modalClose");
    if (x) x.focus();
  }
  function closeModal() {
    if (appModal) appModal.hidden = true;
  }
  if (appModal) {
    const modalClose = $("#modalClose");
    if (modalClose) modalClose.addEventListener("click", closeModal);
    const mask = appModal.querySelector(".modal-mask");
    if (mask) mask.addEventListener("click", closeModal);
  }

  loadRatioState();
  render();
  restoreImports().catch(() => {});
})();
