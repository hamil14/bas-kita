@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\update-data.ps1"
if %ERRORLEVEL% NEQ 0 (
  echo.
  echo Terjadi kesalahan saat memproses data. Periksa pesan di atas.
)
echo.
pause
