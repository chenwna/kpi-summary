# 安全最佳实践审查报告 · 绩效KPI自动测算

审查范围：`frontend/`（原生 JS 前端）、`shared/`（无 DOM 领域核心）、`build.py`、构建产物。
审查基准：`javascript-general-web-frontend-security.md`（Vanilla Browser JS）。
审查日期：2026-11-30。

## 执行摘要

- 项目为纯前端离线工具，无后端、数据库、登录鉴权或网络 API，因此不存在服务端注入、越权、会话类风险。
- **未发现可被远程直接利用的 DOM XSS**：所有 `innerHTML` 输出点均经过 `esc()` / `escAttr()` 转义；
  无内联事件处理属性、无 `document.write`、无远程脚本、无 `javascript:` 导航。
- 主要风险集中在**第三方 xlsx 解析库版本过旧**（SheetJS 0.18.5，含已知 CVE）与**缺少 CSP 纵深防御**。
- 共 7 项发现：中危 2 项、低危 4 项、信息级 1 项；无严重/高危项。
- **SEC-001（依赖 CVE）与 SEC-005（导入限制）已修复**，详见文末「修复记录」。

| ID | 严重度 | 问题 | 状态 |
| --- | --- | --- | --- |
| SEC-001 | 中 | 内置 SheetJS 0.18.5 存在已知原型污染 / ReDoS 漏洞 | 已修复 |
| SEC-002 | 中 | 无 Content-Security-Policy，单文件内联脚本 + eval 注入 | 待处理 |
| SEC-003 | 低 | 构建产物通过间接 `eval` 执行第三方库 | 待处理 |
| SEC-004 | 低 | 归档汇总页 `postMessage` 未校验 origin/source | 待处理 |
| SEC-005 | 低 | 导入文件无大小/类型上限，可能被 zip bomb/ReDoS 拖垮页面 | 已修复 |
| SEC-006 | 低 | localStorage 保存员工姓名、部门、分数等个人信息 | 待处理 |
| SEC-007 | 信息 | 开发服务器默认绑定所有网卡，会暴露整个仓库（含源码/文档） | 待处理 |

---

## SEC-001（中，已修复）内置 SheetJS 0.18.5 存在已知漏洞

**位置**

- `frontend/src/js/vendor/xlsx.bundle.js`（压缩为单行，版本证据：文件中 `0.18.5`、`version:"0.18.5"`）
- 调用点：`shared/kpi/core.js` 的 `parseRatio` / `parseKpi` / `parseKpiAll`，
  `frontend/src/js/app.js:141`、`app.js:631`

**证据**

```js
// app.js:140-144
function addKpiFile(file, buf) {
  const model = KPI.parseKpi(buf);
  ...
}
// app.js:630-631
const buf = await readBuf(f);
const models = KPI.parseKpiAll(buf);
```

所用 `xlsx-js-style 1.2.0` 内置 SheetJS CE **0.18.5**，受以下公开漏洞影响：

- CVE-2023-30533：解析特制工作簿时原型污染，0.19.3 修复；
- CVE-2024-22363：解析特制文件时正则拒绝服务（ReDoS），0.20.2 修复。

**影响**

当用户打开他人提供的恶意 xlsx 时，可能污染 `Object.prototype`（影响页面逻辑，极端情况下可配合其他
 gadget 升级为脚本执行）或造成页面卡死。当前是本地单人工具、通常只导入内部 KPI 表，故定级中危；
若以后接收外部来源文件，应上调为高危。

**修复**

1. 将 xlsx-js-style 升级到内置 SheetJS ≥ 0.20.2 的版本（需回归导出样式，样式能力是选它的原因）；
   或改用 SheetJS 官方 0.20.3+ 并用其他方式补齐样式。
2. 升级后在 `build.py` 固定版本号并记录来源与校验值。

**缓解**

- 仅导入可信来源的 KPI 文件；不要把本工具作为公网文件转换器。
- 导入前可在隔离浏览器/临时目录使用（见 SEC-007 的启动方式）。

**误判说明**

若已确认只解析内部可信文件且不对外提供服务，风险可接受，但仍建议升级依赖。

---

## SEC-002（中）缺少 CSP，单文件内联脚本与 eval 注入削弱纵深防御

**位置**

- `frontend/index.html:1-8`（无 `<meta http-equiv="Content-Security-Policy">`）
- `build.py:26-35`（构建时生成 `eval` 注入代码）
- 构建产物 `index.html` / `绩效KPI自动测算.html`：全部脚本内联

