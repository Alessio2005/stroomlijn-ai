<#
  Stroomlijn AI - functionele validatie van de n8n-stack (Fase 3)

  Bewijst end-to-end:
    1. Instance is bereikbaar en gezond
    2. Owner-account kan aangemaakt worden / login werkt
    3. Workflow kan via de API gedeployed en geactiveerd worden
    4. Productie-webhook triggert een echte executie
    5. De executie is door een WORKER uitgevoerd (queue mode bewijs)
    6. De executie staat met resultaatdata in PostgreSQL
    7. Credentials worden versleuteld opgeslagen

  Gebruik: pwsh -File functional-test.ps1
#>
[CmdletBinding()]
param([switch]$KeepWorkflow)

$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts\lib.ps1')

$cfg     = Import-DotEnv
$Base    = "http://localhost:$($cfg['N8N_PORT'])"
$Session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$results = [System.Collections.Generic.List[object]]::new()
$script:failed = 0

function Test-Case {
    param([string]$Name, [scriptblock]$Body)
    $sw = [Diagnostics.Stopwatch]::StartNew()
    try {
        $detail = & $Body
        $sw.Stop()
        $results.Add([pscustomobject]@{ Test = $Name; Status = 'PASS'; Ms = $sw.ElapsedMilliseconds; Detail = "$detail" })
        Write-Host ("  [PASS] {0,-46} {1,6} ms  {2}" -f $Name, $sw.ElapsedMilliseconds, $detail) -ForegroundColor Green
    } catch {
        $sw.Stop()
        $script:failed++
        $msg = $_.Exception.Message -replace '\s+', ' '
        $results.Add([pscustomobject]@{ Test = $Name; Status = 'FAIL'; Ms = $sw.ElapsedMilliseconds; Detail = $msg })
        Write-Host ("  [FAIL] {0,-46} {1,6} ms  {2}" -f $Name, $sw.ElapsedMilliseconds, $msg) -ForegroundColor Red
    }
}

function Invoke-Psql([string]$Sql, [string]$Db = $cfg['DB_POSTGRESDB_DATABASE']) {
    $env:PGPASSWORD = $cfg['PG_SUPERPASS']
    $out = & "$PgBin\psql.exe" -h 127.0.0.1 -p $cfg['DB_POSTGRESDB_PORT'] -U postgres -d $Db -tAc $Sql 2>&1
    if ($LASTEXITCODE -ne 0) { throw "psql: $out" }
    return ($out -join "`n").Trim()
}

Write-Host ''
Write-Host '=== Stroomlijn n8n - functionele validatie ===' -ForegroundColor Cyan
Write-Host "Doel: $Base"
Write-Host ''

# ---------------------------------------------------------------- 1. Health
Test-Case 'Instance healthz' {
    $r = Invoke-RestMethod "$Base/healthz" -TimeoutSec 30
    if ($r.status -ne 'ok') { throw "status=$($r.status)" }
    "status=$($r.status)"
}

Test-Case 'Database-readiness (healthz/readiness)' {
    $r = Invoke-RestMethod "$Base/healthz/readiness" -TimeoutSec 30
    if ($r.status -ne 'ok') { throw "status=$($r.status)" }
    "status=$($r.status)"
}

# ---------------------------------------------------------------- 2. Auth
$OwnerEmail = 'owner@stroomlijn.local'
$OwnerPass  = 'Stroomlijn2026!'

Test-Case 'Owner-setup of login' {
    $settings = Invoke-RestMethod "$Base/rest/settings" -WebSession $Session -TimeoutSec 30
    if ($settings.data.userManagement.showSetupOnFirstLoad) {
        $body = @{ email = $OwnerEmail; firstName = 'Stroomlijn'; lastName = 'Owner'; password = $OwnerPass } | ConvertTo-Json
        Invoke-RestMethod "$Base/rest/owner/setup" -Method Post -Body $body -ContentType 'application/json' -WebSession $Session -TimeoutSec 60 | Out-Null
        'owner aangemaakt'
    } else {
        $body = @{ emailOrLdapLoginId = $OwnerEmail; password = $OwnerPass } | ConvertTo-Json
        Invoke-RestMethod "$Base/rest/login" -Method Post -Body $body -ContentType 'application/json' -WebSession $Session -TimeoutSec 60 | Out-Null
        'ingelogd'
    }
}

