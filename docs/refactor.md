# 重构说明（前端单侧）

## 1. 背景与结论

原项目为扁平结构：`index.html`、`css/`、`js/`、`summary.html`、`build.py` 全部混在根目录。
经排查，项目是**纯前端静态应用**：无后端服务、无数据库、无 REST/GraphQL/WebSocket 接口，
数据存 `localStorage`。因此本次重构不创建 `backend/`，也不虚构 API 层，只做前端与共享层的
结构整理。

## 2. 目录变化

| 重构前 | 重构后 |
| --- | --- |
| `index.html` | `frontend/index.html` |
| `css/app.css` | `frontend/src/css/app.css` |
| `js/app.js`、`js/demo.js` | `frontend/src/js/` |
| `js/vendor/*` | `frontend/src/js/vendor/*` |
| `js/core.js` | `shared/kpi/core.js` |
| `summary.html` | `frontend/legacy/summary.html`（归档，不再构建） |
| `绩效KPI汇总表.html` | 删除（旧汇总页已并入主页面） |
| — | `shared/config/app-config.js`、`tests/verify.js`、`docs/` |

`build.py` 更新为新路径，只产出一个 `绩效KPI自动测算.html`，并对外链引用做存在性校验。

## 3. 解决的耦合问题

1. **界面与算法耦合**：`core.js` 不再与界面文件同目录，明确为无 DOM 的共享领域模块。
2. **重复的存储键字面量**：`kpi-summary-eval-v1` 原先散落在 3 处，现统一到
   `shared/config/app-config.js`，由 `app.js` 读取。
3. **双入口/残留引用**：主入口不再引用 `summary.html`，旧汇总页归档；构建不再生成第二个产物。
4. **构建路径硬编码**：构建脚本改为按目录常量取文件，缺引用直接报错。

## 4. 未改变的部分（兼容性）

- 业务功能与交互流程不变：导入 → 测算 → 编辑 → 汇总 → 导出。
- 计算口径与 Excel 导出格式不变。
- `localStorage` 键名不变，已有浏览器数据可继续使用。
- 单文件产物的文件名与使用方式不变（双击运行、离线可用）。

## 5. 验证

| 项目 | 命令 | 结果 |
| --- | --- | --- |
| 结构与语法 | `node tests/verify.js` | 通过 |
| 单文件构建 | `py build.py` | 生成 `绩效KPI自动测算.html` |
| 浏览器功能 | 加载示例 → 汇总表 → 编辑评定 → 切回 | 通过 |

无后端，因此无后端启动/接口测试；原项目也没有自动化测试，本次补充了构建与结构冒烟测试。

## 6. 剩余风险

- 仍是浏览器端应用，数据只在当前浏览器；清缓存会丢失评定分数（可导出留档）。
- 第三方库以 base64 内联，产物约 760KB，属既有设计，未改动。
- `frontend/legacy/summary.html` 为历史文件，不再维护，若后续确认无用可删除。
- 若未来新增后端，需新建 `backend/` 并把 `shared/` 提升为真正的跨端共享层（当前仅前端使用）。

## 7. 维护建议

1. 新增页面/脚本放入 `frontend/src/`，并在 `index.html` 中按“库 → 配置 → 核心 → 界面”排序。
2. 纯计算、解析、导出逻辑放 `shared/kpi/`，禁止在其中操作 DOM。
3. 新增存储键统一写入 `shared/config/app-config.js`。
4. 改动后依次执行 `node tests/verify.js` 与 `py build.py`，再刷新页面做一次手工冒烟。
