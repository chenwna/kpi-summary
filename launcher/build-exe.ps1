﻿$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "未找到 csc.exe，请确认系统安装了 .NET Framework 4.x" }
if (-not (Test-Path (Join-Path $root "index.html"))) { throw "缺少 index.html，请先运行 py build.py" }

$out = Join-Path $root "绩效KPI自动测算.exe"
& $csc /nologo /optimize+ /target:winexe "/out:$out" `
  /r:System.dll /r:System.Core.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll `
  "/resource:$(Join-Path $root 'index.html'),AppHtml" `
  "/win32icon:$(Join-Path $PSScriptRoot 'app.ico')" `
  (Join-Path $PSScriptRoot "KpiLauncher.cs")

if ($LASTEXITCODE -ne 0) { throw "编译失败" }
Write-Host "已生成 $out"
