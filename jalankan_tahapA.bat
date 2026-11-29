@echo off
rem Menjalankan scripts\tahapA_olah.py memakai PDAL + GDAL bawaan QGIS
set "QG="
for /d %%D in ("C:\Program Files\QGIS 3.44*") do set "QG=%%D"
if not defined QG for /d %%D in ("C:\Program Files\QGIS 3.34*") do set "QG=%%D"
if not defined QG (
  echo QGIS tidak ditemukan di C:\Program Files
  pause
  exit /b 1
)
echo Memakai QGIS di: %QG%
call "%QG%\bin\o4w_env.bat"
cd /d "%~dp0"
python scripts\tahapA_olah.py
echo.
echo ===== SELESAI (lihat hasil\log_tahapA.txt) =====
pause