Test-Case 'Sessie is geldig (/rest/login GET)' {
    $me = Invoke-RestMethod "$Base/rest/login" -WebSession $Session -TimeoutSec 30
    if (-not $me.data.id) { throw 'geen user in response' }
    "role=$($me.data.role)"
}

# ---------------------------------------------------------------- 3. Workflow
$WfName = "STROOMLIJN-FUNCTIONAL-TEST"
$WebhookPath = 'stroomlijn-functional'
$script:WorkflowId = $null

Test-Case 'Oude testworkflows opruimen' {
    # Zonder dit botst het webhook-pad bij activatie met een achtergebleven run.
    $all = Invoke-RestMethod "$Base/rest/workflows" -WebSession $Session -TimeoutSec 30
    $stale = @($all.data | Where-Object { $_.name -eq $WfName })
    foreach ($old in $stale) {
        try {
            if ($old.active) {
                Invoke-RestMethod "$Base/rest/workflows/$($old.id)/deactivate" -Method Post -Body '{}' `
                    -ContentType 'application/json' -WebSession $Session -TimeoutSec 30 | Out-Null
            }
            Invoke-RestMethod "$Base/rest/workflows/$($old.id)/archive" -Method Post -Body '{}' `
                -ContentType 'application/json' -WebSession $Session -TimeoutSec 30 | Out-Null
            Invoke-RestMethod "$Base/rest/workflows/$($old.id)" -Method Delete -WebSession $Session -TimeoutSec 30 | Out-Null
        } catch { }
    }
    "$($stale.Count) opgeruimd"
}

Test-Case 'Workflow aanmaken via REST API' {
    $wf = @{
        name  = $WfName
        settings = @{ executionOrder = 'v1' }
        nodes = @(
            @{
                id = 'a1000000-0000-4000-8000-000000000001'
                name = 'Webhook'; type = 'n8n-nodes-base.webhook'; typeVersion = 2
                position = @(0, 0)
                webhookId = 'a1000000-0000-4000-8000-000000000001'
                parameters = @{
                    httpMethod = 'POST'; path = $WebhookPath; responseMode = 'lastNode'
                }
            },
            @{
                id = 'a1000000-0000-4000-8000-000000000002'
                name = 'Verwerk'; type = 'n8n-nodes-base.code'; typeVersion = 2
                position = @(220, 0)
                parameters = @{
                    mode = 'runOnceForAllItems'
                    jsCode = @'
const inp = $input.first().json.body ?? {};
let acc = 0;
for (let i = 0; i < 20000; i++) acc += Math.sqrt(i);
return [{ json: {
  ok: true,
  echo: inp.marker ?? null,
  checksum: Math.round(acc),
  verwerktOp: new Date().toISOString(),
} }];
'@
                }
            }
        )
        connections = @{ Webhook = @{ main = @(, @(@{ node = 'Verwerk'; type = 'main'; index = 0 })) } }
    } | ConvertTo-Json -Depth 12

    $r = Invoke-RestMethod "$Base/rest/workflows" -Method Post -Body $wf -ContentType 'application/json' -WebSession $Session -TimeoutSec 60
    $script:WorkflowId = $r.data.id
    if (-not $script:WorkflowId) { throw 'geen workflow-id terug' }
    "id=$($script:WorkflowId)"
}

Test-Case 'Workflow activeren' {
    # In n8n 2.x is activeren een publish-actie met een eigen endpoint. Een PATCH
    # met active=true geeft wel 200 terug maar doet niets - stille no-op.
    $wf = (Invoke-RestMethod "$Base/rest/workflows/$($script:WorkflowId)" -WebSession $Session -TimeoutSec 30).data
    $body = @{ versionId = $wf.versionId; name = 'v1'; description = 'functionele test' } | ConvertTo-Json
    $r = Invoke-RestMethod "$Base/rest/workflows/$($script:WorkflowId)/activate" -Method Post -Body $body `
        -ContentType 'application/json' -WebSession $Session -TimeoutSec 60
    if (-not $r.data.active) { throw 'workflow niet actief' }
    'active=true'
}

Test-Case 'Workflow staat in PostgreSQL' {
    $n = Invoke-Psql "SELECT count(*) FROM workflow_entity WHERE id='$($script:WorkflowId)' AND active=true"
    if ($n -ne '1') { throw "verwachtte 1 actieve rij, kreeg $n" }
    'workflow_entity: 1 actieve rij'
}

# ---------------------------------------------------------------- 4. Webhook
$Marker = [guid]::NewGuid().ToString()
$script:WebhookResult = $null

Test-Case 'Productie-webhook triggert executie' {
    $body = @{ marker = $Marker; bron = 'functional-test' } | ConvertTo-Json
    # kleine retry: webhook-registratie is async na activatie
    $lastErr = $null
    foreach ($attempt in 1..10) {
        try {
            $script:WebhookResult = Invoke-RestMethod "$Base/webhook/$WebhookPath" -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 90
            break
        } catch { $lastErr = $_; Start-Sleep -Seconds 2 }
    }
    if (-not $script:WebhookResult) { throw "webhook faalde: $($lastErr.Exception.Message)" }
    if (-not $script:WebhookResult.ok) { throw "onverwachte respons: $($script:WebhookResult | ConvertTo-Json -Compress)" }
    "checksum=$($script:WebhookResult.checksum)"
}

Test-Case 'Webhook-respons bevat de doorgegeven data' {
    if ($script:WebhookResult.echo -ne $Marker) {
        throw "echo '$($script:WebhookResult.echo)' != marker '$Marker'"
    }
    'echo == marker'
}

# ---------------------------------------------------------------- 5. Executie
$script:ExecId = $null

Test-Case 'Executie is opgeslagen met status success' {
    $deadline = (Get-Date).AddSeconds(60)
    while ((Get-Date) -lt $deadline) {
        $row = Invoke-Psql "SELECT id||'|'||status FROM execution_entity WHERE ""workflowId""='$($script:WorkflowId)' ORDER BY id DESC LIMIT 1"
        if ($row -and $row -match '^(\d+)\|(\w+)$') {
            $script:ExecId = $Matches[1]
            if ($Matches[2] -eq 'success') { return "id=$($script:ExecId) status=success" }
            if ($Matches[2] -in @('error', 'crashed', 'canceled')) { throw "status=$($Matches[2])" }
        }
        Start-Sleep -Milliseconds 500
    }
    throw 'geen succesvolle executie binnen 60s'
}

Test-Case 'Executiedata (resultaat) staat in PostgreSQL' {
    $len = Invoke-Psql "SELECT length(data) FROM execution_data WHERE ""executionId""=$($script:ExecId)"
    if (-not $len -or [int]$len -lt 50) { throw "execution_data leeg of te klein (len=$len)" }
    $hasMarker = Invoke-Psql "SELECT position('$Marker' in data) > 0 FROM execution_data WHERE ""executionId""=$($script:ExecId)"
    if ($hasMarker -ne 't') { throw 'marker niet terug te vinden in execution_data' }
    "execution_data: $len bytes, marker aanwezig"
}

Test-Case 'Executie is door een WORKER gedraaid (queue mode)' {
    $mode = Invoke-Psql "SELECT mode FROM execution_entity WHERE id=$($script:ExecId)"
    if ($mode -ne 'webhook') { throw "verwachtte mode=webhook, kreeg '$mode'" }

    # Hard bewijs: het worker-proces logt zelf (job-processor.js) dat het deze
    # executie heeft gestart en afgerond. Draait de workflow in het main-proces,
    # dan ontbreken deze regels en is queue mode niet echt actief.
    #
    # Bewust NIET de 'Execution N (job M) finished'-regel: die komt uit
    # scaling.service.js in het proces dat de job inschoot. Met aparte
    # webhook-processen staat die regel in hun log, niet in dat van main.
    #
    # De log is groot (tientallen MB); alleen de staart doorzoeken.
    $logFiles = @(Get-ChildItem $LogDir -Filter 'n8n*.log' |
        Where-Object { $_.Name -match '^n8n\d*\.log$' } |
        Sort-Object LastWriteTime -Descending)
    if ($logFiles.Count -eq 0) { throw 'geen n8n.log gevonden' }

    $tail = @()
    foreach ($f in $logFiles | Select-Object -First 2) {
        $tail += Get-Content $f.FullName -Tail 20000 -ErrorAction SilentlyContinue
    }
    $started  = @($tail | Where-Object { $_ -like "*Worker started execution $($script:ExecId) *" })
    $finished = @($tail | Where-Object { $_ -like "*Worker finished execution $($script:ExecId) *" })

    if ($started.Count -eq 0)  { throw "geen 'Worker started execution $($script:ExecId)' in de logs" }
    if ($finished.Count -eq 0) { throw "geen 'Worker finished execution $($script:ExecId)' in de logs" }
    if ($finished[-1] -notmatch '"success":true') { throw 'worker rapporteerde geen success' }

    "mode=webhook, worker start+finish bevestigd"
}

# ---------------------------------------------------------------- 6. Credentials
Test-Case 'Credential wordt versleuteld opgeslagen' {
    $secret = "SECRET-$([guid]::NewGuid().ToString('N'))"
    $body = @{
        name = 'STROOMLIJN-TEST-CRED'; type = 'httpHeaderAuth'
        data = @{ name = 'X-Test'; value = $secret }
    } | ConvertTo-Json -Depth 6
    $c = Invoke-RestMethod "$Base/rest/credentials" -Method Post -Body $body -ContentType 'application/json' -WebSession $Session -TimeoutSec 60
    $credId = $c.data.id
    try {
        $plain = Invoke-Psql "SELECT position('$secret' in data) FROM credentials_entity WHERE id='$credId'"
        if ($plain -ne '0') { throw 'SECRET STAAT IN PLAINTEXT IN DE DATABASE' }
        'data-kolom bevat geen plaintext'
    } finally {
        Invoke-RestMethod "$Base/rest/credentials/$credId" -Method Delete -WebSession $Session -TimeoutSec 30 | Out-Null
    }
}

# ---------------------------------------------------------------- 7. Metrics
Test-Case 'Prometheus /metrics endpoint levert data' {
    $m = Invoke-RestMethod "$Base/metrics" -TimeoutSec 30
    if ($m -notmatch 'n8n_') { throw 'geen n8n_-metrics gevonden' }
    $n = ([regex]::Matches($m, '(?m)^n8n_\w+')).Count
    "$n n8n_-metricregels"
}

# ---------------------------------------------------------------- Opruimen
if (-not $KeepWorkflow -and $script:WorkflowId) {
    try {
        # n8n 2.x kent soft-delete: eerst deactiveren en archiveren, dan pas verwijderen.
        try {
            $wf = (Invoke-RestMethod "$Base/rest/workflows/$($script:WorkflowId)" -WebSession $Session -TimeoutSec 30).data
            if ($wf.active) {
                Invoke-RestMethod "$Base/rest/workflows/$($script:WorkflowId)/deactivate" -Method Post -Body '{}' `
                    -ContentType 'application/json' -WebSession $Session -TimeoutSec 30 | Out-Null
            }
        } catch { }
        Invoke-RestMethod "$Base/rest/workflows/$($script:WorkflowId)/archive" -Method Post -Body '{}' `
            -ContentType 'application/json' -WebSession $Session -TimeoutSec 30 | Out-Null
        Invoke-RestMethod "$Base/rest/workflows/$($script:WorkflowId)" -Method Delete -WebSession $Session -TimeoutSec 30 | Out-Null
        Write-Host "  (testworkflow $($script:WorkflowId) verwijderd)" -ForegroundColor DarkGray
    } catch { Write-Warn2 "opruimen mislukt: $($_.Exception.Message)" }
}

# ---------------------------------------------------------------- Rapport
Write-Host ''
$pass = ($results | Where-Object Status -eq 'PASS').Count
$fail = ($results | Where-Object Status -eq 'FAIL').Count
Write-Host "Resultaat: $pass geslaagd, $fail gefaald" -ForegroundColor $(if ($fail) { 'Red' } else { 'Green' })

$reportPath = Join-Path $LogDir 'functional-test-report.json'
[pscustomobject]@{
    tijdstip = (Get-Date).ToString('o')
    n8nVersie = (Get-Content (Join-Path $Runtime 'n8n\node_modules\n8n\package.json') -Raw | ConvertFrom-Json).version
    geslaagd = $pass; gefaald = $fail
    tests = $results
} | ConvertTo-Json -Depth 6 | Set-Content $reportPath -Encoding UTF8
Write-Host "Rapport: $reportPath" -ForegroundColor DarkGray

exit $(if ($fail) { 1 } else { 0 })
