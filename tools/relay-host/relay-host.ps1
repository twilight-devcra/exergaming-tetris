# 공용 중계를 이 PC 에서 돌린다: relay/relay.js 를 띄워 두고, 꺼지면 다시 띄우고,
# 몇 분마다 GitHub 의 main 을 받아 relay/ 가 바뀌었으면 새 코드로 다시 띄운다.
# 다시 띄우면 방이 모두 사라지므로, 누가 방에 있는 동안은 기다렸다가 (최대 $MaxWaitHours) 다시 띄운다.
# 작업 폴더가 아니라 main 만 따라가는 깨끗한 클론에서 돌린다 (install.ps1 이 만든다).
# 바깥 주소(wss://…ts.net)는 Tailscale Funnel 이 이 포트로 넘겨 준다: tailscale funnel --bg 8787
param(
  [string]$Repo = 'C:\relay\exergaming-tetris',
  [int]$Port = 8787,
  [int]$CheckMinutes = 3,
  [double]$MaxWaitHours = 3
)

$logDir = Split-Path $Repo
$log = Join-Path $logDir 'relay-host.log'
$node = (Get-Command node -ErrorAction Stop).Source

function Write-Log([string]$text) {
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $text" | Add-Content -Path $log -Encoding UTF8
}

function Start-Relay {
  $env:PORT = "$Port"
  $env:HOST = '127.0.0.1' # 바깥(공유기·와이파이)에서는 못 들어오고, 이 PC 의 Tailscale Funnel 만 넘겨 준다
  $process = Start-Process -FilePath $node -ArgumentList 'relay/relay.js' -WorkingDirectory $Repo -NoNewWindow -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'relay.out.log') -RedirectStandardError (Join-Path $logDir 'relay.err.log')
  Write-Log "relay started (pid $($process.Id), $(git -C $Repo rev-parse --short HEAD))"
  return $process
}

function Get-LiveRooms {
  try { return (Invoke-RestMethod -Uri "http://localhost:$Port/status" -TimeoutSec 5).rooms } catch { return 0 }
}

Write-Log 'relay-host starting'
$relay = Start-Relay
$nextCheck = Get-Date
$pendingSince = $null # 새 중계 코드를 받았지만 방이 있어서 아직 다시 띄우지 않은 때

while ($true) {
  if ($relay.HasExited) {
    Write-Log "relay exited (code $($relay.ExitCode)); restarting"
    Start-Sleep -Seconds 2
    $relay = Start-Relay
  }

  if ((Get-Date) -ge $nextCheck) {
    $nextCheck = (Get-Date).AddMinutes($CheckMinutes)
    git -C $Repo fetch --quiet origin main 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0 -and (git -C $Repo rev-parse HEAD) -ne (git -C $Repo rev-parse origin/main)) {
      git -C $Repo diff --quiet HEAD origin/main -- relay/
      $relayChanged = $LASTEXITCODE -ne 0
      git -C $Repo reset --quiet --hard origin/main
      Write-Log "updated to $(git -C $Repo rev-parse --short HEAD)$(if ($relayChanged) { ' (relay changed)' })"
      if ($relayChanged -and -not $pendingSince) { $pendingSince = Get-Date }
    }
  }

  if ($pendingSince) {
    $rooms = Get-LiveRooms
    $waited = ((Get-Date) - $pendingSince).TotalHours
    if ($rooms -eq 0 -or $waited -ge $MaxWaitHours) {
      Write-Log "restarting relay for the update ($rooms live rooms)"
      Stop-Process -Id $relay.Id -Force -ErrorAction SilentlyContinue
      $relay.WaitForExit()
      $relay = Start-Relay
      $pendingSince = $null
    }
  }

  Start-Sleep -Seconds 10
}
