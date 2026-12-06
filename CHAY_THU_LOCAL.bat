@echo off
chcp 65001 >nul
echo =====================================================================
echo   CHAY THU DU AN dlbl-thuvienvanban TAI: http://localhost:8090
echo =====================================================================
cd /d "%~dp0"
start "" "http://localhost:8090"
python -m http.server 8090 --bind 127.0.0.1
