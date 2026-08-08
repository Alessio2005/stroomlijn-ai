<#
  Stroomlijn AI - stresstest en performance-meting van de n8n-stack (Fase 4)

  Draait oplopende concurrency-niveaus tegen een productie-webhook en meet:
    - doorvoer (rps) en latency-percentielen        (loadgen.mjs)
    - CPU en RSS per proces (main/workers/pg/redis) (bemonstering per 2s)
    - Node.js event-loop lag                        (/metrics)
    - queue-diepte in Redis                         (BullMQ keys)
    - of alle executies compleet en foutloos landen (PostgreSQL)

  Gebruik:
    pwsh -File stress-test.ps1
    pwsh -File stress-test.ps1 -Levels 10,50,150 -DurationSec 45
#>
[CmdletBinding()]
param(
    # String, geen int[]: met `pwsh -File` worden argumenten als losse strings
    # doorgegeven en wordt "10,25,50,100" anders stilzwijgend "102550100".
    [string]$Levels = '10,25,50,100',
    [int]$DurationSec = 30,
    [int]$WarmupSec = 5,
    # Komma-gescheiden basis-URLs waar de load naartoe gaat. Standaard het
    # main-proces; geef de webhook-processen op om ingress te spreiden,
    # bv. "http://localhost:5688,http://localhost:5689".
    [string]$TargetBaseUrls = '',
    [switch]$KeepWorkflow
)

$ErrorActionPreference = 'Stop'

$LevelList = @($Levels -split '[,\s]+' | Where-Object { $_ } | ForEach-Object {
    $n = 0
    if (-not [int]::TryParse($_, [ref]$n) -or $n -lt 1) { throw "ongeldig concurrency-niveau: '$_'" }
    $n
})
if ($LevelList.Count -eq 0) { throw 'geen geldige concurrency-niveaus opgegeven' }
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts\lib.ps1')

$cfg  = Import-DotEnv
$Base = "http://localhost:$($cfg['N8N_PORT'])"
$Session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$Cores = (Get-CimInstance Win32_Processor).NumberOfLogicalProcessors

function Invoke-Psql([string]$Sql) {
    $env:PGPASSWORD = $cfg['PG_SUPERPASS']
    $out = & "$PgBin\psql.exe" -h 127.0.0.1 -p $cfg['DB_POSTGRESDB_PORT'] -U postgres `
        -d $cfg['DB_POSTGRESDB_DATABASE'] -tAc $Sql 2>&1
    if ($LASTEXITCODE -ne 0) { throw "psql: $out" }
    return ($out -join "`n").Trim()
}

function Get-StackProcesses {
    $map = [ordered]@{}
    foreach ($f in Get-ChildItem $PidDir -Filter '*.pid' -ErrorAction SilentlyContinue) {
        $name = [IO.Path]::GetFileNameWithoutExtension($f.Name)
        $processId = (Get-Content $f -Raw).Trim()
        $p = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($p) { $map[$name] = $p }
    }
    # postgres wordt door pg_ctl gestart, dus niet via ons pid-bestand
    $pg = Get-Process postgres -ErrorAction SilentlyContinue | Sort-Object StartTime | Select-Object -First 1
    if ($pg) { $map['postgres'] = $pg }
    return $map
}

<# Leest een enkele Prometheus-metricwaarde uit de /metrics-output. #>
function Get-Metric([string]$Text, [string]$Name) {
    $m = [regex]::Match($Text, "(?m)^$([regex]::Escape($Name))(?:\{[^}]*\})?\s+([0-9.eE+-]+)\s*$")
    if ($m.Success) { return [double]$m.Groups[1].Value }
    return $null
}

function Get-QueueDepth {
    $redisCli = Join-Path $Runtime 'redis\redis-cli.exe'
    $keys = & $redisCli -h 127.0.0.1 -p $cfg['QUEUE_BULL_REDIS_PORT'] --scan --pattern "$($cfg['QUEUE_BULL_PREFIX'])*" 2>&1
    return ($keys | Measure-Object).Count
}

Write-Host ''
Write-Host '=== Stroomlijn n8n - stresstest ===' -ForegroundColor Cyan
Write-Host "Doel: $Base | niveaus: $($LevelList -join ', ') | $DurationSec s per niveau | $Cores cores"
Write-Host ''

