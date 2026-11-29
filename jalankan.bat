@echo off
rem Pemakaian: jalankan.bat scripts\nama_script.py
rem Menjalankan script Python memakai PDAL + GDAL bawaan QGIS
set "QG="
for /d %%D in ("C:\Program Files\QGIS 3.34*") do set "QG=%%D"
if not defined QG for /d %%D in ("C:\Program Files\QGIS 3.*") do set "QG=%%D"
if not defined QG (
  echo QGIS tidak ditemukan di C:\Program Files
  pause
  exit /b 1
)
call "%QG%\bin\o4w_env.bat"
cd /d "%~dp0"
if not exist hasil mkdir hasil
python %1 > "hasil\konsol_%~n1.txt" 2>&1
type "hasil\konsol_%~n1.txt"
echo.
echo ===== SELESAI: %1 =====
pause
