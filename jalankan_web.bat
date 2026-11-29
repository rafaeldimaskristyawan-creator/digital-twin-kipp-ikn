@echo off
rem Menjalankan aplikasi Digital Twin di http://localhost:8000
set "QG="
for /d %%D in ("C:\Program Files\QGIS 3.34*") do set "QG=%%D"
if defined QG call "%QG%\bin\o4w_env.bat"
cd /d "%~dp0web"
start "" http://localhost:8000
echo Server berjalan di http://localhost:8000  (tutup jendela ini untuk berhenti)
python -m http.server 8000
