@echo off
rem ============================================================
rem  Stroomlijn-platform starten — één klik.
rem
rem  Dit bestand is een snelkoppeling naar `npm run dev:start`.
rem  Dat script doet alles: configuratie controleren, PostgreSQL,
rem  Redis en de n8n-motor starten, migraties draaien, row level
rem  security verifiëren, het Control Plane (:4000) en het
rem  dashboard (:3000) opstarten, wachten tot /api/health/deep
rem  groen is, en dan de browser openen.
rem
rem  Sluit dit venster (of Ctrl+C) om API en dashboard te stoppen.
rem  `npm run dev:stop` haalt ook de motor neer.
rem ============================================================
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"

node scripts\start-platform.mjs %*

if errorlevel 1 (
  echo.
  echo  Het platform is niet volledig opgestart. Zie de meldingen hierboven.
  echo.
  pause
)
