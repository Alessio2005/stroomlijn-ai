<#
  Gedeelde helpers voor de Stroomlijn n8n-stack scripts.
#>

$script:Runtime = 'D:\StroomlijnRuntime'
$script:InfraDir = Split-Path $PSScriptRoot -Parent
$script:PgBin  = Join-Path $script:Runtime 'pgsql\bin'
$script:PgData = Join-Path $script:Runtime 'pgdata'
$script:LogDir = Join-Path $script:Runtime 'logs'
$script:PidDir = Join-Path $script:Runtime 'run'
New-Item -ItemType Directory -Force $script:LogDir, $script:PidDir | Out-Null

function Write-Step($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Write-Ok($m)   { Write-Host "    OK: $m" -ForegroundColor Green }
function Write-Warn2($m){ Write-Host "    ! $m" -ForegroundColor Yellow }
function Write-Err2($m) { Write-Host "    X $m" -ForegroundColor Red }

<# Leest .env in en zet alles als procesomgevingsvariabele, zodat child-processen erven. #>
function Import-DotEnv {
    param([string]$Path = (Join-Path $script:InfraDir '.env'))
    if (-not (Test-Path $Path)) { throw ".env niet gevonden op $Path - draai eerst bootstrap.ps1" }
    $map = @{}
    foreach ($line in Get-Content $Path) {
        if ($line -match '^\s*#' -or $line -notmatch '=') { continue }
        $k, $v = $line -split '=', 2
        $k = $k.Trim(); $v = $v.Trim()
        if ([string]::IsNullOrWhiteSpace($k)) { continue }
        Set-Item -Path "env:$k" -Value $v
        $map[$k] = $v
    }
    return $map
}

<# Wacht tot een TCP-poort luistert. #>
function Wait-Port {
    param([int]$Port, [int]$TimeoutSec = 60, [string]$Name = "poort $Port")
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        $c = New-Object Net.Sockets.TcpClient
        try {
            $c.Connect('127.0.0.1', $Port)
            if ($c.Connected) { $c.Close(); return $true }
        } catch { } finally { $c.Dispose() }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

<# Resolve het n8n entrypoint-script (JS, zodat we node-flags kunnen meegeven). #>
function Get-N8nEntry {
    $p = Join-Path $script:Runtime 'n8n\node_modules\n8n\bin\n8n'
    if (Test-Path $p) { return $p }
    throw "n8n entrypoint niet gevonden op $p"
}

function Save-Pid([string]$Name, [int]$ProcessId) {
    Set-Content (Join-Path $script:PidDir "$Name.pid") $ProcessId -Encoding ASCII
}

function Get-SavedPid([string]$Name) {
    $f = Join-Path $script:PidDir "$Name.pid"
    if (-not (Test-Path $f)) { return $null }
    $v = (Get-Content $f -Raw).Trim()
    if ($v -match '^\d+$') { return [int]$v }
    return $null
}

function Test-ProcAlive([int]$ProcessId) {
    return $null -ne (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)
}

<# Voert psql uit tegen de lokale server met de superuser-trust van pg_ctl-owner. #>
function Invoke-Psql {
    param([string]$Database = 'postgres', [string]$Sql, [string]$User = 'postgres')
    $env:PGPASSWORD = $env:PG_SUPERPASS
    & "$script:PgBin\psql.exe" -h 127.0.0.1 -p $env:DB_POSTGRESDB_PORT -U $User -d $Database -tAc $Sql 2>&1
}