**证据**

```python
# build.py:26-32
lib_js = ("/* xlsx-js-style 1.2.0 (base64 inline) */\n"
          "(function(){var b=\n" + b64_expr(lib) + ";\n"
          "var s=decodeURIComponent(escape(atob(b)));\n"
          "(0,eval)(s);\n})();\n")
```

**影响**

单文件交付要求脚本内联，且第三方库通过 `eval` 注入，因此无法使用 `script-src 'self'` 这类强策略；
一旦未来引入未转义输出，CSP 无法作为第二道防线。当前未发现可利用的注入点，故为中危而非高危。

**修复**

- 若通过 HTTP 提供服务：在服务器/CDN 响应头设置 CSP，至少
  `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`，
  并说明 `unsafe-inline/unsafe-eval` 是为单文件内联与库注入保留的已知例外。
- 纯离线双击场景：在 `docs/` 中记录“无 CSP”为已接受风险；不要把该产物嵌入其他站点。
- 长期方案：改为多文件构建（不内联库），即可去掉 `unsafe-eval` 并启用 `script-src 'self'`。

**误判说明**

若部署层已由网关统一注入 CSP，仓库内看不到；请在运行时用浏览器 DevTools 的 Network 响应头确认。

---

## SEC-003（低）构建产物使用间接 eval 执行第三方库

**位置**：`build.py:26-35`（xlsx、fflate 两处）

**证据**：见 SEC-002 片段；fflate 同样为 `(0,eval)(s)`。

**影响**

`eval` 本身是危险 sink。此处输入是构建时内联的、版本固定的本地库 base64，**不接受用户输入**，
因此不可直接利用；但会阻碍严格 CSP，并让“构建产物被篡改”成为供应链风险。

**修复/缓解**

- 构建时对 vendor 文件计算 SHA-256 并写入注释，发布前核对。
- vendor 目录禁止手工替换，升级走统一构建流程。
- 保持现有 `SAFE` 检查（禁止 `</script` 等）。

---

## SEC-004（低）归档汇总页 postMessage 未校验来源

**位置**：`frontend/legacy/summary.html:1488-1492`

**证据**

```js
window.addEventListener('message', ev => {
  const d = ev.data;
  if (!d || d.type !== 'kpi-summary-sync' || !Array.isArray(d.people)) return;
  applySync(d);
});
```

**影响**

旧汇总页已不被主入口加载，但文件仍可通过 `/frontend/legacy/summary.html` 访问。任意页面将其
嵌入 iframe 后都能推送伪造人员数据（无 origin/source 校验）。该页不回传数据，渲染时使用 `esc`，
影响主要是数据污染与钓鱼式展示，故为低危。

**修复**

- 首选：删除归档文件或移出 Web 根目录（例如放到 `docs/legacy/` 并禁止部署）。
- 若保留：接收端校验 `ev.origin === location.origin` 且 `ev.source === window.parent`。
- 主应用已不再使用 `postMessage`，无需其他改动。

---

## SEC-005（低，已修复）导入文件无大小/类型上限

**位置**

- `frontend/src/js/app.js:597-604`（`readBuf` 无大小检查）
- `app.js:606-618`（完成率表）、`app.js:627-640`（KPI 表，含 `parseKpiAll` 多 sheet）

**影响**

恶意或异常大的 xlsx/zip 可造成内存暴涨、解析阻塞（含 SEC-001 的 ReDoS），表现为页面卡死。
仅影响本机当前标签页，故低危。

**修复**

- 在读取前拒绝超过阈值（例如 20 MB）的文件，给出中文提示；
- 限制单工作簿 sheet 数/行数（`core.findSheet` 已有 400 行过滤，可补充显式上限）；
- 解析放入 `try/catch`（已有）并避免在解析期间重复触发。

---

## SEC-006（低）localStorage 保存员工个人信息

**位置**

- `frontend/src/js/app.js:149-150`（键名）、`app.js:250`（写入人员数据）、
  `app.js:1010`、`app.js:1035`（评定分数/签字）
- 键名定义：`shared/config/app-config.js:5-8`

**证据**

```js
localStorage.setItem(SUMMARY_KEY, JSON.stringify(store));
localStorage.setItem(EVAL_KEY, JSON.stringify({ eval: state.sumEval, event: state.sumEvent }));
```

**影响**

保存了姓名、部门、岗位、绩效分数与签字文本，属于员工个人数据；同源任意脚本或本地使用者可读取。
本项目不保存口令/令牌，故不属于“密钥泄露”，但应按个人信息对待。

