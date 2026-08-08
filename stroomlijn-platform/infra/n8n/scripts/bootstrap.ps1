<#
  Stroomlijn AI - n8n stack bootstrap (eenmalig)
  ---------------------------------------------
  Initialiseert PostgreSQL, Redis en de .env met verse secrets.
  Idempotent: bestaande data/secrets worden NIET overschreven.

  Gebruik:  pwsh -File bootstrap.ps1 [-Force]
#>
[CmdletBinding()]
param([switch]$Force)

$ErrorActionPreference = 'Stop'
$InfraDir = Split-Path $PSScriptRoot -Parent
$Runtime  = 'D:\StroomlijnRuntime'
$EnvFile  = Join-Path $InfraDir '.env'

function Write-Step($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Write-Ok($m)   { Write-Host "    OK: $m" -ForegroundColor Green }
function Write-Skip($m) { Write-Host "    SKIP: $m" -ForegroundColor DarkGray }

function New-Secret([int]$Bytes) {
    $b = New-Object byte[] $Bytes
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    # url-safe, geen padding: voorkomt quoting-problemen in .env en connectionstrings
    ([Convert]::ToBase64String($b) -replace '[+/=]', '')
}

# ---------------------------------------------------------------- 1. .env
Write-Step 'Genereren .env met secrets'
if ((Test-Path $EnvFile) -and -not $Force) {
    Write-Skip ".env bestaat al (gebruik -Force om te hergenereren)"
} else {
    $encKey   = (New-Secret 32).Substring(0, 32)
    $pgPass   = (New-Secret 24).Substring(0, 24)
    $pgSuper  = (New-Secret 24).Substring(0, 24)
    $runnerTk = (New-Secret 32).Substring(0, 32)

    @"
# =============================================================================
#  Stroomlijn AI - n8n runtime configuratie
#  GEGENEREERD door bootstrap.ps1 - bevat secrets, NIET committen.
#  Versie-gepind op vendor/n8n @ git tag n8n@2.33.4
# =============================================================================

# --- Instance identiteit & netwerk -------------------------------------------
N8N_HOST=localhost
N8N_PORT=5678
N8N_PROTOCOL=http
N8N_LISTEN_ADDRESS=127.0.0.1
N8N_PATH=/
N8N_EDITOR_BASE_URL=http://localhost:5678/
# N8N_WEBHOOK_URL vervangt het deprecated WEBHOOK_URL (basis voor test + productie webhooks)
N8N_WEBHOOK_URL=http://localhost:5678/
N8N_PROXY_HOPS=0
# Secure cookie uit: we draaien lokaal op http, anders weigert de browser de auth-cookie
N8N_SECURE_COOKIE=false

# --- Opslagpaden --------------------------------------------------------------
N8N_USER_FOLDER=$Runtime\n8n-data
N8N_STORAGE_PATH=$Runtime\n8n-data\storage
N8N_DEFAULT_BINARY_DATA_MODE=filesystem

# --- Encryptie ----------------------------------------------------------------
# Versleutelt alle credentials in de database. VERLIES = ALLE CREDENTIALS ONBRUIKBAAR.
N8N_ENCRYPTION_KEY=$encKey

# --- Database (PostgreSQL 16.10) ----------------------------------------------
DB_TYPE=postgresdb
DB_POSTGRESDB_HOST=127.0.0.1
DB_POSTGRESDB_PORT=5433
DB_POSTGRESDB_DATABASE=stroomlijn_n8n
DB_POSTGRESDB_USER=stroomlijn
DB_POSTGRESDB_PASSWORD=$pgPass
DB_POSTGRESDB_SCHEMA=public
DB_POSTGRESDB_POOL_SIZE=16
DB_POSTGRESDB_CONNECTION_TIMEOUT=20000
DB_POSTGRESDB_IDLE_CONNECTION_TIMEOUT=30000

# Superuser - alleen gebruikt door de beheerscripts (rol/database aanmaken, metingen).
# n8n zelf verbindt uitsluitend als DB_POSTGRESDB_USER.
PG_SUPERPASS=$pgSuper

# --- Scaling: queue mode (Redis + workers) ------------------------------------
EXECUTIONS_MODE=queue
QUEUE_BULL_REDIS_HOST=127.0.0.1
QUEUE_BULL_REDIS_PORT=6380
QUEUE_BULL_REDIS_DB=0
QUEUE_BULL_PREFIX=stroomlijn
QUEUE_HEALTH_CHECK_ACTIVE=true
# Basispoort; start-stack.ps1 geeft elke worker QUEUE_HEALTH_CHECK_PORT+n
QUEUE_HEALTH_CHECK_PORT=5680
# Was QUEUE_WORKER_TIMEOUT - dat is deprecated (runtime-waarschuwing bij worker-start)
N8N_GRACEFUL_SHUTDOWN_TIMEOUT=30
# Handmatige executies naar workers: voorkomt dat main-proces onder load blokkeert
OFFLOAD_MANUAL_EXECUTIONS_TO_WORKERS=true

# --- Task runners (Code-node sandbox, apart proces) ---------------------------
N8N_RUNNERS_MODE=internal
# ELK n8n-proces (main en elke worker) start zijn eigen broker. Dit is de poort
# voor main; start-stack.ps1 geeft workers 5690+n om botsingen te voorkomen.
N8N_RUNNERS_BROKER_PORT=5679
N8N_RUNNERS_BROKER_LISTEN_ADDRESS=127.0.0.1
N8N_RUNNERS_AUTH_TOKEN=$runnerTk
N8N_RUNNERS_MAX_CONCURRENCY=10
# Expliciet gezet: default zakt in een toekomstige versie van 300 naar 60
N8N_RUNNERS_TASK_TIMEOUT=300

# --- Executies & concurrency (tuning-knoppen voor Fase 4) ---------------------
N8N_CONCURRENCY_PRODUCTION_LIMIT=-1
EXECUTIONS_TIMEOUT=-1
EXECUTIONS_TIMEOUT_MAX=3600
EXECUTIONS_DATA_SAVE_ON_SUCCESS=all
EXECUTIONS_DATA_SAVE_ON_ERROR=all
EXECUTIONS_DATA_SAVE_ON_PROGRESS=false
EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS=true
EXECUTIONS_DATA_PRUNE=true
EXECUTIONS_DATA_MAX_AGE=336

# --- Observability -------------------------------------------------------------
N8N_METRICS=true
N8N_METRICS_PREFIX=n8n_
N8N_METRICS_INCLUDE_DEFAULT_METRICS=true
N8N_METRICS_INCLUDE_QUEUE_METRICS=true
N8N_METRICS_INCLUDE_CACHE_METRICS=true
N8N_METRICS_INCLUDE_WORKFLOW_ID_LABEL=true
N8N_METRICS_INCLUDE_API_ENDPOINTS=true
N8N_LOG_LEVEL=info
N8N_LOG_OUTPUT=console,file
N8N_LOG_FILE_LOCATION=$Runtime\logs\n8n.log

# --- Privacy / NL-context ------------------------------------------------------
GENERIC_TIMEZONE=Europe/Amsterdam
TZ=Europe/Amsterdam
N8N_DIAGNOSTICS_ENABLED=false
N8N_VERSION_NOTIFICATIONS_ENABLED=false
N8N_PERSONALIZATION_ENABLED=false
N8N_HIRING_BANNER_ENABLED=false
N8N_TEMPLATES_ENABLED=true

# --- API -----------------------------------------------------------------------
N8N_PUBLIC_API_DISABLED=false
N8N_PUBLIC_API_ENDPOINT=api

# --- Community packages --------------------------------------------------------
# Expliciet: default wordt in een toekomstige versie false
N8N_UNVERIFIED_PACKAGES_ENABLED=false

# --- Limieten (expliciet gezet zodat toekomstige default-wijzigingen niets breken)
N8N_COMPRESSION_NODE_MAX_DECOMPRESSED_SIZE_BYTES=2147483648
N8N_COMPRESSION_NODE_MAX_ZIP_ENTRIES=5000
"@ | Set-Content $EnvFile -Encoding UTF8 -NoNewline
    Write-Ok ".env geschreven ($EnvFile)"
}

# Laad .env voor de rest van dit script
$cfg = @{}
Get-Content $EnvFile | Where-Object { $_ -match '^\s*[A-Z]' } | ForEach-Object {
    $k, $v = $_ -split '=', 2
    $cfg[$k.Trim()] = $v
}

# ---------------------------------------------------------------- 2. PostgreSQL
Write-Step 'Initialiseren PostgreSQL 16'
$PgBin   = Join-Path $Runtime 'pgsql\bin'
$PgData  = Join-Path $Runtime 'pgdata'
$PgPort  = $cfg['DB_POSTGRESDB_PORT']

if ((Test-Path (Join-Path $PgData 'PG_VERSION')) -and -not $Force) {
    Write-Skip 'pgdata is al geinitialiseerd'
} else {
    $superPwFile = Join-Path $env:TEMP 'sl_pg_super.txt'
    Set-Content $superPwFile $cfg['PG_SUPERPASS'] -Encoding ASCII -NoNewline
    & "$PgBin\initdb.exe" -D $PgData -U postgres --pwfile=$superPwFile `
        --auth-local=scram-sha-256 --auth-host=scram-sha-256 `
        --encoding=UTF8 --locale=C 2>&1 | Out-Null
    Remove-Item $superPwFile -Force
    if (-not (Test-Path (Join-Path $PgData 'PG_VERSION'))) { throw 'initdb mislukt' }
    Write-Ok 'initdb voltooid'

    # Tuning: afgestemd op een 16 GB dev-machine met queue-mode workers
    @"

# --- Stroomlijn tuning -------------------------------------------------------
listen_addresses = '127.0.0.1'
port = $PgPort
max_connections = 200
shared_buffers = 512MB
effective_cache_size = 1536MB
work_mem = 8MB
maintenance_work_mem = 128MB
wal_buffers = 16MB
checkpoint_completion_target = 0.9
random_page_cost = 1.1
log_min_duration_statement = 1000
log_line_prefix = '%m [%p] %q%u@%d '
"@ | Add-Content (Join-Path $PgData 'postgresql.conf') -Encoding ASCII
    Write-Ok 'postgresql.conf getuned'
}

# ---------------------------------------------------------------- 3. Redis
Write-Step 'Schrijven redis.conf'
$RedisConf = Join-Path $Runtime 'redis\stroomlijn-redis.conf'
if ((Test-Path $RedisConf) -and -not $Force) {
    Write-Skip 'redis.conf bestaat al'
} else {
    # De Windows-build van Redis is cygwin-gebaseerd: hij accepteert alleen
    # POSIX-paden. 'D:\x' wordt anders als relatief pad gelezen en faalt.
    function ConvertTo-CygPath([string]$p) {
        $p = $p -replace '\\', '/'
        if ($p -match '^([A-Za-z]):(/.*)$') { return "/cygdrive/$($Matches[1].ToLower())$($Matches[2])" }
        return $p
    }

    @"
# Stroomlijn AI - Redis voor n8n queue mode (BullMQ)
# LET OP: cygwin-build - paden MOETEN POSIX-stijl (/cygdrive/<letter>/...).
bind 127.0.0.1
port $($cfg['QUEUE_BULL_REDIS_PORT'])
protected-mode yes
dir $(ConvertTo-CygPath "$Runtime\redis-data")
dbfilename stroomlijn.rdb
appendonly no
# BullMQ vereist dat keys NOOIT geevicteerd worden - anders raken jobs zoek
maxmemory 1gb
maxmemory-policy noeviction
timeout 0
tcp-keepalive 300
save 900 1
loglevel notice
logfile $(ConvertTo-CygPath "$Runtime\logs\redis.log")
"@ | Set-Content $RedisConf -Encoding ASCII
    Write-Ok "redis.conf geschreven ($RedisConf)"
}

Write-Host ''
Write-Host 'Bootstrap voltooid. Start de stack met: scripts\start-stack.ps1' -ForegroundColor Green
