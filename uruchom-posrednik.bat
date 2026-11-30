@echo off
chcp 65001 >nul
title Posrednik generatora map
cd /d "%~dp0"
python posrednik\lokalny.py
if errorlevel 1 (
  echo.
  echo Nie udalo sie uruchomic. Sprawdz, czy Python jest zainstalowany i czy port 8787 nie jest zajety.
  pause
)
