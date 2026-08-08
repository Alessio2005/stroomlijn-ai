<#
  Stroomlijn AI - stopt de n8n-stack netjes af.
  Omgekeerde volgorde: workers -> main -> Redis -> PostgreSQL.

  Gebruik: pwsh -File stop-stack.ps1 [-KeepData]
#>
[CmdletBinding()]
param([switch]$KeepData)

$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'lib.ps1')

$cfg = Import-DotEnv

function Stop-ByPid([string]$Name) {
    $processId = Get-SavedPid $Name
    if (-not $processId) { Write-Warn2 "$Name : geen pid-bestand"; return }
    if (-not (Test-ProcAlive $processId)) { Write-Warn2 "$Name : pid $processId draait niet meer"; return }
    Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $PidDir "$Name.pid") -Force -ErrorAction SilentlyContinue
    Write-Ok "$Name gestopt (pid $processId)"
}

Write-Step 'Webhook-processen stoppen'
Get-ChildItem $PidDir -Filter 'n8n-webhook-*.pid' -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-ByPid ([IO.Path]::GetFileNameWithoutExtension($_.Name))
}

Write-Step 'Workers stoppen'
Get-ChildItem $PidDir -Filter 'n8n-worker-*.pid' -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-ByPid ([IO.Path]::GetFileNameWithoutExtension($_.Name))
}

Write-Step 'n8n main stoppen'
Stop-ByPid 'n8n-main'

Write-Step 'Redis stoppen'
$redisCli = Join-Path $Runtime 'redis\redis-cli.exe'
if (Test-Path $redisCli) {
    & $redisCli -h 127.0.0.1 -p $cfg['QUEUE_BULL_REDIS_PORT'] SHUTDOWN NOSAVE 2>&1 | Out-Null
}
Stop-ByPid 'redis'

Write-Step 'PostgreSQL stoppen'
& "$PgBin\pg_ctl.exe" -D $PgData -m fast -w -t 60 stop 2>&1 | Out-String | Write-Host

Write-Host ''
Write-Host 'Stack gestopt.' -ForegroundColor Green
