# 绩效KPI自动测算

纯前端、离线运行的静态应用：导入「指标完成率表 + 部门KPI表」→ 自动折算 → 人工修改 →
切换「汇总表」人工评定 → 导出带格式的考核表。

本项目**没有后端服务、数据库和网络 API**，数据保存在浏览器 `localStorage`。因此仓库不包含
`backend/` 目录；`shared/` 用于存放与界面无关、可在其他页面/脚本中复用的领域代码与常量。

## 目录结构

```text
project-root/
├── frontend/                     # 前端代码
│   ├── index.html                # 入口：KPI 指标明细 + 汇总表（单页切换）
│   ├── src/
│   │   ├── css/app.css           # 全部样式
│   │   └── js/
│   │       ├── app.js            # 界面逻辑：上传、渲染、编辑、汇总、导出
│   │       ├── demo.js           # 「加载示例」数据
│   │       └── vendor/           # 第三方库（读取/写入分离，见下方“依赖与安全”）
│   ├── legacy/summary.html       # 已归档的旧独立汇总页（主入口不再引用）
│   └── README.md
├── shared/                       # 前后端共享（本项目仅前端使用）
│   ├── config/app-config.js      # localStorage 键名、精度等常量
│   └── kpi/core.js               # 领域核心：解析 / 匹配 / 计分 / 导出（无 DOM）
├── tests/verify.js               # 结构 + 语法 + 构建冒烟测试
├── docs/
│   ├── architecture.md           # 架构与边界说明
│   └── refactor.md               # 本次重构说明与验证记录
├── build.py                      # 把前端与共享代码打包成单文件 HTML
├── index.html                    # 构建产物（根入口，访问 / 即打开）
├── 绩效KPI自动测算.html           # 构建产物（同名交付文件，内容与 index.html 相同）
└── README.md
```

## 访问（唯一地址）

在**项目根目录**启动静态服务：

```bash
py -m http.server 8000
```

打开 **http://127.0.0.1:8000/** 即可使用。修改 `frontend/` 源码后执行 `py build.py`，
刷新同一地址生效。也可以直接双击根目录的 `index.html`（或 `绩效KPI自动测算.html`）离线使用。

## 构建（单文件交付）

```bash
py build.py
```

生成根目录的 `index.html` 与 `绩效KPI自动测算.html`（内容相同，约 760KB），拷走即可离线使用。
构建会校验入口中的每个资源引用，缺失时直接报错，避免静默产出坏文件。

## 测试

```bash
node tests/verify.js
```

检查内容：目录与资源存在性、入口是否仍引用旧路径、共享常量可加载、JS 语法、单文件构建产物
是否完整内联。没有后端，因此不存在接口集成测试。

## 共享模块说明

| 模块 | 职责 | 依赖 |
| --- | --- | --- |
| `shared/kpi/core.js` | 完成率表/KPI 表解析、指标自动匹配、计分、带样式工作簿导出 | 仅依赖 xlsx-js-style、fflate（UMD 注入） |
| `shared/config/app-config.js` | `localStorage` 键名、小数位等常量 | 无 |

依赖方向固定为 `frontend → shared`，`shared` 不引用 `frontend`，也不操作 DOM，避免循环依赖。

本项目没有 REST/GraphQL/WebSocket 接口，故无 `api-contract/`；持久化键名保持不变：
`kpi-summary-v1`（保存人员数据）、`kpi-summary-eval-v1`（汇总评定分数与签字）。

## 算法口径

1. 经济指标：`扣分 = 分值 ×（1 − 完成率）`，完成率超过 100% 按 100% 计。
2. 其余指标：默认沿用 KPI 表已有考核得分（无则自评），手填可覆盖，可「恢复自动」。
3. 自动匹配：指标名归一化后 bigram 相似度（≥0.45 进候选），财务相关行优先匹配「公司指标」。
4. 合计：`得分 = 分值基数 + 各行加减分`。
5. 汇总加减分口径 A：取「考核得分」列合计；自评得分取源表合计行，否则 `100 + 自评扣分`。

## 依赖与安全

| 库 | 版本 | 用途 | 说明 |
| --- | --- | --- | --- |
| SheetJS | 0.20.3 | **仅读取** xlsx | 修复 CVE-2023-30533（原型污染）与 CVE-2024-22363（ReDoS）；来源 `cdn.sheetjs.com`，SHA-256 `CC015130AA8521E7F088F88898EBA949CCDCBFB38DF0BD129B44B7273C3A6F41` |
| xlsx-js-style | 1.2.0 | **仅写入**带样式工作簿 | 保留模板字体/边框/底色/对齐 |
| fflate | 0.8.2 | 解压 xlsx，读取模板原始样式 | 自托管 |

读取与写入分离：`frontend/src/js/xlsx-read-alias.js` 在加载 xlsx-js-style 前保存
`window.XLSX_READ`，`shared/kpi/core.js` 的 `parse*` 只使用 `XLSX_READ`，导出仍使用
`XLSX`，因此既消除了旧解析库的 CVE 风险，又不影响导出样式。

导入限制（`shared/config/app-config.js`）：单文件 ≤ 20 MB，一次最多 60 个 KPI 文件；
超限会拒绝解析并提示，避免恶意压缩包造成内存/解析阻塞。

## 常见问题

- **提示找不到完成率表/KPI 表**：确认工作簿含「完成率」与「关键指标 + 分值」表头。
- **完成率显示未填**：源表单元格是公式且无缓存值，读不到，可在「完成率核对」里直接补百分比。
- **打开页面空白/样式丢失**：请从项目根目录起服务，或用 `frontend/index.html` 双击打开；不要单独拷贝 `frontend/` 目录（会丢 `shared/`）。
- **导出的表格没有样式**：需使用 `py build.py` 的产物或完整仓库；第三方库已本地化，不依赖网络。
- **提示文件超过 20MB**：导入限制为单文件 20MB、一次最多 60 个文件，属预期行为。
- **汇总评定分数丢失**：评定数据存在当前浏览器；清理站点数据/换浏览器会丢失，可先导出留档。
