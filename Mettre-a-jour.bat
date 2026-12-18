<# : partie batch (ne pas modifier ces lignes)
@echo off
REM Recupere la derniere version de Gestion depuis GitHub et redemarre le serveur.
REM Les donnees (dossier data) et les sauvegardes ne sont jamais touchees.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex (Get-Content -LiteralPath '%~f0' -Raw -Encoding UTF8)"
pause
exit /b
#>

$ErrorActionPreference = 'Stop'
try {
  Write-Host 'MISE À JOUR DE GESTION' -ForegroundColor Green
  $before = (git rev-parse HEAD).Trim()
  git pull --ff-only
  if ($LASTEXITCODE -ne 0) {
    throw "La mise à jour a échoué. Soit pas d'internet, soit des fichiers du programme ont été modifiés directement sur ce PC (voir « git status »)."
  }
  $after = (git rev-parse HEAD).Trim()
  if ($before -eq $after) { Write-Host 'Gestion est déjà à jour.' -ForegroundColor Green; return }

  Write-Host ''
  Write-Host 'Nouveautés :' -ForegroundColor Cyan
  git log --pretty=format:'  - %s' "$before..$after"
  Write-Host ''

  $changed = git diff --name-only $before $after
  if ($changed -match '^package(-lock)?\.json$') {
    Write-Host 'Installation des nouveaux composants...'
    npm install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm install a échoué (vérifiez la connexion internet).' }
  }

  # Redémarrage : on arrête le serveur, sa fenêtre le relance tout seul avec la nouvelle version
  # (seulement le serveur de CE dossier : son numéro est dans data\server.pid)
  $proc = $null
  $pidFile = Join-Path (Get-Location) 'data\server.pid'
  if (Test-Path $pidFile) {
    $id = [int](Get-Content $pidFile -Raw)
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$id" | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*server\index.js*' }
  }
  if ($proc) {
    Stop-Process -Id $proc.ProcessId -Force
    Write-Host 'Serveur redémarré avec la nouvelle version (quelques secondes).'
  } elseif (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*server\index.js*' }) {
    Write-Host 'Un serveur Gestion tourne déjà : fermez la fenêtre « Gestion - serveur » puis double-cliquez sur « Gestion » pour utiliser la nouvelle version.' -ForegroundColor Yellow
  } else {
    Start-Process -FilePath (Join-Path (Get-Location) 'Demarrer-Gestion.bat') -ArgumentList '/cache' -WindowStyle Minimized
    Write-Host 'Gestion a été lancé.'
  }
  Write-Host ''
  Write-Host 'MISE À JOUR TERMINÉE. Rechargez la page Gestion dans le navigateur (F5).' -ForegroundColor Green
} catch {
  Write-Host ''
  Write-Host "ERREUR : $($_.Exception.Message)" -ForegroundColor Red
}
