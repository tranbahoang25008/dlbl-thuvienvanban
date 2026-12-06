@echo off
chcp 65001 >nul
echo =====================================================================
echo   DOI MAT KHAU & DONG GOI LAI DU AN VERCEL: dlbl-thuvienvanban
echo =====================================================================
echo.
cd /d "%~dp0"
python "scripts\build_vercel.py"
if %errorlevel% neq 0 (
    echo [LOI] Dong goi that bai.
    pause
    exit /b 1
)
echo.
echo [THANH CONG] Da cap nhat index.html va data.enc!
echo Hay day thu muc 'dlbl-thuvienvanban' len Vercel/GitHub de cap nhat web.
pause
