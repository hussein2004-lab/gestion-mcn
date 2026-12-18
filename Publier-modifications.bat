<# : partie batch (ne pas modifier ces lignes)
@echo off
REM Envoie sur GitHub les modifications faites au programme sur CE PC.
REM Ensuite, sur les autres PC : double-cliquer sur Mettre-a-jour.bat.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex (Get-Content -LiteralPath '%~f0' -Raw -Encoding UTF8)"
pause
exit /b
#>

$ErrorActionPreference = 'Stop'
try {
  Write-Host 'PUBLIER LES MODIFICATIONS SUR GITHUB' -ForegroundColor Green
  $changes = git status --porcelain
  if (-not $changes) {
    Write-Host 'Aucune modification à publier sur ce PC.'
  } else {
    Write-Host 'Fichiers modifiés :' -ForegroundColor Cyan
    git status --short
    if (-not (git config user.name)) {
      $n = Read-Host 'Votre nom (une seule fois sur ce PC)'
      git config user.name $n
      git config user.email "$($n -replace '\s','.')@gestion.local"
    }
    $msg = (Read-Host 'Décrivez la modification en quelques mots').Trim()
    if (-not $msg) { $msg = 'Modifications' }
    git add -A
    git commit -q -m $msg
    if ($LASTEXITCODE -ne 0) { throw "L'enregistrement a échoué." }
  }

  # On récupère d'abord ce qui a été publié depuis un autre PC, puis on envoie
  git pull --rebase -q
  if ($LASTEXITCODE -ne 0) { throw 'Conflit avec une modification venue d''un autre PC : demandez à Claude de le résoudre.' }
  git push -q
  if ($LASTEXITCODE -ne 0) { throw "L'envoi vers GitHub a échoué (connexion internet ou compte GitHub)." }
  Write-Host ''
  Write-Host 'PUBLIÉ. Sur les autres PC : double-cliquer sur « Mettre à jour Gestion ».' -ForegroundColor Green
} catch {
  Write-Host ''
  Write-Host "ERREUR : $($_.Exception.Message)" -ForegroundColor Red
}
