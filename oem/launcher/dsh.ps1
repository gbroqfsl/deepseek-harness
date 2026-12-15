# 双击入口（oem/*.cmd）背后的脚本：在后台启动或停止 DSH Web。
# 本文件必须保存为带 BOM 的 UTF-8，否则 Windows PowerShell 5.1 会把中文读成乱码。
#
#   dsh.ps1 start plain     只启动 DSH，端口 3080
#   dsh.ps1 start bidflow   带体检插件启动（经 oem/start-web.ps1），端口 5199
#   dsh.ps1 stop            停止由这里启动的全部 DSH
#
# 运行状态放在 oem/.run/：<模式>.pid 记录后台进程号，<模式>.log 是 DSH 的输出，<模式>.url 是访问地址。
param(
  [Parameter(Mandatory = $true)][ValidateSet('start', 'stop')][string]$Action,
  [ValidateSet('plain', 'bidflow')][string]$Mode = 'plain'
)
$ErrorActionPreference = 'Stop'

$Oem = Split-Path -Parent $PSScriptRoot
$Repo = Split-Path -Parent $Oem
$RunDir = Join-Path $Oem '.run'
$Ports = @{ plain = 3080; bidflow = 5199 }
$Names = @{ plain = 'DSH'; bidflow = 'DSH（带体检插件）' }
$StartTimeoutSec = 180

function Get-StatePath([string]$m, [string]$ext) { Join-Path $RunDir "$m.$ext" }

function Get-LiveProcess([string]$m) {
  $pidFile = Get-StatePath $m 'pid'
  if (-not (Test-Path $pidFile)) { return $null }
  $id = [int](Get-Content $pidFile -Raw)
  $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($null -eq $proc) { Remove-Item $pidFile -Force; return $null }
  return $proc
}

function Get-PortOwner([int]$port) {
  $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -eq $conn) { return $null }
  return Get-CimInstance Win32_Process -Filter "ProcessId = $($conn.OwningProcess)"
}

function Read-Log([string]$m) {
  $log = Get-StatePath $m 'log'
  if (-not (Test-Path $log)) { return '' }
  # DSH 会一直占着日志文件写入，用共享读的方式打开。
  $stream = [System.IO.File]::Open($log, 'Open', 'Read', 'ReadWrite')
  try { return (New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)).ReadToEnd() }
  finally { $stream.Dispose() }
}

function Start-Dsh([string]$m) {
  $name = $Names[$m]
  $port = $Ports[$m]
  New-Item -ItemType Directory -Force $RunDir | Out-Null

  if (Get-LiveProcess $m) {
    $url = Get-Content (Get-StatePath $m 'url') -Raw -ErrorAction SilentlyContinue
    if ($url) {
      Write-Host "$name 已经在运行，直接打开浏览器。"
      Start-Process $url.Trim()
      return
    }
    throw "$name 已有进程在启动中，请稍后再试；如果一直不行，先双击「停止DSH」。"
  }

  $owner = Get-PortOwner $port
  if ($owner) {
    throw "端口 $port 已被其他程序占用（进程 $($owner.ProcessId)：$($owner.Name)）。如果是之前手动启动的 DSH，先把那个窗口关掉。"
  }
  if (-not (Test-Path (Join-Path $Repo 'node_modules'))) {
    throw "还没有安装依赖：需要先在仓库根目录执行 pnpm install 和 pnpm run build。"
  }

  $log = Get-StatePath $m 'log'
  Remove-Item (Get-StatePath $m 'url') -Force -ErrorAction SilentlyContinue
  if ($m -eq 'plain') {
    $inner = "node --import tsx/esm apps/cli/src/bin.ts web --port $port --no-open"
  } else {
    $inner = "powershell -NoProfile -ExecutionPolicy Bypass -File oem\start-web.ps1 -Port $port"
  }
  # 由 cmd 负责把输出写进日志，窗口隐藏。
  # 经 WMI 创建进程，DSH 不挂在启动它的程序下面：关掉双击打开的窗口不会连带关掉它；
  # 从别的程序（例如 Claude 桌面应用）里启动时，也不会进入那个程序的作业对象，
  # 那个程序退出或更新时不会把 DSH 一起结束。2026-12-16 就因此被 Claude 更新连带关掉过一次。
  # 注意：这样启动的进程拿不到当前窗口里临时设置的环境变量，只有系统和用户级的环境变量。
  $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
  $created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine = "`"$env:ComSpec`" /d /s /c `"$inner > `"$log`" 2>&1`""
    CurrentDirectory = $Repo
    ProcessStartupInformation = $startup
  }
  if ($created.ReturnValue -ne 0) { throw "无法创建 DSH 进程（Win32_Process.Create 返回 $($created.ReturnValue)）。" }
  $proc = Get-Process -Id $created.ProcessId
  Set-Content -Path (Get-StatePath $m 'pid') -Value $proc.Id -Encoding ASCII

  Write-Host "正在启动 $name（端口 $port），一般需要 10 到 60 秒……"
  $deadline = (Get-Date).AddSeconds($StartTimeoutSec)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $text = Read-Log $m
    $match = [regex]::Match($text, 'dsh web: (https?://\S+)')
    if ($match.Success) {
      $url = $match.Groups[1].Value
      Set-Content -Path (Get-StatePath $m 'url') -Value $url -Encoding ASCII
      Write-Host "$name 已启动：$url"
      Start-Process $url
      return
    }
    if ($proc.HasExited) {
      Remove-Item (Get-StatePath $m 'pid') -Force -ErrorAction SilentlyContinue
      $tail = ($text -split "`r?`n" | Where-Object { $_ } | Select-Object -Last 15) -join "`n"
      $hint = ''
      if ($text -match 'client bundle not found') { $hint = "`n提示：需要先在仓库根目录执行 pnpm run build。" }
      throw "$name 启动失败，日志最后几行：`n$tail$hint`n完整日志：$log"
    }
  }
  throw "$name 在 $StartTimeoutSec 秒内没有启动完成。可以看日志 $log，或先双击「停止DSH」再重试。"
}

function Stop-Dsh {
  $stopped = 0
  foreach ($m in @('plain', 'bidflow')) {
    $proc = Get-LiveProcess $m
    if ($proc) {
      # /T 连同 DSH 启动的子进程（终端、MCP 服务等）一起结束。
      & taskkill.exe /PID $proc.Id /T /F | Out-Null
      Write-Host "已停止 $($Names[$m])（进程 $($proc.Id)）。"
      $stopped++
    }
    Remove-Item (Get-StatePath $m 'pid'), (Get-StatePath $m 'url') -Force -ErrorAction SilentlyContinue

    # 兜底：端口仍被本仓库的 dsh web 占着（例如 .pid 丢了），也一并停掉。不碰其他程序。
    $owner = Get-PortOwner $Ports[$m]
    if ($owner -and $owner.CommandLine -match 'apps[\\/]cli[\\/]src[\\/]bin\.ts' -and $owner.CommandLine -match '\bweb\b') {
      & taskkill.exe /PID $owner.ProcessId /T /F | Out-Null
      Write-Host "已停止占用端口 $($Ports[$m]) 的 DSH（进程 $($owner.ProcessId)）。"
      $stopped++
    }
  }
  if ($stopped -eq 0) { Write-Host '没有正在运行的 DSH。' }
}

try {
  if ($Action -eq 'start') { Start-Dsh $Mode } else { Stop-Dsh }
  exit 0
} catch {
  Write-Host ''
  Write-Host $_.Exception.Message -ForegroundColor Red
  exit 1
}