**修复/缓解**

- 界面提示“数据仅存本机浏览器”，提供“清空本地数据”入口（已有清空按钮，会移除评定键）；
- 共用电脑使用后清理站点数据；
- 若未来上云，需改为服务端存储并加访问控制，不能继续放 localStorage。

---

## SEC-007（信息）开发服务器暴露整个仓库

**位置**：`README.md:41`（`py -m http.server 8000`）

**说明**

Python 的 `http.server` 默认绑定 `0.0.0.0`，同网段可访问 `frontend/`、`shared/`、`docs/`、`tests/`
及源码。本工具无鉴权，暴露源码不会直接泄露秘密，但会扩大攻击面。

**建议**

- 文档与命令改为 `py -m http.server 8000 --bind 127.0.0.1`；
- 生产/共享场景只发布单文件产物，不发布源码目录。

---

## 已具备的良好实践（无需修改）

1. **输出转义**：`esc` / `escAttr`（`app.js:22-28`）覆盖所有 `innerHTML` 拼接点：
   `app.js:275,289,324-334,438-440,542-547,559-572`；数值输出仅来自计算结果。
2. **无内联事件**：`frontend/index.html` 无 `onclick/onload/onerror` 属性，事件均用 `addEventListener`。
3. **无危险导航**：无用户可控的 `location` 赋值；`javascript:`/`data:` 未使用。
4. **第三方库自托管**：无 CDN 远程脚本，无需 SRI；库文件随仓库固定版本。
5. **无密钥**：前端代码与构建产物中无 API Key、令牌、口令。
6. **数据解析有兜底**：解析失败有 `try/catch` 与中文提示，不会把原始异常字符串注入 DOM。
7. **无后端攻击面**：无接口、无数据库、无鉴权，天然规避服务端注入/越权类问题。

## 修复记录（2026-11-30）

### SEC-001 已修复：读取与写入库分离

- 新增 `frontend/src/js/vendor/xlsx-0.20.3.full.min.js`（SheetJS 官方 0.20.3，SHA-256
  `CC015130AA8521E7F088F88898EBA949CCDCBFB38DF0BD129B44B7273C3A6F41`），**仅用于读取**。
- `frontend/src/js/xlsx-read-alias.js` 在加载 xlsx-js-style 之前保存 `window.XLSX_READ`；
  `shared/kpi/core.js` 的 `parseRatio/parseKpi/parseKpiAll/parseKpiSummaryAll` 全部改用
  `READ.read`；导出仍走 `XLSX`（xlsx-js-style），样式能力不变。
- 修复后：解析特制工作簿不再经过含 CVE 的 0.18.5 读取路径。
- 回归验证：示例数据解析正常（刘琴、3 项完成率、汇总 -7.55），控制台无错误。

### SEC-005 已修复：导入限制

- `shared/config/app-config.js` 新增 `limits.maxFileMB = 20`、`limits.maxFiles = 60`。
- `frontend/src/js/app.js` 的 `readBuf` 在读取前拒绝超限文件；`handleKpiFiles` 限制单次文件数。
- 测试新增两项断言（常量存在、限制代码生效），`node tests/verify.js` 全部通过。

## 验证方式

```bash
# 1. 确认库版本（应输出 0.18.5）
Select-String -Path frontend\src\js\vendor\xlsx.bundle.js -Pattern '0\.18\.5'

# 2. 确认无 CSP 与无内联事件
Select-String -Path frontend\index.html -Pattern 'Content-Security-Policy|onclick=|onload='

# 3. 确认归档页消息监听
Select-String -Path frontend\legacy\summary.html -Pattern "addEventListener\('message'"

# 4. 运行既有冒烟测试
node tests\verify.js
```

**限制**：CSP 等安全响应头可能由部署层注入，仓库内不可见；请在运行环境核实。本报告未做动态渗透测试，
结论基于静态审查与依赖版本比对。

## 建议修复顺序

1. SEC-001：升级/替换 xlsx 解析库（影响最大，需回归导出样式）。
2. SEC-005：加文件大小与数量上限（低成本，直接降低 DoS 面）。
3. SEC-007：文档改为仅本机绑定（一行改动）。
4. SEC-004：删除或移出归档页（减少暴露面）。
5. SEC-002/003：制定 CSP 与单文件构建的长期方案（需要构建方式调整）。
6. SEC-006：补充本地数据提示（产品/合规层面）。
