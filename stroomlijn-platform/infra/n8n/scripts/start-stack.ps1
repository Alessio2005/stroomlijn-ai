<#
  Stroomlijn AI - start de volledige n8n-stack (queue mode).

  Volgorde: PostgreSQL -> database/rol -> Redis -> n8n main -> n8n worker(s)

  Gebruik:
    pwsh -File start-stack.ps1                    # 2 workers, standaard limieten
    pwsh -File start-stack.ps1 -Workers 4         # meer workers
    pwsh -File start-stack.ps1 -WorkerConcurrency 20 -MainHeapMB 1536
#>
[CmdletBinding()]
param(
    [int]$Workers = 2,
    [int]$WorkerConcurrency = 10,
    [int]$MainHeapMB = 1024,
    [int]$WorkerHeapMB = 768,
    # Aparte webhook-processen. Het main-proces is single-threaded; onder
    # webhookload zit zijn event loop vol op één core (gemeten: ~75 rps
    # plafond). Webhook-processen nemen de ingress over en schalen horizontaal.
    [int]$WebhookProcessors = 0,
    [int]$WebhookHeapMB = 768
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib.ps1')

$cfg = Import-DotEnv
$entry = Get-N8nEntry

# ------------------------------------------------------------ 1. PostgreSQL
Write-Step 'PostgreSQL starten'
$pgRunning = Wait-Port -Port ([int]$cfg['DB_POSTGRESDB_PORT']) -TimeoutSec 1
if ($pgRunning) {
    Write-Ok "draait al op poort $($cfg['DB_POSTGRESDB_PORT'])"
} else {
    # pg_ctl laat de postmaster zijn stdout/stderr erven. Zowel een pipeline
    # (`| Out-Null`) als `Start-Process -Wait` met redirects blijft daardoor
    # oneindig wachten tot die handles sluiten - en dat doet de postmaster nooit.
    # Dus: geen -Wait, geen redirects. pg_ctl schrijft zelf naar -l, en de
    # Wait-Port hieronder bepaalt of de server echt bereikbaar is.
    Start-Process -FilePath "$PgBin\pg_ctl.exe" `
        -ArgumentList '-D', "`"$PgData`"", '-l', "`"$(Join-Path $LogDir 'postgres.log')`"", '-w', '-t', '60', 'start' `
        -WindowStyle Hidden | Out-Null
    if (-not (Wait-Port -Port ([int]$cfg['DB_POSTGRESDB_PORT']) -TimeoutSec 90)) {
        Write-Err2 'PostgreSQL start niet - zie logs\postgres.log'
        Get-Content (Join-Path $LogDir 'postgres.log') -Tail 20
        throw 'PostgreSQL start mislukt'
    }
    Write-Ok "gestart op poort $($cfg['DB_POSTGRESDB_PORT'])"
}

# De postmaster opent zijn poort voordat de crash-recovery klaar is. Wie dan al
# verbindt krijgt "FATAL: the database system is starting up" - en omdat een
# mislukte SELECT een lege string oplevert, concludeerden de controles hieronder
# vroeger dat rol en database niet bestonden. pg_isready is de enige melding die
# echt zegt: je mag nu queryen.
$pgReady = $false
$readyDeadline = (Get-Date).AddSeconds(120)
while ((Get-Date) -lt $readyDeadline) {
    & "$PgBin\pg_isready.exe" -h 127.0.0.1 -p $cfg['DB_POSTGRESDB_PORT'] -q
    if ($LASTEXITCODE -eq 0) { $pgReady = $true; break }
    Start-Sleep -Milliseconds 500
}
if (-not $pgReady) {
    Write-Err2 'PostgreSQL accepteert geen verbindingen - zie logs\postgres.log'
    Get-Content (Join-Path $LogDir 'postgres.log') -Tail 20
    throw 'PostgreSQL werd niet gereed'
}
Write-Ok 'accepteert verbindingen'

# ------------------------------------------------------------ 2. Rol + database
Write-Step 'Database en rol controleren'
$env:PGPASSWORD = $cfg['PG_SUPERPASS']
$psql = "$PgBin\psql.exe"
$pgArgs = @('-h', '127.0.0.1', '-p', $cfg['DB_POSTGRESDB_PORT'], '-U', 'postgres', '-d', 'postgres', '-tAc')

<# Voert SQL uit en stopt bij een fout, in plaats van hem in Out-Null te laten verdwijnen. #>
function Invoke-SuperSql([string]$Sql, [string]$What) {
    $output = & $psql @pgArgs $Sql 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Err2 "$What mislukte: $($output -join ' ')"
        throw "$What mislukte"
    }
    return ($output -join '').Trim()
}

$roleExists = Invoke-SuperSql "SELECT 1 FROM pg_roles WHERE rolname='$($cfg['DB_POSTGRESDB_USER'])'" 'rolcontrole'
if ($roleExists -ne '1') {
    Invoke-SuperSql "CREATE ROLE $($cfg['DB_POSTGRESDB_USER']) LOGIN PASSWORD '$($cfg['DB_POSTGRESDB_PASSWORD'])'" 'rol aanmaken' | Out-Null
    Write-Ok "rol '$($cfg['DB_POSTGRESDB_USER'])' aangemaakt"
} else { Write-Ok "rol '$($cfg['DB_POSTGRESDB_USER'])' bestaat" }

$dbExists = Invoke-SuperSql "SELECT 1 FROM pg_database WHERE datname='$($cfg['DB_POSTGRESDB_DATABASE'])'" 'databasecontrole'
if ($dbExists -ne '1') {
    Invoke-SuperSql "CREATE DATABASE $($cfg['DB_POSTGRESDB_DATABASE']) OWNER $($cfg['DB_POSTGRESDB_USER']) ENCODING 'UTF8'" 'database aanmaken' | Out-Null
    Write-Ok "database '$($cfg['DB_POSTGRESDB_DATABASE'])' aangemaakt"
} else { Write-Ok "database '$($cfg['DB_POSTGRESDB_DATABASE'])' bestaat" }

# n8n draait migraties zelf; het heeft rechten nodig op het schema
& $psql @('-h','127.0.0.1','-p',$cfg['DB_POSTGRESDB_PORT'],'-U','postgres','-d',$cfg['DB_POSTGRESDB_DATABASE'],'-tAc') `
    "GRANT ALL ON SCHEMA public TO $($cfg['DB_POSTGRESDB_USER'])" | Out-Null

# ------------------------------------------------------------ 3. Redis
Write-Step 'Redis starten'
if (Wait-Port -Port ([int]$cfg['QUEUE_BULL_REDIS_PORT']) -TimeoutSec 1) {
    Write-Ok "draait al op poort $($cfg['QUEUE_BULL_REDIS_PORT'])"
} else {
    # Relatieve confignaam + working directory: de cygwin-build kan een
    # Windows-pad op de commandline niet resolven.
    $p = Start-Process -FilePath (Join-Path $Runtime 'redis\redis-server.exe') `
        -ArgumentList 'stroomlijn-redis.conf' `
        -WorkingDirectory (Join-Path $Runtime 'redis') `
        -WindowStyle Hidden -PassThru
    Save-Pid 'redis' $p.Id
    if (-not (Wait-Port -Port ([int]$cfg['QUEUE_BULL_REDIS_PORT']) -TimeoutSec 30)) {
        throw 'Redis start mislukt - zie logs\redis.log'
    }
    Write-Ok "gestart op poort $($cfg['QUEUE_BULL_REDIS_PORT']) (pid $($p.Id))"
}

# ------------------------------------------------------------ 4. n8n main
Write-Step 'n8n main starten'
if (Wait-Port -Port ([int]$cfg['N8N_PORT']) -TimeoutSec 1) {
    Write-Ok "draait al op poort $($cfg['N8N_PORT'])"
} else {
    $mainOut = Join-Path $LogDir 'n8n-main.out.log'
    $mainErr = Join-Path $LogDir 'n8n-main.err.log'
    $p = Start-Process -FilePath 'node' `
        -ArgumentList "--max-old-space-size=$MainHeapMB", "`"$entry`"", 'start' `
        -WorkingDirectory (Join-Path $Runtime 'n8n') `
        -RedirectStandardOutput $mainOut -RedirectStandardError $mainErr `
        -WindowStyle Hidden -PassThru
    Save-Pid 'n8n-main' $p.Id
    Write-Ok "proces gestart (pid $($p.Id), heap ${MainHeapMB}MB) - wachten op migraties..."
    # Ruim bemeten: de eerste start laadt ~1,5 GB modules en draait alle migraties.
    # Op Windows met realtime-virusscanning duurde dat gemeten 255 s.
    if (-not (Wait-Port -Port ([int]$cfg['N8N_PORT']) -TimeoutSec 600)) {
        Write-Err2 'n8n main luistert niet binnen 240s'
        Get-Content $mainErr -Tail 30 -ErrorAction SilentlyContinue
        Get-Content $mainOut -Tail 30 -ErrorAction SilentlyContinue
        throw 'n8n main start mislukt'
    }
    Write-Ok "luistert op http://localhost:$($cfg['N8N_PORT'])"
}

# Workers mogen pas starten als de migraties klaar zijn, anders vechten ze om
# hetzelfde schema. /healthz/readiness wordt pas 200 zodra de DB bruikbaar is.
Write-Step 'Wachten tot de database klaar is (readiness)'
$readyDeadline = (Get-Date).AddSeconds(300)
$ready = $false
while ((Get-Date) -lt $readyDeadline) {
    try {
        $rc = (Invoke-WebRequest "http://127.0.0.1:$($cfg['N8N_PORT'])/healthz/readiness" -TimeoutSec 5 -UseBasicParsing).StatusCode
        if ($rc -eq 200) { $ready = $true; break }
    } catch { }
    Start-Sleep -Seconds 3
}
if (-not $ready) { throw 'database werd niet ready binnen 300s' }
Write-Ok 'database ready'

# ------------------------------------------------------------ 5. Workers
Write-Step "n8n worker(s) starten (aantal=$Workers, concurrency=$WorkerConcurrency)"
for ($i = 1; $i -le $Workers; $i++) {
    $existing = Get-SavedPid "n8n-worker-$i"
    if ($existing -and (Test-ProcAlive $existing)) {
        Write-Ok "worker $i draait al (pid $existing)"
        continue
    }
    # Elke worker heeft twee eigen poorten nodig:
    #  - health-check (anders botsen de workers onderling)
    #  - task-runner broker: elk n8n-proces start er zelf een, dus main's 5679
    #    is bezet. Zonder dit sterft worker 2 met "port 5679 is already in use".
    $env:QUEUE_HEALTH_CHECK_PORT   = [string](([int]$cfg['QUEUE_HEALTH_CHECK_PORT']) + $i - 1)
    $env:N8N_RUNNERS_BROKER_PORT   = [string](5690 + $i - 1)
    $p = Start-Process -FilePath 'node' `
        -ArgumentList "--max-old-space-size=$WorkerHeapMB", "`"$entry`"", 'worker', "--concurrency=$WorkerConcurrency" `
        -WorkingDirectory (Join-Path $Runtime 'n8n') `
        -RedirectStandardOutput (Join-Path $LogDir "n8n-worker-$i.out.log") `
        -RedirectStandardError  (Join-Path $LogDir "n8n-worker-$i.err.log") `
        -WindowStyle Hidden -PassThru
    Save-Pid "n8n-worker-$i" $p.Id
    Write-Ok "worker $i gestart (pid $($p.Id), health $($env:QUEUE_HEALTH_CHECK_PORT), broker $($env:N8N_RUNNERS_BROKER_PORT), heap ${WorkerHeapMB}MB)"
    Start-Sleep -Seconds 2
}

# ------------------------------------------------------------ 6. Webhook-processen
if ($WebhookProcessors -gt 0) {
    Write-Step "n8n webhook-proces(sen) starten (aantal=$WebhookProcessors)"
    for ($i = 1; $i -le $WebhookProcessors; $i++) {
        $existing = Get-SavedPid "n8n-webhook-$i"
        if ($existing -and (Test-ProcAlive $existing)) {
            Write-Ok "webhook-proces $i draait al (pid $existing)"
            continue
        }
        $whPort = 5688 + $i - 1
        $env:N8N_PORT                = [string]$whPort
        $env:N8N_RUNNERS_BROKER_PORT = [string](5700 + $i - 1)
        $env:QUEUE_HEALTH_CHECK_PORT = [string](5710 + $i - 1)
        $p = Start-Process -FilePath 'node' `
            -ArgumentList "--max-old-space-size=$WebhookHeapMB", "`"$entry`"", 'webhook' `
            -WorkingDirectory (Join-Path $Runtime 'n8n') `
            -RedirectStandardOutput (Join-Path $LogDir "n8n-webhook-$i.out.log") `
            -RedirectStandardError  (Join-Path $LogDir "n8n-webhook-$i.err.log") `
            -WindowStyle Hidden -PassThru
        Save-Pid "n8n-webhook-$i" $p.Id
        Write-Ok "webhook-proces $i gestart (pid $($p.Id), poort $whPort, broker $($env:N8N_RUNNERS_BROKER_PORT))"
        Start-Sleep -Seconds 2
    }
    # herstel voor de samenvatting hieronder
    $env:N8N_PORT = $cfg['N8N_PORT']
}

Write-Host ''
Write-Host "Stack draait:" -ForegroundColor Green
if ($WebhookProcessors -gt 0) {
    Write-Host "  Webhooks   : $((1..$WebhookProcessors | ForEach-Object { "http://localhost:$(5688 + $_ - 1)" }) -join ', ')"
}
Write-Host "  Editor/API : http://localhost:$($cfg['N8N_PORT'])"
Write-Host "  Metrics    : http://localhost:$($cfg['N8N_PORT'])/metrics"
Write-Host "  PostgreSQL : 127.0.0.1:$($cfg['DB_POSTGRESDB_PORT'])  db=$($cfg['DB_POSTGRESDB_DATABASE'])"
Write-Host "  Redis      : 127.0.0.1:$($cfg['QUEUE_BULL_REDIS_PORT'])  prefix=$($cfg['QUEUE_BULL_PREFIX'])"
Write-Host "  Logs       : $LogDir"
