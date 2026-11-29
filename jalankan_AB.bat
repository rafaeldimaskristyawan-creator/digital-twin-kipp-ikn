@echo off
set "QG="
for /d %%D in ("C:\Program Files\QGIS 3.34*") do set "QG=%%D"
call "%QG%\bin\o4w_env.bat"
cd /d "%~dp0"
python scripts\tahapA_olah.py > "hasil\konsol_tahapA.txt" 2>&1
python scripts\tahapB_bangunan.py > "hasil\konsol_tahapB_bangunan.txt" 2>&1
echo ===== SELESAI A + B =====
