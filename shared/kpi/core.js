(function (root, factory) {
  const XLSXLib = (typeof XLSX !== "undefined") ? XLSX
    : (typeof require !== "undefined" ? require("xlsx-js-style") : null);
  const READLib = root.XLSX_READ || XLSXLib;
  const FFLib = (typeof fflate !== "undefined") ? fflate
    : (typeof require !== "undefined" ? (function () { try { return require("fflate"); } catch (e) { return null; } })() : null);
  const api = factory(XLSXLib, FFLib, READLib);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.KPI = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (XLSX, fflate, READ) {
  READ = READ || XLSX;
  /* XLSX：写入（xlsx-js-style，保留样式）；READ：读取（SheetJS 0.20.3，已修复解析类 CVE） */
  const COLS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
  const BORDER = {
    top: { style: "thin", color: { rgb: "FFB7C4D6" } },
    bottom: { style: "thin", color: { rgb: "FFB7C4D6" } },
    left: { style: "thin", color: { rgb: "FFB7C4D6" } },
    right: { style: "thin", color: { rgb: "FFB7C4D6" } }
  };
  const FONT = "微软雅黑";

  function text(v) {
    if (v === null || v === undefined) return "";
    return String(v).replace(/\u00a0/g, " ").trim();
  }

  function num(v) {
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "string") {
      const s = v.replace(/＋/g, "+").replace(/[－—]/g, "-").replace(/,/g, "").trim();
      if (/^[+-]?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
    }
    return null;
  }

  function pct(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number" && isFinite(v)) {
      if (v >= 0 && v <= 1) return v;
      if (v > 1 && v <= 100) return v / 100;
      return null;
    }
    const s = String(v).replace(/％/g, "%").replace(/,/g, "").trim();
    if (!s) return null;
    const m = s.match(/-?\d+(\.\d+)?/);
    if (!m) return null;
    const n = parseFloat(m[0]);
    if (s.indexOf("%") >= 0) return n / 100;
    if (n >= 0 && n <= 1) return n;
    if (n > 1 && n <= 100) return n / 100;
    return null;
  }

  function round(x, d) {
    const p = Math.pow(10, d == null ? 2 : d);
    return Math.round((x + Number.EPSILON) * p) / p;
  }

  function cellVal(ws, r, c) {
    const cell = ws[COLS[c] + (r + 1)];
    if (!cell) return null;
    return cell.v === undefined ? null : cell.v;
  }

  function findSheet(wb, keywords) {
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      if (!ws || !ws["!ref"]) continue;
      const range = XLSX.utils.decode_range(ws["!ref"]);
      if (range.e.r > 400) continue;
      const sample = [];
      for (let r = range.s.r; r <= Math.min(range.e.r, 25); r++) {
        for (let c = range.s.c; c <= Math.min(range.e.c, 20); c++) {
          const t = text(cellVal(ws, r, c));
          if (t) sample.push(t);
        }
      }
      const joined = sample.join("|");
      if (keywords.some(k => joined.indexOf(k) >= 0)) return { name, ws, range };
    }
    return null;
  }

  /* ---------- 模板样式提取（xlsx-js-style 只能读填充色，字体/边框/对齐在这里补全） ---------- */

  function xmlDecode(s) {
    return String(s)
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  }

  function attr(tag, name) {
    const m = tag.match(new RegExp("\\b" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)')"));
    if (!m) return null;
    return xmlDecode(m[2] !== undefined ? m[2] : m[3]);
  }

  function argb(hex) {
    if (!hex) return null;
    let h = String(hex).replace("#", "").trim();
    if (h.length === 6) h = "FF" + h;
    return h.toUpperCase();
  }

  function parseColor(tag, theme) {
    if (!tag) return null;
    const rgb = attr(tag, "rgb");
    if (rgb) return argb(rgb);
    const th = attr(tag, "theme");
    if (th != null) {
      const idx = +th;
      if (idx === 0) return "FFFFFFFF";
      if (idx === 1) return "FF000000";
      const c = theme && theme[idx];
      return c ? argb(c) : null;
    }
    return null;
  }

  function parseTheme(xml) {
    const order = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
    const raw = order.map(name => {
      const m = xml.match(new RegExp("<a:" + name + "\\b[^>]*>([\\s\\S]*?)<\\/a:" + name + ">"));
      if (!m) return null;
      const srgb = m[1].match(/<a:srgbClr[^>]*val="([0-9A-Fa-f]{6})"/);
      const sys = m[1].match(/<a:sysClr[^>]*lastClr="([0-9A-Fa-f]{6})"/);
      return (srgb && srgb[1]) || (sys && sys[1]) || null;
    });
    return [raw[1], raw[0], raw[3], raw[2], raw[4], raw[5], raw[6], raw[7], raw[8], raw[9], raw[10], raw[11]];
  }

  function parseStylesXml(xml, theme) {
    const fonts = [], fills = [], borders = [], cellXfs = [];
    let m;
    const numFmts = {};
    const nfBlock = xml.match(/<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/);
    if (nfBlock) {
      const re = /<numFmt\b[^>]*\/>/g;
      while ((m = re.exec(nfBlock[1]))) {
        const id = attr(m[0], "numFmtId"), code = attr(m[0], "formatCode");
        if (id != null && code) numFmts[+id] = code.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
      }
    }
    const fontsBlock = xml.match(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/);
    if (fontsBlock) {
      const re = /<font\b[^>]*\/>|<font\b[^>]*>([\s\S]*?)<\/font>/g;
      while ((m = re.exec(fontsBlock[1]))) {
        const body = m[1] || "";
        const f = {};
        const sz = body.match(/<sz\b[^>]*\/>/);
        if (sz && attr(sz[0], "val")) f.sz = +attr(sz[0], "val");
        if (/<b\b(?![^>]*val="0")/.test(body)) f.bold = true;
        if (/<i\b(?![^>]*val="0")/.test(body)) f.italic = true;
        if (/<u\b(?![^>]*val="none")/.test(body)) f.underline = true;
        if (/<strike\b(?![^>]*val="0")/.test(body)) f.strike = true;
        const nm = body.match(/<name\b[^>]*\/>/);
        if (nm && attr(nm[0], "val")) f.name = attr(nm[0], "val");
        const cl = body.match(/<color\b[^>]*\/>/);
        const c = cl ? parseColor(cl[0], theme) : null;
        if (c) f.color = { rgb: c };
        fonts.push(f);
      }
    }
    const fillsBlock = xml.match(/<fills\b[^>]*>([\s\S]*?)<\/fills>/);
    if (fillsBlock) {
      const re = /<fill\b[^>]*\/>|<fill\b[^>]*>([\s\S]*?)<\/fill>/g;
      while ((m = re.exec(fillsBlock[1]))) {
        const body = m[1] || "";
        const pf = body.match(/<patternFill\b[^>]*\/>|<patternFill\b[^>]*>([\s\S]*?)<\/patternFill>/);
        if (!pf) { fills.push({ patternType: "none" }); continue; }
        const fill = { patternType: attr(pf[0], "patternType") || "none" };
        const inner = pf[1] || "";
        const fg = inner.match(/<fgColor\b[^>]*\/>/);
        const bg = inner.match(/<bgColor\b[^>]*\/>/);
        const fgv = fg ? parseColor(fg[0], theme) : null;
        const bgv = bg ? parseColor(bg[0], theme) : null;
        if (fgv) fill.fgColor = { rgb: fgv };
        if (bgv) fill.bgColor = { rgb: bgv };
        fills.push(fill);
      }
    }
    const bordersBlock = xml.match(/<borders\b[^>]*>([\s\S]*?)<\/borders>/);
    if (bordersBlock) {
      const re = /<border\b[^>]*\/>|<border\b[^>]*>([\s\S]*?)<\/border>/g;
      while ((m = re.exec(bordersBlock[1]))) {
        const body = m[1] || "";
        const b = {};
        ["left", "right", "top", "bottom", "diagonal"].forEach(side => {
          const tag = body.match(new RegExp("<" + side + "\\b[^>]*\\/>|<" + side + "\\b[^>]*>[\\s\\S]*?<\\/" + side + ">"));
          if (!tag) return;
          const style = attr(tag[0], "style");
          if (!style) return;
          const ct = tag[0].match(/<color\b[^>]*\/>/);
          const c = ct ? parseColor(ct[0], theme) : null;
          b[side] = c ? { style: style, color: { rgb: c } } : { style: style };
        });
        borders.push(b);
      }
    }
    const xfBlock = xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
    if (xfBlock) {
      const re = /<xf\b[^>]*\/>|<xf\b[^>]*>([\s\S]*?)<\/xf>/g;
      while ((m = re.exec(xfBlock[1]))) {
        const tag = m[0];
        const xf = {};
        ["numFmtId", "fontId", "fillId", "borderId"].forEach(k => {
          const v = attr(tag, k);
          if (v != null) xf[k] = +v;
        });
        const al = tag.match(/<alignment\b[^>]*\/>/);
        if (al) {
          const a = {};
          const h = attr(al[0], "horizontal"), v = attr(al[0], "vertical");
          if (h) a.horizontal = h;
          if (v) a.vertical = v;
          if (attr(al[0], "wrapText") === "1") a.wrapText = true;
          if (attr(al[0], "textRotation")) a.textRotation = +attr(al[0], "textRotation");
          if (attr(al[0], "indent")) a.indent = +attr(al[0], "indent");
          xf.alignment = a;
        }
        cellXfs.push(xf);
      }
    }
    return { fonts: fonts, fills: fills, borders: borders, cellXfs: cellXfs, numFmts: numFmts };
  }

  const BUILTIN_FMT = {
    0: "", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00",
    9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
    14: "yyyy/m/d", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy",
    18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss",
    22: "yyyy/m/d h:mm", 37: "#,##0 ;(#,##0)", 38: "#,##0 ;[Red](#,##0)",
    39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;[Red](#,##0.00)",
    45: "mm:ss", 46: "[h]:mm:ss", 47: "mmss.0", 48: "##0.0E+0", 49: "@"
  };

  function numFmtCode(id, custom) {
    if (id == null) return "";
    if (custom && custom[id]) return custom[id];
    const b = BUILTIN_FMT[id];
    return b || "";
  }

  function parseSheetStyles(xml, st) {
    const map = {};
    if (!st) return map;
    const re = /<c\b([^>]*?)\/?>/g;
    let m;
    while ((m = re.exec(xml))) {
      const ref = attr(m[1], "r");
      const s = attr(m[1], "s");
      if (!ref || s == null) continue;
      const xf = st.cellXfs[+s];
      if (!xf) continue;
      const style = {};
      const font = st.fonts[xf.fontId];
      if (font && Object.keys(font).length) style.font = font;
      const fill = st.fills[xf.fillId];
      if (fill && fill.patternType && fill.patternType !== "none") style.fill = fill;
      const border = st.borders[xf.borderId];
      if (border && Object.keys(border).length) style.border = border;
      if (xf.alignment && Object.keys(xf.alignment).length) style.alignment = xf.alignment;
      const fmt = numFmtCode(xf.numFmtId, st.numFmts);
      if (fmt) style.numFmt = fmt;
      map[ref] = style;
    }
    return map;
  }

  function readTemplateStyles(ab) {
    if (!fflate || !ab) return null;
    try {
      const bytes = (ab instanceof Uint8Array) ? ab : new Uint8Array(ab);
      const files = fflate.unzipSync(bytes, {
        filter: f => /^xl\/(styles\.xml|workbook\.xml|theme\/theme1\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(f.name)
      });
      const textOf = name => (files[name] ? fflate.strFromU8(files[name]) : null);
      const stylesXml = textOf("xl/styles.xml");
      if (!stylesXml) return null;
      const themeXml = textOf("xl/theme/theme1.xml");
      const st = parseStylesXml(stylesXml, themeXml ? parseTheme(themeXml) : null);
      const wbXml = textOf("xl/workbook.xml");
      const relXml = textOf("xl/_rels/workbook.xml.rels");
      const bySheet = {};
      const raw = {};
      if (wbXml && relXml) {
        const rels = {};
        let m;
        const relRe = /<Relationship\b[^>]*\/>/g;
        while ((m = relRe.exec(relXml))) {
          const id = attr(m[0], "Id"), target = attr(m[0], "Target");
          if (id && target) rels[id] = target.replace(/^\/?xl\//, "").replace(/^\//, "");
        }
        const sheetRe = /<sheet\b[^>]*\/>/g;
        while ((m = sheetRe.exec(wbXml))) {
          const name = attr(m[0], "name"), rid = attr(m[0], "r:id");
          const target = rid ? rels[rid] : null;
          if (!name || !target) continue;
          const xml = textOf("xl/" + target.replace(/^\.\//, ""));
          if (xml) { bySheet[name] = parseSheetStyles(xml, st); raw[name] = xml; }
        }
      }
      return { bySheet: bySheet, raw: raw };
    } catch (e) {
      return null;
    }
  }

  /* 读取完成率：优先按单元格百分比格式判断，避免 1.22（122%）被误当 1.22%，或 82 被当 8200% */
  function ratioValue(ws, r, c) {
    const cell = ws[XLSX.utils.encode_cell({ r: r, c: c })];
    if (!cell || cell.v === undefined || cell.v === null || cell.v === "") return null;
    const v = cell.v;
    if (typeof v === "number" && isFinite(v)) {
      const z = String(cell.z || "");
      if (z.indexOf("%") >= 0) return v;   // 百分比格式：1.22 = 122%
      if (v >= 0 && v <= 1) return v;      // 0.82 = 82%
      if (v > 1 && v < 2) return v;        // 无格式的比例值：1.22 = 122%
      if (v <= 1000) return v / 100;       // 百分数：82 = 82%，122 = 122%
      return null;
    }
    return pct(v);
  }

  function parseRatio(ab) {
    const wb = READ.read(ab, { type: "array", cellDates: false, cellNF: true, cellStyles: true });
    const found = findSheet(wb, ["完成率", "指标或事项", "指标性质"]);
    if (!found) throw new Error("没有找到含「完成率 / 指标或事项」的表格，请确认上传的是公司指标完成率表");
    const ws = found.ws, range = found.range;
    let headerRow = -1, cName = -1, cRatio = -1, cKind = -1, cNo = -1;
    for (let r = range.s.r; r <= Math.min(range.e.r, 30); r++) {
      let hit = false;
      for (let c = range.s.c; c <= Math.min(range.e.c, 30); c++) {
        const t = text(cellVal(ws, r, c)).replace(/\s/g, "");
        if (!t) continue;
        if (t.indexOf("完成率") >= 0) { cRatio = c; hit = true; }
        if (t.indexOf("序号") >= 0) cNo = c;
        if (t.indexOf("性质") >= 0 || t.indexOf("责任人") >= 0) cKind = c;
        if (t.indexOf("性质") < 0 && t.indexOf("责任人") < 0 && t.indexOf("序号") < 0 &&
            (t.indexOf("指标") >= 0 || t.indexOf("事项") >= 0)) cName = c;
      }
      if (hit) { headerRow = r; break; }
    }
    if (headerRow < 0) throw new Error("没有找到「完成率」表头行");
    if (cName < 0) cName = 2;
    if (cRatio < 0) cRatio = 3;
    const items = [];
    for (let r = headerRow + 1; r <= range.e.r; r++) {
      const name = text(cellVal(ws, r, cName));
      if (!name || name.length > 80) continue;
      if (name.indexOf("合计") >= 0 || name === "指标或事项") continue;
      /* 跳过表尾的“制表 / 复核 / 审核”等签字栏，避免被当成指标 */
      if (/^(制表|复核|审核|批准|填表|编制|审批)[：:]?$/.test(name)) continue;
      if (/[：:]$/.test(name) && name.length <= 12) continue;
      items.push({
        no: cNo >= 0 ? text(cellVal(ws, r, cNo)) : String(items.length + 1),
        name: name.replace(/\s+/g, " "),
        kind: cKind >= 0 ? text(cellVal(ws, r, cKind)) : "",
        ratio: ratioValue(ws, r, cRatio),
        raw: cellVal(ws, r, cRatio)
      });
    }
    if (!items.length) throw new Error("完成率表里没有读到指标行");
    return { sheetName: found.name, headerRow, items };
  }

  function sheetLooksLikeKpi(ws) {
    const range = XLSX.utils.decode_range(ws["!ref"]);
    let hasItem = false, hasScore = false;
    for (let r = range.s.r; r <= Math.min(range.e.r, 12); r++) {
      for (let c = range.s.c; c <= Math.min(range.e.c, 15); c++) {
        const t = text(cellVal(ws, r, c)).replace(/\s/g, "");
        if (t.indexOf("关键指标") >= 0) hasItem = true;
        if (t === "分值") hasScore = true;
      }
    }
    return hasItem && hasScore;
  }

  function parseKpi(ab) {
    const wb = READ.read(ab, { type: "array", cellStyles: true, sheetStubs: true, cellNF: true });
    const found = findSheet(wb, ["关键指标", "指标说明", "目标任务绩效"]);
    if (!found) throw new Error("这份表不像KPI考核表：没有找到「关键指标 / 指标说明」行");
    const styles = readTemplateStyles(ab);
    return parseKpiSheet(found.name, found.ws, styles && styles.bySheet[found.name], styles && styles.raw[found.name]);
  }

  function parseKpiAll(ab) {
    const wb = READ.read(ab, { type: "array", cellStyles: true, sheetStubs: true, cellNF: true });
    const styles = readTemplateStyles(ab);
    const models = [];
    wb.SheetNames.forEach(name => {
      const ws = wb.Sheets[name];
      if (!ws || !ws["!ref"]) return;
      if (XLSX.utils.decode_range(ws["!ref"]).e.r > 400) return;
      if (!sheetLooksLikeKpi(ws)) return;
      try { models.push(parseKpiSheet(name, ws, styles && styles.bySheet[name], styles && styles.raw[name])); } catch (e) { /* 跳过结构不符的 sheet */ }
    });
    if (!models.length) throw new Error("这份表里没有找到KPI考核表（需要「关键指标」「分值」表头）");
    return models;
  }

  /* ---------- 汇总页解析：保留合并单元格与原始行列，产出汇总页所需结构 ---------- */

  function summaryReader(ws) {
    const range = XLSX.utils.decode_range(ws["!ref"] || "A1:L30");
    const merges = (ws["!merges"] || []).map(m => ({ r1: m.s.r, r2: m.e.r, c1: m.s.c, c2: m.e.c }));
    const get = (r, c) => {
      const cell = ws[XLSX.utils.encode_cell({ r: r, c: c })];
      return cell ? cell.v : null;
    };
    const mergeAt = (r, c) => merges.find(m => r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2) || null;
    const filled = (r, c) => {
      const v = get(r, c);
      if (v !== null && v !== undefined && v !== "") return v;
      const m = mergeAt(r, c);
      if (m) {
        const mv = get(m.r1, m.c1);
        if (mv !== null && mv !== undefined && mv !== "") return mv;
      }
      return v;
    };
    const span = (r, c) => {
      const m = mergeAt(r, c);
      if (!m) return 1;
      return { n: m.r2 - m.r1 + 1, top: r === m.r1 };
    };
    return { get, filled, mergeAt, span, lastRow: range.e.r, lastCol: range.e.c };
  }

  function summaryInfo(ctx) {
    const info = { name: "", dept: "", post: "" };
    const map = [["姓名", "name"], ["部门", "dept"], ["职务", "post"]];
    for (let r = 0; r <= Math.min(6, ctx.lastRow); r++) {
      for (let c = 0; c <= Math.min(ctx.lastCol, 15); c++) {
        const v = ctx.filled(r, c);
        if (typeof v !== "string") continue;
        map.forEach(pair => {
          if (info[pair[1]] || v.indexOf(pair[0]) < 0) return;
          const i = Math.max(v.indexOf("："), v.indexOf(":"));
          let s = i >= 0 ? v.slice(i + 1) : (v.split(pair[0])[1] || "");
          s = s.replace(/^[:：]/, "").trim();
          if (s) info[pair[1]] = s;
        });
      }
    }
    return info;
  }

  function summaryHeaderRow(ctx) {
    for (let r = 0; r <= Math.min(12, ctx.lastRow); r++) {
      let hit = 0;
      for (let c = 0; c <= Math.min(ctx.lastCol, 15); c++) {
        const v = ctx.filled(r, c);
        if (typeof v === "string" && (v.indexOf("关键指标") >= 0 || v.replace(/\s/g, "") === "分值")) hit++;
      }
      if (hit >= 2) return r;
    }
    return -1;
  }

  function summaryBoard(dept) {
    if (!dept) return "未分板块";
    return String(dept)
      .replace(/有限公司|集团/g, "")
      .replace(/总部/g, "")
      .replace(/^[\s]*/, "")
      .replace(/部$/, "")
      .trim() || "未分板块";
  }

  function summaryNum(v) {
    return typeof v === "number" && isFinite(v) ? v : null;
  }

  function parseKpiSummarySheet(sheetName, ws, fileName) {
    const ctx = summaryReader(ws);
    const info = summaryInfo(ctx);
    const headerRow = summaryHeaderRow(ctx);
    if (headerRow < 0) throw new Error("未识别到表头（缺少「关键指标」与「分值」列）");

    let month = "";
    for (let r = 0; r <= Math.min(3, ctx.lastRow) && !month; r++) {
      for (let c = 0; c <= 6; c++) {
        const v = ctx.filled(r, c);
        if (typeof v === "string") {
          const m = v.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
          if (m) { month = m[1] + "年" + Number(m[2]) + "月"; break; }
        }
      }
    }

    const rows = [];
    let totalRow = -1;
    for (let r = headerRow + 1; r <= ctx.lastRow; r++) {
      const a = ctx.filled(r, 0);
      const c2 = ctx.filled(r, 2);
      const aS = a === null || a === undefined ? "" : String(a);
      const cS = c2 === null || c2 === undefined ? "" : String(c2);
      if (aS.indexOf("合计") >= 0 || cS.indexOf("合计") >= 0 ||
          aS.indexOf("面谈") >= 0 || cS.indexOf("面谈") >= 0) {
        if (aS.indexOf("合计") >= 0 || cS.indexOf("合计") >= 0) totalRow = r;
        break;
      }
      if (!cS.trim()) continue;

      let score = ctx.get(r, 3);
      const sm = ctx.mergeAt(r, 3);
      if (sm && r > sm.r1) score = null;

      const sp = {};
      [["no", 0], ["dir", 1], ["score", 3], ["dept", 5], ["source", 6], ["rule", 7]].forEach(pair => {
        const s = ctx.span(r, pair[1]);
        sp[pair[0]] = (s.top && s.n > 1) ? s.n : 0;
      });

      rows.push({
        r: r + 1,
        no: ctx.filled(r, 0),
        dir: ctx.filled(r, 1) || "",
        key: String(c2).trim(),
        score: typeof score === "number" && isFinite(score) ? score : null,
        scoreText: typeof score === "number" || score === null || score === undefined || score === ""
          ? "" : String(score).trim(),
        target: ctx.filled(r, 4) || "",
        dept: ctx.filled(r, 5) || "",
        source: ctx.filled(r, 6) || "",
        rule: ctx.filled(r, 7) || "",
        evalText: ctx.filled(r, 8) || "",
        self: summaryNum(ctx.get(r, 9)),
        check: summaryNum(ctx.get(r, 10)),
        gm: summaryNum(ctx.get(r, 11)),
        spans: sp
      });
    }
    if (!rows.length) throw new Error("表体为空，未读到指标行");

    const sumScore = round(rows.reduce((s, r) => s + (r.score != null ? r.score : 0), 0), 2);
    const sumSelf = round(rows.reduce((s, r) => s + (r.self != null ? r.self : 0), 0), 2);
    const sumCheck = round(rows.reduce((s, r) => s + (r.check != null ? r.check : 0), 0), 2);
    const totalScore = totalRow >= 0 ? summaryNum(ctx.get(totalRow, 3)) : null;
    const totalSelf = totalRow >= 0 ? summaryNum(ctx.get(totalRow, 9)) : null;
    const orderMatch = String(fileName).match(/^(\d+)/);

    return {
      sheetName: sheetName,
      fileName: fileName,
      order: orderMatch ? Number(orderMatch[1]) : 9999,
      name: info.name || "(未填姓名)",
      dept: info.dept || "",
      post: info.post || "",
      board: summaryBoard(info.dept),
      rows: rows,
      sumScore: sumScore,
      sumSelf: sumSelf,
      sumCheck: sumCheck,
      totalScore: totalScore,
      totalSelf: totalSelf,
      month: month,
      sample: false
    };
  }

  function parseKpiSummaryAll(ab, fileName) {
    const wb = READ.read(ab, { type: "array" });
    const list = [];
    wb.SheetNames.forEach(name => {
      const ws = wb.Sheets[name];
      if (!ws || !ws["!ref"]) return;
      if (wb.Workbook && wb.Workbook.Sheets) {
        const meta = wb.Workbook.Sheets.find(s => s.name === name);
        if (meta && meta.Hidden === 1) return;
      }
      if (XLSX.utils.decode_range(ws["!ref"]).e.r > 400) return;
      if (!sheetLooksLikeKpi(ws)) return;
      try { list.push(parseKpiSummarySheet(name, ws, fileName)); } catch (e) { /* 跳过结构不符的 sheet */ }
    });
    if (!list.length) throw new Error("没有可汇总的 KPI 表");
    return list;
  }

  function parseKpiSheet(sheetName, ws, styles, rawXml) {
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const maxC = Math.min(range.e.c, 15);
    let headerRow = -1, cItem = -1, cScore = -1, cK = -1, cJ = -1, cL = -1, cNo = -1, cPillar = -1, cDept = -1, cRatio = -1;
    let fallbackRow = -1, fb = null;
    for (let r = range.s.r; r <= Math.min(range.e.r, 12); r++) {
      const tmp = { item: -1, score: -1, k: -1, j: -1, l: -1, no: -1, pillar: -1, dept: -1, ratio: -1 };
      for (let c = 0; c <= maxC; c++) {
        const t = text(cellVal(ws, r, c)).replace(/\s/g, "");
        if (!t) continue;
        if (t.indexOf("关键指标") >= 0) tmp.item = c;
        else if (t === "分值") tmp.score = c;
        else if (t.indexOf("考核得分") >= 0) tmp.k = c;
        else if (t.indexOf("总经理") >= 0) tmp.l = c;
        else if (t.indexOf("自评") >= 0) tmp.j = c;
        else if (t.indexOf("完成率") >= 0) tmp.ratio = c;
        else if (t === "序号") tmp.no = c;
        else if (t.indexOf("策略") >= 0) tmp.pillar = c;
        else if (t.indexOf("考核") >= 0 && t.indexOf("部门") >= 0) tmp.dept = c;
      }
      if (tmp.item >= 0 && tmp.score >= 0) { headerRow = r; fb = tmp; break; }
      if (fallbackRow < 0 && tmp.item >= 0) { fallbackRow = r; fb = tmp; }
    }
    if (headerRow < 0) { headerRow = fallbackRow; }
    if (headerRow < 0) throw new Error("没有找到表头「关键指标」");
    if (fb) {
      cItem = fb.item; cScore = fb.score; cK = fb.k; cJ = fb.j; cL = fb.l; cNo = fb.no; cPillar = fb.pillar; cDept = fb.dept; cRatio = fb.ratio;
    }
    if (cItem < 0) cItem = 2;
    if (cScore < 0) cScore = 3;
    if (cK < 0) cK = 10;
    if (cJ < 0) cJ = 9;
    if (cL < 0) cL = 11;
    if (cNo < 0) cNo = 0;
    if (cPillar < 0) cPillar = 1;

    let totalRow = -1;
    for (let r = headerRow + 1; r <= range.e.r; r++) {
      if (text(cellVal(ws, r, cNo)).indexOf("合计") >= 0 || text(cellVal(ws, r, 0)).indexOf("合计") >= 0) { totalRow = r; break; }
    }
    const lastData = totalRow > 0 ? totalRow - 1 : range.e.r;

    const info = { name: "", post: "", dept: "", period: "" };
    for (let r = 0; r < headerRow; r++) {
      for (let c = 0; c <= maxC; c++) {
        const t = text(cellVal(ws, r, c));
        if (!t) continue;
        if (!info.name && /姓名[：:]/.test(t)) info.name = t.split(/[：:]/).pop().trim();
        if (!info.post && /职务[：:]/.test(t)) info.post = t.split(/[：:]/).pop().trim();
        if (!info.dept && /部门[：:]/.test(t)) info.dept = t.split(/[：:]/).pop().trim();
        if (!info.period) {
          const m = t.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
          if (m) info.period = t.slice(0, m.index + m[0].length);
        }
      }
    }

    const rows = [];
    let lastDept = "";
    const headers = [];
    for (let c = 0; c <= maxC; c++) headers.push(text(cellVal(ws, headerRow, c)));
    for (let r = headerRow + 1; r <= lastData; r++) {
      const item = text(cellVal(ws, r, cItem));
      if (!item) continue;
      let dept = cDept >= 0 ? text(cellVal(ws, r, cDept)) : "";
      if (!dept) dept = lastDept; else lastDept = dept;
      const rowCells = [];
      for (let c = 0; c <= maxC; c++) rowCells.push(text(cellVal(ws, r, c)));
      rows.push({
        row: r,
        no: text(cellVal(ws, r, cNo)),
        pillar: text(cellVal(ws, r, cPillar)),
        item: item.replace(/\s*\n\s*/g, ""),
        dept: dept.replace(/\s*\n\s*/g, ""),
        preferCompany: /财务/.test(dept),
        scoreNum: num(cellVal(ws, r, cScore)),
        scoreText: text(cellVal(ws, r, cScore)),
        kNum: num(cellVal(ws, r, cK)),
        jNum: num(cellVal(ws, r, cJ)),
        lNum: num(cellVal(ws, r, cL)),
        cells: rowCells
      });
    }
    if (!rows.length) throw new Error("没有读到指标行");

    let base = totalRow >= 0 ? num(cellVal(ws, totalRow, cScore)) : null;
    if (base === null) base = rows.reduce((s, r) => s + (r.scoreNum != null ? r.scoreNum : 0), 0);

    const cells = [];
    for (let r = 0; r <= Math.min(range.e.r, 28); r++) {
      const line = [];
      for (let c = 0; c <= 11; c++) line.push(text(cellVal(ws, r, c)));
      cells.push(line);
    }

    return {
      sheetName,
      info, headerRow, totalRow, rows, base,
      dataStart: rows.length ? rows[0].row : headerRow + 1,
      headers: headers, maxCol: maxC,
      src: ws,
      styles: styles || null,
      tplXml: rawXml || null,
      cols: { item: cItem, score: cScore, j: cJ, k: cK, l: cL, no: cNo, pillar: cPillar, ratio: cRatio },
      merges: (ws["!merges"] || []).map(m => ({ s: { r: m.s.r, c: m.s.c }, e: { r: m.e.r, c: m.e.c } })),
      heights: (ws["!rows"] || []).map(r => (r && r.hpx) || null),
      widths: (ws["!cols"] || []).map(c => (c && c.wpx) || null),
      cells
    };
  }

  function clean(s) {
    let t = String(s || "").replace(/[\s\u3000]/g, "");
    const cut = t.search(/[（(]/);
    if (cut >= 0) t = t.slice(0, cut);
    return t.replace(/[：:、，,。.·—\-_/\\|]/g, "");
  }

  function grams(s) {
    const set = new Set();
    if (!s) return set;
    if (s.length === 1) set.add(s);
    for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
    return set;
  }

  function dice(a, b) {
    const A = grams(a), B = grams(b);
    if (!A.size || !B.size) return 0;
    let inter = 0;
    A.forEach(g => { if (B.has(g)) inter++; });
    return (2 * inter) / (A.size + B.size);
  }

  function cover(a, b) {
    const A = grams(a), B = grams(b);
    if (!A.size || !B.size) return 0;
    let inter = 0;
    A.forEach(g => { if (B.has(g)) inter++; });
    return inter / Math.min(A.size, B.size);
  }

  function autoMap(item, ratioItems, preferCompany) {
    const ni = clean(item);
    let best = null, bestScore = 0;
    ratioItems.forEach((ri, idx) => {
      const nr = clean(ri.name);
      if (!nr || !ni) return;
      if (dice(ni, nr) < 0.45) return;
      let sc = cover(ni, nr);
      if (ni.indexOf(nr) >= 0 || nr.indexOf(ni) >= 0) sc += 0.25;
      if (preferCompany && (ri.kind || "").indexOf("公司指标") >= 0) sc += 0.9;
      if (sc > bestScore) { bestScore = sc; best = idx; }
    });
    return best;
  }

  function compute(model, mapping, manual, ratioItems, opts) {
    const o = Object.assign({ decimals: 2 }, opts || {});
    let autoDeduct = 0, otherDeduct = 0;
    const rows = model.rows.map((r, i) => {
      const mi = mapping ? mapping[i] : null;
      const ri = (mi != null && ratioItems) ? ratioItems[mi] : null;
      const ratio = ri ? ri.ratio : null;
      let deduct, origin;
      const hasMan = manual && Object.prototype.hasOwnProperty.call(manual, i);
      const manV = hasMan ? manual[i] : undefined;
      if (hasMan && (manV === "" || manV === null)) {
        /* 显式留空：不参与加减分，保留空白由用户随时补填 */
        deduct = 0;
        origin = "空";
      } else if (hasMan && isFinite(Number(manV))) {
        deduct = round(Number(manV), o.decimals);
        origin = "手填";
        otherDeduct += deduct;
      } else if (ratio != null && r.scoreNum != null) {
        /* 按完成率表实际值计算：低于 100% 按缺口扣分，超过 100% 按超出比例加分 */
        deduct = round(r.scoreNum * ratio - r.scoreNum, o.decimals);
        origin = "自动";
        autoDeduct += deduct;
      } else {
        const useTpl = o.useTemplate !== false;
        deduct = useTpl ? (r.kNum != null ? r.kNum : (r.jNum != null ? r.jNum : 0)) : 0;
        origin = useTpl ? (r.kNum != null ? "模板" : (r.jNum != null ? "模板(自评)" : "空")) : "空";
        if (deduct) otherDeduct += deduct;
      }
      return Object.assign({}, r, {
        ratioItem: ri ? ri.name : "",
        ratio: ratio,
        deduct: round(deduct, o.decimals),
        score: r.scoreNum != null ? round(r.scoreNum + deduct, o.decimals) : round(deduct, o.decimals),
        origin: origin
      });
    });
    const totalDeduct = round(rows.reduce((s, x) => s + x.deduct, 0), o.decimals);
    /* 总经理考核得分加减：数字直接计入；“核减/扣”类文字自动按负数判断 */
    const lCol = model.cols ? model.cols.l : null;
    let gmSum = 0;
    rows.forEach(r => {
      if (r.lNum == null) return;
      let v = r.lNum;
      const text = (lCol != null && r.cells) ? String(r.cells[lCol] || "") : "";
      if (v > 0 && /核减|扣/.test(text)) v = -v;
      gmSum += v;
    });
    return {
      rows,
      base: model.base,
      autoDeduct: round(autoDeduct, o.decimals),
      otherDeduct: round(otherDeduct, o.decimals),
      totalDeduct,
      total: round(model.base + totalDeduct, o.decimals),
      selfTotal: round(model.base + rows.reduce((s, x) => s + (x.jNum != null ? x.jNum : 0), 0), o.decimals),
      gmTotal: round(model.base + gmSum, o.decimals)
    };
  }

  function baseStyle(o) {
    return Object.assign({
      font: { name: FONT, sz: 10, color: { rgb: "FF333333" } },
      border: BORDER,
      alignment: { vertical: "center", horizontal: "left" }
    }, o || {});
  }

  function cloneSheet(ws) {
    const out = {};
    Object.keys(ws).forEach(addr => {
      if (addr.charAt(0) === "!") {
        out[addr] = addr === "!ref" ? ws[addr] : JSON.parse(JSON.stringify(ws[addr]));
        return;
      }
      const src = ws[addr];
      if (src.t === "z" && !src.f) {
        if (src.s) out[addr] = { t: "s", v: "", s: JSON.parse(JSON.stringify(src.s)) };
        return;
      }
      const cell = {};
      Object.keys(src).forEach(k => {
        const v = src[k];
        cell[k] = (v && typeof v === "object") ? JSON.parse(JSON.stringify(v)) : v;
      });
      out[addr] = cell;
    });
    if (ws["!ref"] && out["!cols"]) {
      const range = XLSX.utils.decode_range(ws["!ref"]);
      out["!cols"] = out["!cols"].slice(0, range.e.c + 1);
      if (out["!rows"]) out["!rows"] = out["!rows"].slice(0, range.e.r + 1);
    }
    return out;
  }

  function cellStyle(ws, addr, fbAddr) {
    return (ws[addr] && ws[addr].s) || (fbAddr && ws[fbAddr] && ws[fbAddr].s) || baseStyle();
  }

  function shiftRowsDown(ws, fromRow, n) {
    const out = {};
    Object.keys(ws).forEach(addr => {
      if (addr.charAt(0) === "!") return;
      const a = XLSX.utils.decode_cell(addr);
      if (a.r >= fromRow) a.r += n;
      out[XLSX.utils.encode_cell(a)] = ws[addr];
    });
    Object.keys(ws).forEach(addr => {
      if (addr.charAt(0) !== "!") return;
      if (addr === "!ref") return;
      const v = ws[addr];
      if (addr === "!merges" && Array.isArray(v)) {
        out[addr] = v.map(m => ({
          s: { r: m.s.r >= fromRow ? m.s.r + n : m.s.r, c: m.s.c },
          e: { r: m.e.r >= fromRow ? m.e.r + n : m.e.r, c: m.e.c }
        }));
      } else if (addr === "!rows" && Array.isArray(v)) {
        const rows = v.slice();
        while (rows.length < fromRow) rows.push(undefined);
        const ins = [];
        for (let i = 0; i < n; i++) ins.push(undefined);
        rows.splice.apply(rows, [fromRow, 0].concat(ins));
        out[addr] = rows;
      } else {
        out[addr] = v;
      }
    });
    if (ws["!ref"]) {
      const range = XLSX.utils.decode_range(ws["!ref"]);
      if (range.e.r >= fromRow) range.e.r += n;
      out["!ref"] = XLSX.utils.encode_range(range);
    }
    return out;
  }

  function buildPersonSheet(model, result) {
    if (!model.src) throw new Error("缺少模板原始工作表，无法按原版模板输出");
    let ws = cloneSheet(model.src);
    const kc = COLS[model.cols.k], jc = COLS[model.cols.j];

    if (model.styles) {
      Object.keys(model.styles).forEach(addr => {
        const st = model.styles[addr];
        if (!st) return;
        if (!ws[addr]) ws[addr] = { t: "s", v: "" };
        ws[addr].s = st;
      });
    }

    const startRow = model.dataStart != null ? model.dataStart : (model.rows.length ? model.rows[0].row : 0);
    let totalRow = model.totalRow;
    const cap = totalRow >= 0 ? totalRow - startRow : model.rows.length;
    const extra = result.rows.length - cap;
    if (extra > 0) {
      if (totalRow < 0) throw new Error("模板缺少合计行，无法自动扩展行数");
      ws = shiftRowsDown(ws, totalRow, extra);
      const styleCells = {};
      Object.keys(ws).forEach(addr => {
        if (addr.charAt(0) === "!") return;
        const a = XLSX.utils.decode_cell(addr);
        if (a.r === totalRow - 1 && ws[addr].s) styleCells[a.c] = ws[addr].s;
      });
      for (let k = 0; k < extra; k++) {
        const dr = totalRow + k;
        Object.keys(styleCells).forEach(c => {
          ws[XLSX.utils.encode_cell({ r: dr, c: Number(c) })] = {
            t: "s", v: "", s: JSON.parse(JSON.stringify(styleCells[c]))
          };
        });
      }
      totalRow += extra;
    }
    const maxCol = model.maxCol != null ? model.maxCol : 11;
    const putCell = (addr, val, srcCell) => {
      const st = (ws[addr] && ws[addr].s) || baseStyle();
      if (val === "" || val == null) { ws[addr] = { t: "s", v: "", s: st }; return; }
      const raw = String(val).replace(/,/g, "");
      if (srcCell && srcCell.t === "n" && raw !== "" && isFinite(Number(raw))) {
        const cell = { t: "n", v: Number(raw), s: st };
        if (srcCell.z && srcCell.z !== "General") cell.z = srcCell.z;
        ws[addr] = cell;
      } else {
        ws[addr] = { t: "s", v: String(val), s: st };
      }
    };
    result.rows.forEach((r, i) => {
      const dstRow = startRow + i + 1;
      const srcRow = (r.row != null ? r.row : startRow + i) + 1;
      for (let c = 0; c <= maxCol; c++) {
        const dstAddr = COLS[c] + dstRow;
        const srcCell = model.src[COLS[c] + srcRow] || ws[dstAddr] || null;
        if (c === model.cols.k) {
          const old = ws[dstAddr] || {};
          const st = old.s || (srcCell && srcCell.s) || baseStyle();
          const tplFmt = (old.s && old.s.numFmt) || (old.z && old.z !== "General" ? old.z : "") || (srcCell && srcCell.s && srcCell.s.numFmt) || "";
          const srcHas = srcCell && srcCell.v != null && srcCell.v !== "";
          /* 有关联完成率项的行：写入完成率，并用公式计算考核得分，便于在 Excel 中核对 */
          if (r.ratio != null && r.origin === "自动") {
            const scCol = COLS[model.cols.score] || "D";
            let f;
            if (model.cols.ratio != null && model.cols.ratio >= 0) {
              const rAddr = COLS[model.cols.ratio] + dstRow;
              const oldR = ws[rAddr] || {};
              const rSt = oldR.s || st;
              ws[rAddr] = { t: "n", v: r.ratio, s: rSt, z: "0%" };
              f = "ROUND(" + scCol + dstRow + "*(" + rAddr + "-1),2)";
            } else {
              f = "ROUND(" + scCol + dstRow + "*(" + (Math.round(r.ratio * 10000) / 10000) + "-1),2)";
            }
            ws[dstAddr] = { t: "n", v: r.deduct, f: f, s: st, z: tplFmt || "0.00;-0.00;0" };
            continue;
          }
          if (!r.deduct && !srcHas) { ws[dstAddr] = { t: "s", v: "", s: st }; continue; }
          ws[dstAddr] = tplFmt ? { t: "n", v: r.deduct, s: st, z: tplFmt } : { t: "n", v: r.deduct, s: st };
          continue;
        }
        const val = r.cells && r.cells[c] !== undefined ? r.cells[c] : "";
        putCell(dstAddr, val, srcCell);
      }
    });
    for (let i = result.rows.length; i < cap; i++) {
      const sr = startRow + i + 1;
      for (let c = 0; c <= maxCol; c++) {
        const addr = COLS[c] + sr;
        const old = ws[addr] || {};
        ws[addr] = { t: "s", v: "", s: old.s || baseStyle() };
      }
    }

    if (totalRow >= 0) {
      const tr = totalRow + 1;
      const put = (col, v, z) => {
        const addr = col + tr;
        const old = ws[addr] || {};
        const fmt = (old.s && old.s.numFmt) || (old.z && old.z !== "General" ? old.z : "") || "";
        const cell = { t: "n", v: v, s: cellStyle(ws, addr, "A" + tr) };
        if (fmt) cell.z = fmt;
        ws[addr] = cell;
      };
      put("D", result.base, "0.00");
      put(jc, result.selfTotal, "0.00;-0.00;0");
      put(kc, result.total, "0.00;-0.00;0");
    }

    // 表格外整片区域补浅灰细线，代替默认较深的网格线；表格内保持模板原边框
    const tbl = XLSX.utils.decode_range(ws["!ref"] || "A1:L25");
    const GRID_ROW = 100;   // 覆盖到第 100 行
    const GRID_COL = 51;    // 覆盖到 AZ 列
    const gridLine = { style: "thin", color: { rgb: "FFEDEDED" } };
    const gridStyle = { border: { left: gridLine, right: gridLine, top: gridLine, bottom: gridLine } };
    for (let r = 0; r < GRID_ROW; r++) {
      for (let c = 0; c <= GRID_COL; c++) {
        if (r >= tbl.s.r && r <= tbl.e.r && c >= tbl.s.c && c <= tbl.e.c) continue;
        const addr = XLSX.utils.encode_col(c) + (r + 1);
        if (ws[addr]) continue;
        ws[addr] = { t: "s", v: "", s: JSON.parse(JSON.stringify(gridStyle)) };
      }
    }
    ws["!ref"] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(tbl.e.r, GRID_ROW - 1), c: Math.max(tbl.e.c, GRID_COL) }
    });
    return ws;
  }

  function buildEvidenceSheet(model, result) {
    const aoa = [["序号", "关键指标/关键任务", "分值", "关联完成率项", "完成率", "加减分", "得分", "取值方式"]];
    result.rows.forEach(r => {
      aoa.push([
        r.no || "", r.item,
        r.scoreNum != null ? r.scoreNum : r.scoreText,
        r.ratioItem || "—",
        r.ratio != null ? (r.ratio * 100).toFixed(1) + "%" : "—",
        r.deduct, r.score, r.origin
      ]);
    });
    aoa.push(["合计", "", result.base, "", "", result.totalDeduct, result.total, ""]);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wpx: 40 }, { wpx: 210 }, { wpx: 55 }, { wpx: 230 }, { wpx: 68 }, { wpx: 68 }, { wpx: 58 }, { wpx: 78 }];
    for (let r = 0; r < aoa.length; r++) {
      for (let c = 0; c < 8; c++) {
        const addr = COLS[c] + (r + 1);
        if (!ws[addr]) ws[addr] = { t: "s", v: "" };
        ws[addr].s = r === 0
          ? { font: { name: FONT, sz: 10, bold: true, color: { rgb: "FFFFFFFF" } }, fill: { patternType: "solid", fgColor: { rgb: "FF1F4E79" } }, alignment: { horizontal: "center", vertical: "center" }, border: BORDER }
          : { font: { name: FONT, sz: 10 }, border: BORDER, alignment: { vertical: "center", horizontal: (c === 1 || c === 3) ? "left" : "center", wrapText: c === 1 || c === 3 } };
      }
    }
    ws["!ref"] = "A1:H" + aoa.length;
    return ws;
  }

  function uniqueSheetName(wb, base) {
    let name = base || "Sheet";
    let n = 2;
    while (wb.SheetNames.indexOf(name) >= 0) {
      name = (base + "(" + n + ")").slice(0, 31);
      n++;
    }
    return name;
  }

  function buildPersonWorkbook(model, result) {
    const wb = XLSX.utils.book_new();
    wb.Workbook = { CalcPr: { fullCalcOnLoad: true } };
    const name = ("KP" + (model.info.name || "表")).replace(/[\\/*?:\[\]]/g, "").slice(0, 28);
    XLSX.utils.book_append_sheet(wb, buildPersonSheet(model, result), uniqueSheetName(wb, name));
    if (model.tplXml) wb.__tplXml = model.tplXml;
    return wb;
  }

  function buildWorkbook(list, ratioItems) {
    const wb = XLSX.utils.book_new();
    wb.Workbook = { CalcPr: { fullCalcOnLoad: true } };
    const summary = [["序号", "姓名", "部门", "职务", "期间", "经济指标扣分", "其他加减分", "合计加减分", "得分", "得分率"]];
    list.forEach((it, i) => {
      const res = it.result;
      summary.push([
        i + 1, it.model.info.name, it.model.info.dept, it.model.info.post,
        (it.model.info.period || "").replace(/\s*/g, ""),
        res.autoDeduct, res.otherDeduct, res.totalDeduct, res.total,
        res.base ? res.total / res.base : null
      ]);
      const name = ("KP" + (it.model.info.name || ("表" + (i + 1)))).replace(/[\\/*?:\[\]]/g, "").slice(0, 28);
      const uniq = uniqueSheetName(wb, name);
      XLSX.utils.book_append_sheet(wb, buildPersonSheet(it.model, res), uniq);
      XLSX.utils.book_append_sheet(wb, buildEvidenceSheet(it.model, res), uniqueSheetName(wb, (uniq + "-依据").slice(0, 31)));
    });
    const sw = XLSX.utils.aoa_to_sheet(summary);
    sw["!cols"] = [{ wpx: 40 }, { wpx: 70 }, { wpx: 105 }, { wpx: 155 }, { wpx: 88 }, { wpx: 82 }, { wpx: 72 }, { wpx: 72 }, { wpx: 58 }, { wpx: 62 }];
    for (let r = 0; r < summary.length; r++) {
      for (let c = 0; c < 10; c++) {
        const addr = COLS[c] + (r + 1);
        if (!sw[addr]) sw[addr] = { t: "s", v: "" };
        sw[addr].s = r === 0
          ? { font: { name: FONT, sz: 10, bold: true, color: { rgb: "FFFFFFFF" } }, fill: { patternType: "solid", fgColor: { rgb: "FF1F4E79" } }, alignment: { horizontal: "center", vertical: "center" }, border: BORDER }
          : { font: { name: FONT, sz: 10 }, border: BORDER, alignment: { vertical: "center", horizontal: c <= 1 ? "center" : "left" } };
        if (r > 0 && c >= 5 && c <= 8) sw[addr].z = "0.00;-0.00;0";
        if (r > 0 && c === 9) sw[addr].z = "0.00%";
      }
    }
    sw["!ref"] = "A1:J" + summary.length;
    XLSX.utils.book_append_sheet(wb, sw, "汇总");
    wb.SheetNames.sort((a, b) => (a === "汇总" ? -1 : (b === "汇总" ? 1 : 0)));
    return wb;
  }

  function patchSheetXml(outXml, tplXml) {
    if (!outXml || !tplXml) return outXml;
    const grab = (xml, tag) => {
      const self = xml.match(new RegExp("<" + tag + "\\b[^>]*/>"));
      if (self) return self[0];
      const full = xml.match(new RegExp("<" + tag + "\\b[^>]*>[\\s\\S]*?</" + tag + ">"));
      return full ? full[0] : "";
    };
    const data = grab(outXml, "sheetData").replace(/<c\b([^>]*?)\s+t="str"\s*>\s*<v>\s*<\/v>\s*<\/c>/g, "<c$1/>");
    const dim = grab(outXml, "dimension");
    const merges = grab(outXml, "mergeCells");
    let xml = tplXml;
    if (dim && /<dimension\b[^>]*\/>/.test(xml)) xml = xml.replace(/<dimension\b[^>]*\/>/, dim);
    if (data) xml = xml.replace(/<sheetData\b[^>]*>[\s\S]*?<\/sheetData>/, data);
    if (merges) {
      if (/<mergeCells\b[^>]*>[\s\S]*?<\/mergeCells>/.test(xml)) {
        xml = xml.replace(/<mergeCells\b[^>]*>[\s\S]*?<\/mergeCells>/, merges);
      } else {
        xml = xml.replace("</worksheet>", merges + "</worksheet>");
      }
    } else {
      xml = xml.replace(/<mergeCells\b[^>]*>[\s\S]*?<\/mergeCells>/, "");
    }
    // 表格外不显示 Excel 网格线（默认网格线颜色无法自定义，隐藏后只在表格内保留边框）
    if (/<sheetViews\b[^>]*>[\s\S]*?<\/sheetViews>/.test(xml)) {
      xml = xml.replace(/<sheetView\b([^>]*)>/, (all, attr) => {
        const body = /\bshowGridLines=/.test(attr)
          ? attr.replace(/showGridLines="[^"]*"/, 'showGridLines="0"')
          : ' showGridLines="0"' + attr;
        return "<sheetView" + body + ">";
      });
    } else if (/<dimension\b[^>]*\/>/.test(xml)) {
      xml = xml.replace(/(<dimension\b[^>]*\/>)/, '$1<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>');
    } else {
      xml = xml.replace(/(<sheetFormatPr\b|<cols\b|<sheetData\b)/, '<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>$1');
    }
    return xml;
  }

  /* 打印设置：横向、缩放到一页宽、水平居中、窄边距，打开即为最佳打印预览 */
  function patchPrintSetup(xml) {
    if (/<pageSetUpPr\b[^>]*\/>/.test(xml)) {
      xml = xml.replace(/<pageSetUpPr\b[^>]*\/>/, '<pageSetUpPr fitToPage="1"/>');
    } else if (/<sheetPr\b[^>]*\/>/.test(xml)) {
      xml = xml.replace(/<sheetPr\b([^>]*)\/>/, '<sheetPr$1><pageSetUpPr fitToPage="1"/></sheetPr>');
    } else if (/<sheetPr\b[^>]*>/.test(xml)) {
      xml = xml.replace(/<\/sheetPr>/, '<pageSetUpPr fitToPage="1"/></sheetPr>');
    } else {
      xml = xml.replace(/(<worksheet\b[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
    }
    const opts = '<printOptions horizontalCentered="1"/>';
    const margins = '<pageMargins left="0.25" right="0.25" top="0.45" bottom="0.45" header="0.2" footer="0.2"/>';
    const setup = '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>';
    if (xml.indexOf("<pageMargins") < 0) {
      if (/<pageSetup\b/.test(xml)) xml = xml.replace(/<pageSetup\b/, margins + "<pageSetup");
      else if (xml.indexOf("<ignoredErrors") >= 0) xml = xml.replace("<ignoredErrors", margins + "<ignoredErrors");
      else xml = xml.replace("</worksheet>", margins + "</worksheet>");
    }
    if (!/<printOptions\b/.test(xml)) xml = xml.replace("<pageMargins", opts + "<pageMargins");
    /* pageSetup 必须紧跟 pageMargins（忽略已有位置错误的 pageSetup，按其 schema 顺序重建） */
    xml = xml.replace(/<pageSetup\b[^>]*\/>/g, "");
    xml = xml.replace(/(<pageMargins\b[^>]*\/>)/, "$1" + setup);
    return xml;
  }

  function saveBlob(u8, filename) {
    const blob = new Blob([u8], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 800);
  }

  function workbookBytes(wb) {
    const opts = { cellStyles: true, bookType: "xlsx", compression: true };
    const bytes = new Uint8Array(XLSX.write(wb, Object.assign({ type: "array" }, opts)));
    if (!fflate) return bytes;
    try {
      const zip = fflate.unzipSync(bytes);
      const tplXml = wb && wb.__tplXml;
      const sheets = Object.keys(zip).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k));
      sheets.forEach(key => {
        let xml = fflate.strFromU8(zip[key]);
        if (tplXml && sheets.length === 1) xml = patchSheetXml(xml, tplXml);
        zip[key] = fflate.strToU8(patchPrintSetup(xml));
      });
      /* xlsx-js-style 不写 calcPr，这里补上强制重算，确保打开时公式立即生效 */
      const wbKey = "xl/workbook.xml";
      if (zip[wbKey]) {
        let wx = fflate.strFromU8(zip[wbKey]);
        if (!/<calcPr\b/.test(wx) && wx.indexOf("</workbook>") >= 0) {
          wx = wx.replace("</workbook>", '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>');
          zip[wbKey] = fflate.strToU8(wx);
        }
      }
      return fflate.zipSync(zip, { level: 6 });
    } catch (e) {
      return bytes;
    }
  }

  function writeWorkbook(wb, filename) {
    try {
      saveBlob(workbookBytes(wb), filename);
    } catch (e) {
      XLSX.writeFile(wb, filename, { cellStyles: true, bookType: "xlsx", compression: true });
    }
  }

  const SUM_BORDER = {
    top: { style: "thin", color: { rgb: "FF000000" } },
    bottom: { style: "thin", color: { rgb: "FF000000" } },
    left: { style: "thin", color: { rgb: "FF000000" } },
    right: { style: "thin", color: { rgb: "FF000000" } }
  };
  const SUM_HEADS = ["序号", "姓名", "部门", "岗位", "关键事件加减分依据", "加减分", "自评得分",
    "部门负责人\n评定分数", "分管领导\n评定分数", "绩效小组\n评定分数", "公司领导\n评定分数", "本人\n确认签字"];

  /* 按列宽估算换行行数：中文按 2 个字符宽度计，用于自动行高 */
  function unitWidth(s) {
    let u = 0;
    const str = String(s == null ? "" : s).replace(/\r/g, "");
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c === 10) continue;
      u += (c >= 0x2e80 && c <= 0xffef) ? 2 : 1;
    }
    return u;
  }

  function wrappedLines(v, wpx) {
    const cap = Math.max(4, Math.floor((wpx - 12) / 7));
    const paras = String(v == null ? "" : v).replace(/\r/g, "").split("\n");
    let n = 0;
    paras.forEach(p => { n += Math.max(1, Math.ceil(unitWidth(p) / cap)); });
    return n;
  }

  /* 生成「管理人员绩效考核结果统计表」：按部门一表，人员块纵向合并 */
  function buildSummaryWorkbook(sheets) {
    const wb = XLSX.utils.book_new();
    (sheets || []).forEach(sh => {
      const rows = [[sh.title], SUM_HEADS];
      const merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 11 } }];
      const addFormulas = [];
      let r = 2;
      (sh.people || []).forEach(p => {
        const lines = Array.isArray(p.eventLines)
          ? p.eventLines.map(x => String(x == null ? "" : x).replace(/\r/g, ""))
          : String(p.event == null ? "" : p.event).replace(/\r/g, "").split("\n");
        if (!lines.length) lines.push("");
        const n = Math.max(3, lines.length);
        const addLines = Array.isArray(p.addSubLines) ? p.addSubLines : null;
        const partsAll = Array.isArray(p.addSubParts) ? p.addSubParts : null;
        const addOf = k => {
          if (addLines) {
            const v = addLines[k];
            return (v === undefined || v === null || v === "") ? "" : v;
          }
          return k === 0 && p.addSub != null ? p.addSub : "";
        };
        for (let k = 0; k < n; k++) {
          const ps = partsAll ? partsAll[k] : null;
          if (!Array.isArray(ps) || !ps.length) continue;
          addFormulas.push({ row: r + k, parts: ps.slice(0, 60), v: addOf(k) });
        }
        rows.push([p.no, p.name, p.dept, p.post, lines[0], addOf(0), p.self,
          p.deptHead, p.leader, p.panel, p.exec, p.sign]);
        for (let k = 1; k < n; k++) {
          rows.push(["", "", "", "", lines[k] || "", addOf(k), "", "", "", "", "", ""]);
        }
        if (n > 1) {
          for (let c = 0; c <= 3; c++) merges.push({ s: { r: r, c: c }, e: { r: r + n - 1, c: c } });
          for (let c = 6; c <= 11; c++) merges.push({ s: { r: r, c: c }, e: { r: r + n - 1, c: c } });
        }
        r += n;
      });
      rows.push(["绩效小组审核：", "", "", "", "", "", "总经理审批：", "", "", "", "", ""]);
      merges.push({ s: { r: r, c: 0 }, e: { r: r, c: 5 } });
      merges.push({ s: { r: r, c: 6 }, e: { r: r, c: 11 } });

      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws["!merges"] = merges;
      ws["!cols"] = [{ wpx: 38 }, { wpx: 66 }, { wpx: 84 }, { wpx: 110 }, { wpx: 500 },
        { wpx: 130 }, { wpx: 62 }, { wpx: 84 }, { wpx: 80 }, { wpx: 80 }, { wpx: 80 }, { wpx: 76 }];
      ws["!margins"] = { left: 0.25, right: 0.25, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 };
      ws["!rows"] = rows.map((row, i) => {
        if (i === 0) return { hpt: 26 };
        if (i === 1) return { hpt: 32 };
        if (i === rows.length - 1) return { hpt: 30 };
        const ev = row[4], ad = row[5];
        const lines = Math.max(wrappedLines(ev, 500), wrappedLines(ad, 130), 1);
        return { hpt: Math.max(22, Math.min(408, lines * 13.6 + 6)) };
      });

      const last = rows.length - 1;
      for (let rr = 0; rr < rows.length; rr++) {
        for (let c = 0; c < 12; c++) {
          const addr = COLS[c] + (rr + 1);
          if (!ws[addr]) ws[addr] = { t: "s", v: "" };
          if (rr === 0) {
            ws[addr].s = { font: { name: FONT, sz: 18, bold: true },
              alignment: { horizontal: "center", vertical: "center" }, border: SUM_BORDER };
          } else if (rr === 1) {
            ws[addr].s = { font: { name: FONT, sz: 10, bold: true },
              fill: { patternType: "solid", fgColor: { rgb: "FFFFFF00" } },
              alignment: { horizontal: "center", vertical: "center", wrapText: true }, border: SUM_BORDER };
          } else if (rr === last) {
            ws[addr].s = { font: { name: FONT, sz: 10, bold: true },
              alignment: { horizontal: c <= 5 ? "left" : "center", vertical: "center" }, border: SUM_BORDER };
          } else {
            const center = c === 0 || c === 1 || c >= 6;
            const wrap = c === 4 || c === 5;
            ws[addr].s = { font: { name: FONT, sz: 10 },
              alignment: { horizontal: center ? "center" : "left", vertical: wrap ? "top" : "center", wrapText: wrap },
              border: SUM_BORDER };
          }
        }
      }
      /* 加减分列写入 SUM 公式，打开 Excel 后可看到合计的计算过程 */
      addFormulas.forEach(o => {
        const addr = "F" + (o.row + 1);
        const cell = ws[addr] || { t: "n", s: { border: SUM_BORDER } };
        const sum = round(o.parts.reduce((s, x) => s + x, 0), 2);
        cell.t = "n";
        cell.v = typeof o.v === "number" ? o.v : sum;
        cell.f = "SUM(" + o.parts.join(",") + ")";
        cell.z = "0.00;-0.00;0";
        ws[addr] = cell;
      });
      ws["!ref"] = "A1:L" + rows.length;
      XLSX.utils.book_append_sheet(wb, ws, uniqueSheetName(wb, sh.name || "汇总"));
    });
    return wb;
  }

  return {
    parseRatio, parseKpi, parseKpiAll, parseKpiSummaryAll, autoMap, compute, buildWorkbook, buildSummaryWorkbook, buildPersonWorkbook, buildPersonSheet, buildEvidenceSheet, writeWorkbook, workbookBytes,
    utils: { pct, num, round, clean, dice, cover }
  };
});
