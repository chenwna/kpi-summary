const fs = require("fs");
const path = require("path");
const cp = require("child_process");

const root = path.resolve(__dirname, "..");
let fails = 0;

function check(name, fn) {
  try {
    fn();
    console.log("PASS  " + name);
  } catch (e) {
    fails++;
    console.error("FAIL  " + name + " -> " + e.message);
  }
}

function read(p) {
  return fs.readFileSync(path.join(root, p), "utf8");
}

check("前端入口存在", () => {
  fs.accessSync(path.join(root, "frontend/index.html"));
  fs.accessSync(path.join(root, "frontend/src/css/app.css"));
  fs.accessSync(path.join(root, "frontend/src/js/app.js"));
  fs.accessSync(path.join(root, "frontend/src/js/vendor/xlsx.bundle.js"));
  fs.accessSync(path.join(root, "frontend/src/js/vendor/fflate.js"));
});

check("共享模块存在", () => {
  fs.accessSync(path.join(root, "shared/config/app-config.js"));
  fs.accessSync(path.join(root, "shared/kpi/core.js"));
});

check("旧汇总页已归档", () => {
  fs.accessSync(path.join(root, "frontend/legacy/summary.html"));
});

check("index.html 外链资源全部存在", () => {
  const html = read("frontend/index.html");
  const refs = Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g))
    .map(m => m[1])
    .filter(s => !/^(https?:|data:|#|mailto:)/.test(s) && !s.endsWith(".html"));
  refs.forEach(r => {
    const abs = path.resolve(root, "frontend", r);
    if (!fs.existsSync(abs)) throw new Error("缺少资源 " + r);
  });
});

check("index.html 不再引用旧目录", () => {
  const html = read("frontend/index.html");
  if (/(?:src|href)="(?:js|css)\//.test(html)) throw new Error("仍引用旧 js/ 或 css/ 路径");
});

check("共享常量可加载", () => {
  new Function(read("shared/config/app-config.js"))();
  const c = globalThis.KPI_CONFIG;
  if (!c || c.storage.eval !== "kpi-summary-eval-v1" || c.storage.summary !== "kpi-summary-v1") {
    throw new Error("KPI_CONFIG 内容不符合预期");
  }
  if (!c.limits || c.limits.maxFileMB !== 20 || c.limits.maxFiles !== 60) {
    throw new Error("导入限制常量缺失");
  }
});

check("导入文件大小限制已生效", () => {
  const app = read("frontend/src/js/app.js");
  if (!app.includes("maxFileMB") || !app.includes("已拒绝解析")) {
    throw new Error("readBuf 未包含大小限制");
  }
});

check("JavaScript 语法", () => {
  ["frontend/src/js/app.js", "shared/kpi/core.js", "shared/config/app-config.js"]
    .forEach(f => cp.execFileSync(process.execPath, ["--check", path.join(root, f)]));
});

check("解析库为修复版", () => {
  const lib = read("frontend/src/js/vendor/xlsx-0.20.3.full.min.js");
  if (!lib.includes("0.20.3")) throw new Error("SheetJS 版本不是 0.20.3");
  const core = read("shared/kpi/core.js");
  if (!core.includes("XLSX_READ") || !core.includes("READ.read")) {
    throw new Error("核心逻辑未使用修复版读取库");
  }
  const html = read("frontend/index.html");
  if (html.indexOf("xlsx-0.20.3") > html.indexOf("xlsx.bundle.js")) {
    throw new Error("读取库必须在 xlsx-js-style 之前加载");
  }
});

check("汇总表导出已接入", () => {
  const core = read("shared/kpi/core.js");
  if (!core.includes("buildSummaryWorkbook")) throw new Error("核心缺少汇总表工作簿生成");
  const app = read("frontend/src/js/app.js");
  if (!app.includes("KPI.buildSummaryWorkbook")) throw new Error("界面未调用汇总表导出");
  const html = read("frontend/index.html");
  if (!html.includes("导出当前汇总表") || !html.includes("导出全部部门汇总表")) throw new Error("按钮文案未更新");
});

check("构建产出单文件", () => {
  cp.execFileSync("py", ["build.py"], { cwd: root, stdio: "pipe" });
  const out = read("绩效KPI自动测算.html");
  if (out.includes('src="src/js/app.js"')) throw new Error("仍有外部脚本引用");
  if (out.includes('href="src/css/app.css"')) throw new Error("仍有外部样式引用");
  if (!out.includes("KPI_CONFIG")) throw new Error("共享配置未内联");
  if (!out.includes("parseRatio")) throw new Error("核心算法未内联");
});

check("根入口与服务地址", () => {
  const home = read("index.html");
  const out = read("绩效KPI自动测算.html");
  if (home !== out) throw new Error("根 index.html 与构建产物不一致");
  if (/src="src\/js\//.test(home)) throw new Error("根入口仍有外部脚本");
});

if (fails) {
  console.error("\n失败 " + fails + " 项");
  process.exit(1);
}
console.log("\n全部检查通过");
