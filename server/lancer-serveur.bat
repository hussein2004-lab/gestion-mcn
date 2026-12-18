@echo off
REM Boucle : si le serveur s'arrete (erreur, coupure), il redemarre apres 5 secondes.
cd /d "%~dp0.."
title Gestion - serveur (ne pas fermer)
:boucle
node server\index.js
echo Le serveur s'est arrete. Redemarrage dans 5 secondes...
timeout /t 5 /nobreak >nul
goto boucle
