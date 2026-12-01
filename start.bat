@echo off
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  start "LUMI Web App" http://localhost:8000
  py -m http.server 8000
  goto :eof
)
where python >nul 2>nul
if %errorlevel%==0 (
  start "LUMI Web App" http://localhost:8000
  python -m http.server 8000
  goto :eof
)
echo Python is not installed. Install Python 3 and try again.
pause
