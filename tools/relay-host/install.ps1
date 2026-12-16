# 이 PC 를 공용 중계로 만든다 (관리자 PowerShell 에서 한 번):
#   1. main 만 따라가는 클론을 $Repo 에 만든다
#   2. 부팅하면 (로그인하지 않아도) relay-host.ps1 을 돌리는 예약 작업 'exergaming relay' 를 등록하고 바로 시작한다
# Tailscale Funnel 은 따로 한 번: tailscale funnel --bg 8787  (Tailscale 서비스가 기억하고 부팅 때 다시 연다)
# 지우기: Unregister-ScheduledTask -TaskName 'exergaming relay'
param(
  [string]$Repo = 'C:\relay\exergaming-tetris',
  [string]$Remote = 'https://github.com/twilight-devcra/exergaming-tetris.git'
)
$ErrorActionPreference = 'Stop'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw '관리자 PowerShell 에서 실행해 주세요 (로그인하지 않아도 도는 작업을 등록하려면 필요합니다).' }

if (-not (Test-Path (Join-Path $Repo '.git'))) {
  New-Item -ItemType Directory -Force (Split-Path $Repo) | Out-Null
  git clone --quiet --branch main $Remote $Repo
}

$script = Join-Path $Repo 'tools\relay-host\relay-host.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Repo `"$Repo`"" -WorkingDirectory $Repo
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
# 시간 제한 없음, 전원 어댑터가 빠져도 계속, 죽으면 1분 뒤 다시 (최대 999번)
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -RestartInterval (New-TimeSpan -Minutes 1) -RestartCount 999 -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'exergaming relay' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName 'exergaming relay'
Write-Host "등록했습니다. 기록: $(Split-Path $Repo)\relay-host.log"
