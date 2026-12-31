@echo off
set "ROOT=%~dp0.."
cd /d "%ROOT%"
set "PY=%ROOT%\.venv\Scripts\python.exe"

if not exist "%PY%" (
  echo Creating virtual environment .venv ...
  where py >nul 2>nul && (py -3.12 -m venv "%ROOT%\.venv") || (python -m venv "%ROOT%\.venv")
  if errorlevel 1 goto fail
)
if not exist "%PY%" goto fail

echo Installing dependencies from requirements.txt ...
"%PY%" -m pip install --only-binary=:all: --disable-pip-version-check --timeout 60 -r "%ROOT%\requirements.txt"
if errorlevel 1 goto fail
"%PY%" -m pip check
if errorlevel 1 goto fail
echo OK>"%ROOT%\.venv\ready.txt"
echo Done. Dependencies are ready.
pause
exit /b 0
:fail
echo [Error] Setup failed. Send a screenshot of this window to your teacher.
pause
exit /b 1
