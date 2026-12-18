@echo off
REM A lancer UNE FOIS sur le PC de la boutique : Gestion demarrera tout seul a l'ouverture de Windows.
REM Pour annuler : Win+R, taper  shell:startup  puis supprimer le raccourci "Gestion".
cd /d "%~dp0"
powershell -NoProfile -Command "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Gestion.lnk'); $s.TargetPath = '%~dp0Demarrer-Gestion.bat'; $s.Arguments = '/cache'; $s.WorkingDirectory = '%~dp0'; $s.WindowStyle = 7; $s.Save()"
if %errorlevel%==0 (
  echo Demarrage automatique installe : Gestion se lancera a chaque ouverture de Windows.
) else (
  echo Echec de l'installation du demarrage automatique.
)
pause
