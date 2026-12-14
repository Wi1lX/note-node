# 一键「编译 + 更新程序」，不会碰数据
# 用法：双击 build.cmd（推荐），或在本目录运行 build.ps1
$ErrorActionPreference = "Stop"

$env:RUSTUP_HOME = "D:\DevTools\rust\up"
$env:CARGO_HOME  = "D:\DevTools\rust\cargo"
$env:PATH = "D:\DevTools\mingw64\bin;D:\DevTools\rust\cargo\bin;$env:PATH"

$src = "D:\Code\Practice\DSH_project\note-node\desktop\src-tauri"
$rel = Join-Path $src "target\x86_64-pc-windows-gnu\release"
$app = "D:\Code\Practice\DSH_project\note-node\App"

Write-Host "编译中…" -ForegroundColor Cyan
Push-Location $src
& cargo +stable-x86_64-pc-windows-gnu build --release --target x86_64-pc-windows-gnu
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) {
  Write-Host "编译失败，未更新程序" -ForegroundColor Red
  exit 1
}

Write-Host "复制程序到 App…" -ForegroundColor Cyan
try {
  Copy-Item (Join-Path $rel "node-note.exe") -Destination $app -Force -ErrorAction Stop
  if (Test-Path (Join-Path $rel "WebView2Loader.dll")) {
    Copy-Item (Join-Path $rel "WebView2Loader.dll") -Destination $app -Force -ErrorAction Stop
  }
} catch {
  Write-Host "复制失败：程序可能还在运行。" -ForegroundColor Red
  Write-Host "请先关闭 node-note.exe（包括托盘/任务栏里的窗口）再试一次。" -ForegroundColor Yellow
  Write-Host $_.Exception.Message -ForegroundColor DarkGray
  exit 1
}

Write-Host "完成。数据未动，仍在 $app\NodeNotesData" -ForegroundColor Green
