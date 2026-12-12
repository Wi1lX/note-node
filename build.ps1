# 一键「编译 + 更新程序」，不会碰数据
# 用法：右键 → 用 PowerShell 运行
$ErrorActionPreference = "Stop"

$env:RUSTUP_HOME = "D:\DevTools\rust\up"
$env:CARGO_HOME  = "D:\DevTools\rust\cargo"
$env:PATH = "D:\DevTools\mingw64\bin;D:\DevTools\rust\cargo\bin;$env:PATH"

$src  = "D:\Code\Practice\DSH_project\note-node\desktop\src-tauri"
$rel  = Join-Path $src "target\release"
$app  = "D:\Code\Practice\DSH_project\note-node\App"

Write-Host "编译中…" -ForegroundColor Cyan
Push-Location $src
& cargo build --release
if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Host "编译失败，未更新程序" -ForegroundColor Red; exit 1 }
Pop-Location

Write-Host "复制程序到 App…" -ForegroundColor Cyan
Copy-Item (Join-Path $rel "node-note.exe") -Destination $app -Force
if (Test-Path (Join-Path $rel "WebView2Loader.dll")) { Copy-Item (Join-Path $rel "WebView2Loader.dll") -Destination $app -Force }

Write-Host "完成。数据未动，仍在 $app\NodeNotesData" -ForegroundColor Green
