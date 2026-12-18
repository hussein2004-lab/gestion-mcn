@echo off
REM Lance Gestion : le serveur redemarre tout seul s'il s'arrete, puis l'application s'ouvre.
REM Option /cache : ne pas ouvrir le navigateur (utilise au demarrage de Windows).
cd /d "%~dp0"

REM Deja lance ? On ouvre juste la page.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing http://localhost:3000 -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if %errorlevel%==0 goto ouvrir

start "Gestion - serveur (ne pas fermer)" /min cmd /c ""%~dp0server\lancer-serveur.bat""
timeout /t 4 /nobreak >nul

:ouvrir
if /i "%~1"=="/cache" exit /b
start "" http://localhost:3000
