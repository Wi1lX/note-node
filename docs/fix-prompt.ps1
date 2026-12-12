# 一键修复提示符：把 oh-my-posh 指向本地主题
# 用法：powershell -ExecutionPolicy Bypass -File fix-prompt.ps1
$ErrorActionPreference = "Stop"

$theme = Join-Path $env:USERPROFILE "omp-theme.json"
Copy-Item "D:\Code\Practice\DSH_project\note-node\docs\omp-theme.json" $theme -Force
Write-Host "主题已复制到: $theme" -ForegroundColor Green

$init = 'oh-my-posh init pwsh --config "' + $theme + '" | Invoke-Expression'

$profiles = @(
  (Join-Path $env:USERPROFILE "Documents\WindowsPowerShell\Microsoft.PowerShell_profile.ps1"),
  (Join-Path $env:USERPROFILE "Documents\PowerShell\Microsoft.PowerShell_profile.ps1")
)

foreach ($p in $profiles) {
  $d = Split-Path $p
  if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }

  if (Test-Path $p) {
    $bak = $p + ".bak-" + (Get-Date -Format "yyyyMMdd-HHmmss")
    Copy-Item $p $bak -Force
    $lines = Get-Content $p | Where-Object { $_ -notmatch "oh-my-posh init" }
    Set-Content -Path $p -Value $lines -Encoding UTF8
    Write-Host "已备份: $bak" -ForegroundColor DarkGray
  }

  Add-Content -Path $p -Value $init -Encoding UTF8
  Write-Host "已更新: $p" -ForegroundColor Green
}

Write-Host ""
Write-Host "完成。关闭所有终端窗口，重新打开一个。" -ForegroundColor Cyan
Write-Host "如果还显示 CONFIG NOT FOUND，请把这一行的输出发我：" -ForegroundColor Cyan
Write-Host ("  oh-my-posh init pwsh --config """ + $theme + """ | Invoke-Expression") -ForegroundColor DarkGray
