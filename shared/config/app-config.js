/* 前后端共享配置占位：本项目无后端，仅前端使用；纯常量，无 DOM 依赖 */
(function (root) {
  root.KPI_CONFIG = {
    storage: {
      summary: "kpi-summary-v1",
      eval: "kpi-summary-eval-v1"
    },
    limits: {
      maxFileMB: 20,
      maxFiles: 60
    },
    decimals: 2
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
