<# : partie batch (ne pas modifier ces lignes)
@echo off
REM Installe Gestion sur un nouveau PC : Git, Node.js, le programme depuis GitHub, les raccourcis.
REM Il suffit de copier CE SEUL FICHIER sur le nouveau PC (cle USB, e-mail...) et de double-cliquer dessus.
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex (Get-Content -LiteralPath '%~f0' -Raw -Encoding UTF8)"
pause
exit /b
#>

$ErrorActionPreference = 'Stop'
$Repo = 'https://github.com/hussein2004-lab/gestion-mcn.git'
# GESTION_DIR / GESTION_DESKTOP : uniquement pour tester l'installation dans un autre dossier
$Desk = if ($env:GESTION_DESKTOP) { $env:GESTION_DESKTOP } else { [Environment]::GetFolderPath('Desktop') }
$Dest = if ($env:GESTION_DIR) { $env:GESTION_DIR } else { Join-Path $Desk 'Gestion-Mcn' }

function Write-Step($t) { Write-Host ''; Write-Host "==> $t" -ForegroundColor Cyan }
function Update-PathEnv {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Install-WithWinget($id, $name) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "winget est introuvable. Installez $name à la main puis relancez ce fichier."
  }
  Write-Host "Installation de $name (une fenêtre Windows peut demander l'autorisation)..."
  winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements
  Update-PathEnv
}
function New-Shortcut($path, $target, $arguments, $style) {
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
  $s.TargetPath = $target; $s.Arguments = $arguments; $s.WorkingDirectory = $Dest
  if ($style) { $s.WindowStyle = $style }
  $s.IconLocation = "$env:SystemRoot\System32\shell32.dll,43"
  $s.Save()
}

# Journal de l'installation sur le Bureau : à envoyer en cas de problème
$Log = Join-Path $Desk 'Gestion-installation-journal.txt'
try { Start-Transcript -Path $Log -Force | Out-Null } catch {}

try {
  Write-Host 'INSTALLATION DE GESTION SUR CE PC' -ForegroundColor Green
  Write-Host "Windows : $([Environment]::OSVersion.VersionString) | Utilisateur : $env:USERNAME | $(Get-Date)"

  # 1. Git
  Write-Step 'Git'
  if (Get-Command git -ErrorAction SilentlyContinue) { Write-Host 'Git est déjà installé.' }
  else {
    Install-WithWinget 'Git.Git' 'Git'
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "Git ne s'est pas installé. Installez-le depuis https://git-scm.com puis relancez." }
  }

  # 2. Node.js 22 ou plus (nécessaire pour la base de données intégrée)
  Write-Step 'Node.js'
  $major = 0
  if (Get-Command node -ErrorAction SilentlyContinue) { $major = [int]((node -v) -replace '^v(\d+).*', '$1') }
  if ($major -ge 22) { Write-Host "Node.js $(node -v) est déjà installé." }
  else {
    Install-WithWinget 'OpenJS.NodeJS.LTS' 'Node.js'
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js ne s'est pas installé. Installez-le depuis https://nodejs.org (bouton LTS) puis relancez." }
  }

  # 3. Le programme depuis GitHub
  Write-Step "Téléchargement du programme dans $Dest"
  if (Test-Path (Join-Path $Dest '.git')) {
    Write-Host 'Gestion est déjà installé ici : mise à jour à la place.'
    git -C $Dest pull --ff-only
  } elseif (Test-Path $Dest) {
    throw "Le dossier $Dest existe déjà mais ne vient pas de GitHub. Renommez-le (ex. Gestion-Mcn-ancien) puis relancez."
  } else {
    Write-Host 'Si une fenêtre GitHub s''ouvre, connectez-vous avec le compte GitHub qui a accès au projet.'
    git clone $Repo $Dest
    if ($LASTEXITCODE -ne 0) { throw 'Le téléchargement depuis GitHub a échoué (connexion internet ou compte GitHub).' }
  }

  # 4. Dépendances
  Write-Step 'Installation des composants (npm install)'
  Push-Location $Dest
  npm install --no-audit --no-fund
  $ok = $LASTEXITCODE -eq 0
  Pop-Location
  if (-not $ok) { throw 'npm install a échoué (vérifiez la connexion internet).' }

  # 5. Restaurer une sauvegarde (facultatif)
  Write-Step 'Données'
  $dataDb = Join-Path $Dest 'data\quincaillerie.db'
  if (Test-Path $dataDb) { Write-Host 'Des données existent déjà sur ce PC : on les garde.' }
  else {
    Write-Host 'Pour reprendre les données d''un autre PC, glissez ici un fichier de sauvegarde'
    Write-Host '(gestion-AAAA-MM-JJ.db, dans le dossier « sauvegardes » ou téléchargé depuis Paramètres > Sauvegardes).'
    $bk = (Read-Host 'Fichier de sauvegarde (ou Entrée pour commencer avec des données vides)').Trim().Trim('"')
    if ($bk) {
      if (-not (Test-Path -LiteralPath $bk)) { throw "Fichier introuvable : $bk" }
      New-Item -ItemType Directory -Force (Join-Path $Dest 'data') | Out-Null
      Copy-Item -LiteralPath $bk $dataDb
      $vapid = Join-Path (Split-Path -LiteralPath $bk) 'vapid.json'
      if (Test-Path -LiteralPath $vapid) { Copy-Item -LiteralPath $vapid (Join-Path $Dest 'data\vapid.json') }
      Write-Host 'Sauvegarde restaurée : mêmes comptes et mêmes mots de passe.' -ForegroundColor Green
    } else {
      Write-Host 'Données vides : à la première ouverture, Gestion demandera de créer le compte du gérant.'
    }
  }

  # 6. Raccourcis
  Write-Step 'Raccourcis sur le Bureau'
  $desk = $Desk
  New-Shortcut (Join-Path $desk 'Gestion.lnk') (Join-Path $Dest 'Demarrer-Gestion.bat') '' 7
  New-Shortcut (Join-Path $desk 'Mettre à jour Gestion.lnk') (Join-Path $Dest 'Mettre-a-jour.bat') '' $null
  Write-Host 'Raccourcis « Gestion » et « Mettre à jour Gestion » créés.'

  $auto = Read-Host 'Lancer Gestion automatiquement à chaque démarrage de Windows ? (O/N)'
  if ($auto -match '^[oOyY]') {
    New-Shortcut (Join-Path ([Environment]::GetFolderPath('Startup')) 'Gestion.lnk') (Join-Path $Dest 'Demarrer-Gestion.bat') '/cache' 7
    Write-Host 'Démarrage automatique activé.'
  }

  # 7. Lancement
  Write-Step 'Lancement de Gestion'
  Start-Process -FilePath (Join-Path $Dest 'Demarrer-Gestion.bat') -WorkingDirectory $Dest -WindowStyle Minimized
  Write-Host ''
  Write-Host 'TERMINÉ. Gestion s''ouvre dans le navigateur (http://localhost:3000).' -ForegroundColor Green
  Write-Host 'Pour recevoir les nouvelles versions : double-cliquer sur « Mettre à jour Gestion ».'
} catch {
  Write-Host ''
  Write-Host "ERREUR : $($_.Exception.Message)" -ForegroundColor Red
  Write-Host ''
  Write-Host "Envoyez le fichier « Gestion-installation-journal.txt » (sur le Bureau) pour que le problème soit corrigé." -ForegroundColor Yellow
} finally {
  try { Stop-Transcript | Out-Null } catch {}
}
