@echo off
setlocal
pwsh.exe -NoProfile -File "%~dp0scripts\debian.ps1"
if errorlevel 1 (
  echo Hermes Light could not start. See the message above.
  pause
  exit /b 1
)
