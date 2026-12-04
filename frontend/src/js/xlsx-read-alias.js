/* 解析库别名：SheetJS 0.20.3（修复 CVE-2023-30533 / CVE-2024-22363）仅用于读取 xlsx。
   必须在本文件之前加载 SheetJS，之后加载 xlsx-js-style；写入仍用后者以保留单元格样式。 */
window.XLSX_READ = window.XLSX;