# ---------------------------------------------------------------- Inloggen
$body = @{ emailOrLdapLoginId = 'owner@stroomlijn.local'; password = 'Stroomlijn2026!' } | ConvertTo-Json
Invoke-RestMethod "$Base/rest/login" -Method Post -Body $body -ContentType 'application/json' -WebSession $Session -TimeoutSec 60 | Out-Null
Write-Ok 'ingelogd'

# ---------------------------------------------------------------- Workflow
# responseMode=onReceived: webhook antwoordt direct en de executie gaat de queue in.
# Dat meet de echte ingress- en queue-doorvoer in plaats van de node-rekentijd.
$WebhookPath = 'stroomlijn-stress'
$wf = @{
    name = 'STROOMLIJN-STRESS-TEST'
    settings = @{ executionOrder = 'v1' }
    nodes = @(
        @{
            id = 'b2000000-0000-4000-8000-000000000001'
            name = 'Webhook'; type = 'n8n-nodes-base.webhook'; typeVersion = 2
            position = @(0, 0); webhookId = 'b2000000-0000-4000-8000-000000000001'
            parameters = @{ httpMethod = 'POST'; path = $WebhookPath; responseMode = 'onReceived' }
        },
        @{
            id = 'b2000000-0000-4000-8000-000000000002'
            name = 'Verwerk'; type = 'n8n-nodes-base.code'; typeVersion = 2
            position = @(220, 0)
            parameters = @{
                mode = 'runOnceForAllItems'
                jsCode = @'
const inp = $input.first().json.body ?? {};
let acc = 0;
for (let i = 0; i < 5000; i++) acc += Math.sqrt(i);
return [{ json: { ok: true, seq: inp.seq ?? null, checksum: Math.round(acc) } }];
'@
            }
        }
    )
    connections = @{ Webhook = @{ main = @(, @(@{ node = 'Verwerk'; type = 'main'; index = 0 })) } }
} | ConvertTo-Json -Depth 12

