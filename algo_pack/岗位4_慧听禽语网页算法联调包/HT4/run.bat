@echo off
cd /d "%~dp0"
set "PY=.venv\Scripts\python.exe"
if exist "%PY%" goto check
where py >nul 2>nul || goto defaultpy
py -3.12 -c "import struct,sys;sys.exit(struct.calcsize('P')!=8)" >nul 2>nul || goto defaultpy
py -3.12 -m venv .venv
if errorlevel 1 goto fail
goto check
:defaultpy
python -c "import sys,struct; print(sys.version);sys.exit(not ((3,11) <= sys.version_info[:2] <= (3,14) and struct.calcsize('P')==8))"
if errorlevel 1 goto version
python -m venv .venv
if errorlevel 1 goto fail
:check
if exist ".venv\ready.txt" goto run
echo Installing packages (using Aliyun mirror). Please wait...
"%PY%" -m pip install -i https://mirrors.aliyun.com/pypi/simple/ --trusted-host mirrors.aliyun.com --only-binary=:all: --disable-pip-version-check --timeout 90 -r requirements.txt
if errorlevel 1 goto fail
"%PY%" -m pip check
if errorlevel 1 goto fail
echo OK>".venv\ready.txt"
:run
"%PY%" -u app.py
if errorlevel 1 goto fail
echo Done. See output.
pause
exit /b 0
:version
echo Please use 64-bit Python 3.12. See README.
:fail
echo Please send a screenshot of this window to your teacher.
pause
exit /b 1
