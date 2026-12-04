# 前端说明

## 入口

- `index.html`：单页应用入口，包含「KPI 指标明细」与「汇总表」两个视图，通过顶部按钮切换。
- 页面依赖：
  - `src/css/app.css`
  - `src/js/vendor/xlsx.bundle.js`（xlsx-js-style 1.2.0）
  - `src/js/vendor/fflate.js`（fflate 0.8.2）
  - `../shared/config/app-config.js`
  - `../shared/kpi/core.js`
  - `src/js/demo.js`
  - `src/js/app.js`

脚本加载顺序不可随意调整：第三方库 → 共享配置 → 领域核心 → 示例数据 → 界面逻辑。

## 开发

在项目根目录执行：

```bash
py -m http.server 8000
```

访问 <http://127.0.0.1:8000/frontend/index.html>。修改 `src/` 后刷新即可。

## 构建与测试

```bash
py build.py        # 生成根目录单文件：绩效KPI自动测算.html
node tests/verify.js
```

## 归档

`legacy/summary.html` 是重构前的独立汇总页（自包含、已不被入口引用），仅作历史留档。