# Oude stress-workflows opruimen, anders botst het webhook-pad bij activatie
$existing = Invoke-RestMethod "$Base/rest/workflows" -WebSession $Session -TimeoutSec 30
foreach ($old in ($existing.data | Where-Object { $_.name -eq 'STROOMLIJN-STRESS-TEST' })) {
    try {
        if ($old.active) {
            Invoke-RestMethod "$Base/rest/workflows/$($old.id)/deactivate" -Method Post -Body '{}' `
                -ContentType 'application/json' -WebSession $Session -TimeoutSec 30 | Out-Null
        }
        Invoke-RestMethod "$Base/rest/workflows/$($old.id)/archive" -Method Post -Body '{}' `
            -ContentType 'application/json' -WebSession $Session -TimeoutSec 30 | Out-Null
        Invoke-RestMethod "$Base/rest/workflows/$($old.id)" -Method Delete -WebSession $Session -TimeoutSec 30 | Out-Null
    } catch { Write-Warn2 "oude workflow $($old.id) opruimen: $($_.Exception.Message)" }
}

$r = Invoke-RestMethod "$Base/rest/workflows" -Method Post -Body $wf -ContentType 'application/json' -WebSession $Session -TimeoutSec 60
$WfId = $r.data.id
# Activeren gaat via het publish-endpoint; een PATCH met active=true is een stille no-op.
$created = (Invoke-RestMethod "$Base/rest/workflows/$WfId" -WebSession $Session -TimeoutSec 30).data
$act = Invoke-RestMethod "$Base/rest/workflows/$WfId/activate" -Method Post -ContentType 'application/json' `
    -Body (@{ versionId = $created.versionId; name = 'v1'; description = 'stresstest' } | ConvertTo-Json) `
    -WebSession $Session -TimeoutSec 60
if (-not $act.data.active) { throw 'stress-workflow kon niet geactiveerd worden' }
Write-Ok "stress-workflow $WfId actief op /webhook/$WebhookPath"

$LoadGen = Join-Path $PSScriptRoot 'loadgen.mjs'
$Runs = [System.Collections.Generic.List[object]]::new()

# Waar de load naartoe gaat. Workflows worden altijd via main gedeployed; de
# webhook-processen bedienen dezelfde paden vanuit dezelfde database.
$LoadBases = if ($TargetBaseUrls) { @($TargetBaseUrls -split ',' | ForEach-Object { $_.Trim().TrimEnd('/') }) } else { @($Base) }
$LoadUrls = ($LoadBases | ForEach-Object { "$_/webhook/$WebhookPath" }) -join ','
Write-Ok "load-doelen: $LoadUrls"

# Verifieer dat elk doel het webhook-pad kent voordat we gaan meten
foreach ($lb in $LoadBases) {
    $reachable = $false
    foreach ($try in 1..15) {
        try {
            Invoke-RestMethod "$lb/webhook/$WebhookPath" -Method Post -TimeoutSec 20 `
                -Body (@{ marker = 'warmup'; seq = -1 } | ConvertTo-Json) -ContentType 'application/json' | Out-Null
            $reachable = $true; break
        } catch { Start-Sleep -Seconds 2 }
    }
    if (-not $reachable) { throw "load-doel $lb serveert /webhook/$WebhookPath niet" }
}

foreach ($conc in $LevelList) {
    Write-Host ''
    Write-Step "Niveau: concurrency = $conc"

    $execBefore = [int](Invoke-Psql "SELECT count(*) FROM execution_entity WHERE ""workflowId""='$WfId'")

    # --- resource-bemonstering als achtergrondtaak -------------------------
    $procs = Get-StackProcesses
    $baseline = @{}
    foreach ($k in $procs.Keys) { $baseline[$k] = @{ cpu = $procs[$k].TotalProcessorTime.TotalSeconds; t = Get-Date } }

    $samples = [System.Collections.Generic.List[object]]::new()
    $sampler = Start-ThreadJob -ScriptBlock {
        param($PidDir, $IntervalMs, $TotalMs, $Cores)
        $out = [System.Collections.Generic.List[object]]::new()
        $prev = @{}
        $deadline = (Get-Date).AddMilliseconds($TotalMs)
        while ((Get-Date) -lt $deadline) {
            $row = [ordered]@{ t = (Get-Date).ToString('HH:mm:ss') }
            $list = @{}
            foreach ($f in Get-ChildItem $PidDir -Filter '*.pid' -ErrorAction SilentlyContinue) {
                $list[[IO.Path]::GetFileNameWithoutExtension($f.Name)] = (Get-Content $f -Raw).Trim()
            }
            foreach ($name in $list.Keys) {
                $p = Get-Process -Id $list[$name] -ErrorAction SilentlyContinue
                if (-not $p) { continue }
                $cpuNow = $p.TotalProcessorTime.TotalSeconds
                $now = Get-Date
                if ($prev.ContainsKey($name)) {
                    $dt = ($now - $prev[$name].t).TotalSeconds
                    $cpuPct = if ($dt -gt 0) { (($cpuNow - $prev[$name].cpu) / $dt / $Cores) * 100 } else { 0 }
                    $row["$name.cpu"] = [math]::Round($cpuPct, 1)
                    $row["$name.rssMB"] = [math]::Round($p.WorkingSet64 / 1MB, 0)
                }
                $prev[$name] = @{ cpu = $cpuNow; t = $now }
            }

            # PostgreSQL forkt een backend-proces per connectie; alleen de postmaster
            # meten geeft altijd ~0% en verbergt waar de tijd heen gaat.
            $pgAll = @(Get-Process postgres -ErrorAction SilentlyContinue)
            if ($pgAll.Count -gt 0) {
                $cpuNow = 0.0; $rssNow = 0.0
                foreach ($q in $pgAll) {
                    try { $cpuNow += $q.TotalProcessorTime.TotalSeconds; $rssNow += $q.WorkingSet64 } catch { }
                }
                $now = Get-Date
                if ($prev.ContainsKey('postgres')) {
                    $dt = ($now - $prev['postgres'].t).TotalSeconds
                    $cpuPct = if ($dt -gt 0) { (($cpuNow - $prev['postgres'].cpu) / $dt / $Cores) * 100 } else { 0 }
                    $row['postgres.cpu'] = [math]::Round([Math]::Max($cpuPct, 0), 1)
                    $row['postgres.rssMB'] = [math]::Round($rssNow / 1MB, 0)
                    $row['postgres.procs'] = $pgAll.Count
                }
                $prev['postgres'] = @{ cpu = $cpuNow; t = $now }
            }
            $out.Add([pscustomobject]$row)
            Start-Sleep -Milliseconds $IntervalMs
        }
        return $out
    } -ArgumentList $PidDir, 2000, (($DurationSec + $WarmupSec + 4) * 1000), $Cores

    # --- load draaien ------------------------------------------------------
    $raw = & node $LoadGen --url $LoadUrls --concurrency $conc `
        --duration $DurationSec --warmup $WarmupSec 2>&1 | Out-String
    try {
        $load = $raw | ConvertFrom-Json
    } catch {
        Stop-Job -Job $sampler -ErrorAction SilentlyContinue
        Remove-Job -Job $sampler -Force -ErrorAction SilentlyContinue
        throw "loadgen gaf geen JSON terug (concurrency=$conc):`n$raw"
    }

    $metricsText = try { Invoke-RestMethod "$Base/metrics" -TimeoutSec 20 } catch { '' }
    $queueDepth = Get-QueueDepth

    $samples = Receive-Job -Job $sampler -Wait -AutoRemoveJob

    # --- wachten tot de queue leeggelopen is -------------------------------
    Write-Host '    wachten tot alle executies afgerond zijn...' -ForegroundColor DarkGray
    $drainStart = Get-Date
    $lastRunning = -1
    while (((Get-Date) - $drainStart).TotalSeconds -lt 300) {
        $running = [int](Invoke-Psql "SELECT count(*) FROM execution_entity WHERE ""workflowId""='$WfId' AND status IN ('new','running','waiting')")
        if ($running -eq 0) { break }
        if ($running -ne $lastRunning) { Write-Host "      nog $running open" -ForegroundColor DarkGray; $lastRunning = $running }
        Start-Sleep -Seconds 2
    }
    $drainSec = [math]::Round(((Get-Date) - $drainStart).TotalSeconds, 1)

    $execAfter = [int](Invoke-Psql "SELECT count(*) FROM execution_entity WHERE ""workflowId""='$WfId'")
    $succeeded = [int](Invoke-Psql "SELECT count(*) FROM execution_entity WHERE ""workflowId""='$WfId' AND status='success'")
    $errored   = [int](Invoke-Psql "SELECT count(*) FROM execution_entity WHERE ""workflowId""='$WfId' AND status IN ('error','crashed')")

    # CPU/RSS-aggregatie
    $agg = [ordered]@{}
    if ($samples) {
        $names = ($samples | ForEach-Object { $_.PSObject.Properties.Name } | Where-Object { $_ -match '\.cpu$' } | Select-Object -Unique)
        foreach ($n in $names) {
            $key = $n -replace '\.cpu$', ''
            $cpuVals = $samples.$n | Where-Object { $null -ne $_ }
            $rssVals = $samples."$key.rssMB" | Where-Object { $null -ne $_ }
            if ($cpuVals) {
                $agg[$key] = [pscustomobject]@{
                    cpuAvgPct = [math]::Round(($cpuVals | Measure-Object -Average).Average, 1)
                    cpuMaxPct = [math]::Round(($cpuVals | Measure-Object -Maximum).Maximum, 1)
                    rssAvgMB  = if ($rssVals) { [math]::Round(($rssVals | Measure-Object -Average).Average, 0) } else { $null }
                    rssMaxMB  = if ($rssVals) { [math]::Round(($rssVals | Measure-Object -Maximum).Maximum, 0) } else { $null }
                }
            }
        }
    }

    $run = [pscustomobject]@{
        concurrency      = $conc
        rps              = $load.rps
        requests         = $load.requests
        httpOk           = $load.ok
        httpFailed       = $load.failed
        latencyMs        = $load.latencyMs
        statusCounts     = $load.statusCounts
        errorCounts      = $load.errorCounts
        executiesNieuw   = $execAfter - $execBefore
        executiesSucces  = $succeeded
        executiesFout    = $errored
        drainSec         = $drainSec
        queueKeysTijdens = $queueDepth
        eventLoopLagSec  = Get-Metric $metricsText 'n8n_nodejs_eventloop_lag_seconds'
        eventLoopP99Sec  = Get-Metric $metricsText 'n8n_nodejs_eventloop_lag_p99_seconds'
        heapUsedBytes    = Get-Metric $metricsText 'n8n_nodejs_heap_size_used_bytes'
        resources        = [pscustomobject]$agg
    }
    $Runs.Add($run)

    Write-Host ("    rps={0}  p50={1}ms  p95={2}ms  p99={3}ms  http-fout={4}" -f `
        $load.rps, $load.latencyMs.p50, $load.latencyMs.p95, $load.latencyMs.p99, $load.failed) -ForegroundColor Yellow
    Write-Host ("    executies: +{0} nieuw, {1} fout, drain {2}s" -f ($execAfter - $execBefore), $errored, $drainSec) -ForegroundColor Yellow
    foreach ($k in $agg.Keys) {
        Write-Host ("    {0,-14} cpu avg/max {1,5}/{2,5} %   rss avg/max {3,5}/{4,5} MB" -f `
            $k, $agg[$k].cpuAvgPct, $agg[$k].cpuMaxPct, $agg[$k].rssAvgMB, $agg[$k].rssMaxMB) -ForegroundColor DarkGray
    }
}

# ---------------------------------------------------------------- Rapport
$totaal    = [int](Invoke-Psql "SELECT count(*) FROM execution_entity WHERE ""workflowId""='$WfId'")
$totSucces = [int](Invoke-Psql "SELECT count(*) FROM execution_entity WHERE ""workflowId""='$WfId' AND status='success'")
$totFout   = [int](Invoke-Psql "SELECT count(*) FROM execution_entity WHERE ""workflowId""='$WfId' AND status NOT IN ('success')")
$dbSizeMB  = [math]::Round([double](Invoke-Psql "SELECT pg_database_size('$($cfg['DB_POSTGRESDB_DATABASE'])')") / 1MB, 1)

Write-Host ''
Write-Host '=== Samenvatting ===' -ForegroundColor Cyan
$Runs | Format-Table @{n='conc';e={$_.concurrency}}, rps,
    @{n='p50';e={$_.latencyMs.p50}}, @{n='p95';e={$_.latencyMs.p95}}, @{n='p99';e={$_.latencyMs.p99}},
    @{n='httpFout';e={$_.httpFailed}}, @{n='exec';e={$_.executiesNieuw}}, @{n='execFout';e={$_.executiesFout}},
    @{n='drainS';e={$_.drainSec}} -AutoSize | Out-String | Write-Host
Write-Host "Executies totaal: $totaal | succes: $totSucces | niet-succes: $totFout | db: $dbSizeMB MB"

$reportPath = Join-Path $LogDir 'stress-test-report.json'
[pscustomobject]@{
    tijdstip   = (Get-Date).ToString('o')
    n8nVersie  = (Get-Content (Join-Path $Runtime 'n8n\node_modules\n8n\package.json') -Raw | ConvertFrom-Json).version
    machine    = [pscustomobject]@{ cores = $Cores; ramGB = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1) }
    config     = [pscustomobject]@{
        executionsMode   = $cfg['EXECUTIONS_MODE']
        dbPoolSize       = $cfg['DB_POSTGRESDB_POOL_SIZE']
        concurrencyLimit = $cfg['N8N_CONCURRENCY_PRODUCTION_LIMIT']
        saveOnSuccess    = $cfg['EXECUTIONS_DATA_SAVE_ON_SUCCESS']
    }
    runs       = $Runs
    totalen    = [pscustomobject]@{ executies = $totaal; succes = $totSucces; nietSucces = $totFout; dbMB = $dbSizeMB }
} | ConvertTo-Json -Depth 10 | Set-Content $reportPath -Encoding UTF8
Write-Host "Rapport: $reportPath" -ForegroundColor DarkGray

if (-not $KeepWorkflow) {
    try {
        Invoke-RestMethod "$Base/rest/workflows/$WfId/deactivate" -Method Post -Body '{}' `
            -ContentType 'application/json' -WebSession $Session -TimeoutSec 30 | Out-Null
        Invoke-RestMethod "$Base/rest/workflows/$WfId/archive" -Method Post -Body '{}' `
            -ContentType 'application/json' -WebSession $Session -TimeoutSec 30 | Out-Null
        Invoke-RestMethod "$Base/rest/workflows/$WfId" -Method Delete -WebSession $Session -TimeoutSec 30 | Out-Null
        Write-Host "(stress-workflow $WfId verwijderd)" -ForegroundColor DarkGray
    } catch { Write-Warn2 "opruimen: $($_.Exception.Message)" }
}
