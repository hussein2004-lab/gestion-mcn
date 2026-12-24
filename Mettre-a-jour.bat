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

  # npm modifie parfois package-lock.json tout seul, ce qui bloquait la mise à jour : on remet la version d'origine.
  # Pareil pour ce fichier-ci, s'il a été copié à la main depuis un autre PC.
  cmd /c "git checkout -- package-lock.json Mettre-a-jour.bat >nul 2>&1"

  # (par cmd : sinon PowerShell prend les messages ordinaires de git pour des erreurs)
  $env:LC_ALL = 'C'
  $out = (cmd /c "git pull --ff-only 2>&1" | Out-String).Trim()
  $code = $LASTEXITCODE
  Write-Host $out
  if ($code -ne 0) {
    if ($out -match 'would be overwritten|unmerged|not concluded your merge') {
      throw "Des fichiers du programme ont été modifiés ou ajoutés sur ce PC (leurs noms sont ci-dessus). Envoyez une photo de cette fenêtre."
    } elseif ($out -match 'Could not resolve host|Failed to connect|timed out|Could not connect|Connection was reset|unable to access') {
      throw "Impossible de joindre GitHub. Vérifiez la connexion internet puis relancez."
    } elseif ($out -match 'Repository not found|Authentication failed|could not read Username|Permission denied') {
      throw "Ce PC n'est pas connecté au bon compte GitHub. Relancez et connectez-vous dans la fenêtre GitHub."
    } elseif ($out -match 'fast-forward|diverg') {
      throw "Des modifications ont été enregistrées sur ce PC sans être publiées. N'effacez rien et envoyez une photo de cette fenêtre."
    }
    throw "La mise à jour a échoué. Envoyez une photo de cette fenêtre."
  }
  $after = (git rev-parse HEAD).Trim()
  # Composants manquants (installation interrompue la dernière fois) : on les installe même sans nouveauté
  cmd /c "npm ls --omit=dev >nul 2>&1"
  $missing = $LASTEXITCODE -ne 0
  if ($before -eq $after -and -not $missing) { Write-Host 'Gestion est déjà à jour.' -ForegroundColor Green; return }

  if ($before -ne $after) {
    Write-Host ''
    Write-Host 'Nouveautés :' -ForegroundColor Cyan
    git log --pretty=format:'  - %s' "$before..$after"
    Write-Host ''
  }

  $changed = git diff --name-only $before $after
  if ($missing -or $changed -match '^package(-lock)?\.json$') {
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
