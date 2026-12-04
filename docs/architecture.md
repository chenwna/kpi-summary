# 架构说明

## 1. 技术栈与边界

| 层 | 技术 | 位置 |
| --- | --- | --- |
| 前端界面 | 原生 HTML / CSS / JavaScript（无框架、无打包器） | `frontend/` |
| 共享领域层 | UMD JavaScript（无 DOM、无网络） | `shared/` |
| 构建 | Python 3（`build.py`） | 根目录 |
| 后端 / 数据库 / API | **无** | — |

数据流：

```text
用户导入 xlsx
   ↓  (File API)
frontend/src/js/app.js
   ↓  parse / compute / buildWorkbook
shared/kpi/core.js
   ↓
表格渲染 + 汇总视图 + localStorage（kpi-summary-v1 / kpi-summary-eval-v1）
   ↓
导出 xlsx（xlsx-js-style，浏览器端生成）
```

## 2. 模块职责

### frontend

- `index.html`：唯一入口，声明脚本与样式引用；包含视图切换与两个视图的骨架。
- `src/js/app.js`：状态管理（`state`）、文件导入、完成率匹配、表格编辑、汇总表渲染与持久化、
  导出触发、视图切换。只依赖 `window.KPI` 与 `window.KPI_CONFIG`。
- `src/js/demo.js`：示例数据（base64），不被业务逻辑直接依赖。
- `src/js/vendor/`：第三方库，保持原样，不修改。
- `src/css/app.css`：全部样式。
- `legacy/summary.html`：重构前的独立汇总页，已归档，不参与构建。

### shared

- `kpi/core.js`：纯领域逻辑，输入 ArrayBuffer/model，输出 model/result/workbook；不做 DOM 操作，
  不访问 localStorage。浏览器挂 `window.KPI`，Node 可 `require`。
  读取使用 `window.XLSX_READ`（SheetJS 0.20.3，修复解析类 CVE），写入使用 `window.XLSX`
  （xlsx-js-style，保留导出样式）。
- `config/app-config.js`：跨页面共享常量（存储键名、精度）。前端通过 `window.KPI_CONFIG` 读取。

## 3. 依赖规则

1. `frontend → shared` 单向依赖。
2. `shared` 不引用 `frontend`、不读取 DOM、不写 localStorage。
3. 第三方库只被 `shared/kpi/core.js` 使用，界面层不直接调用 XLSX。
4. 共享模块之间无循环依赖（config 无依赖，core 不依赖 config）。

## 4. 契约与持久化

项目没有后端接口，因此没有 REST/GraphQL 契约需要保持。需要保持不变的“契约”是浏览器存储：

| 键 | 内容 | 维护位置 |
| --- | --- | --- |
| `kpi-summary-v1` | 已保存人员原始数据（供旧汇总页/兼容使用） | `shared/config/app-config.js` |
| `kpi-summary-eval-v1` | 汇总评定分数、签字、事件文本覆盖 | 同上 |

键名在此次重构中未变，已有浏览器数据可继续读取。

## 5. 构建

`build.py` 读取 `frontend/index.html`，将 CSS、共享配置、核心算法、示例、界面脚本以及
base64 内联的第三方库按顺序注入，产出单文件 `绩效KPI自动测算.html`，并同时写入根目录
`index.html`（内容相同），因此访问 `http://127.0.0.1:8000/` 即为唯一入口。构建对每个引用做
存在性校验，缺一即失败。
