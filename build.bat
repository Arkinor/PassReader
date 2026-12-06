@echo off
setlocal
cd /d "%~dp0"

if not defined PASSREADER_PYTHON (
    set "PASSREADER_PYTHON=python"
    if exist ".venv\Scripts\python.exe" set "PASSREADER_PYTHON=.venv\Scripts\python.exe"
)

"%PASSREADER_PYTHON%" -m PyInstaller ^
    --noconfirm --onefile --noconsole --name PasswordManager ^
    --workpath "build\pyinstaller" --specpath "build" --distpath "dist" ^
    --icon "%CD%\assets\icon.ico" ^
    --add-data "%CD%\static;static" --add-data "%CD%\assets;assets" ^
    "%CD%\run.py"
if errorlevel 1 exit /b 1
echo Built dist\PasswordManager.exe
