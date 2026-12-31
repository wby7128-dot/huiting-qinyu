@echo off
set "ROOT=%~dp0.."
cd /d "%ROOT%"
set "PY=%ROOT%\.venv\Scripts\python.exe"
if not exist "%ROOT%\.venv\ready.txt" goto nodeps
"%PY%" -u "%ROOT%\ht3_3class.py"
if errorlevel 1 goto fail
echo Done. See results\_binary_report.html
pause
exit /b 0
:nodeps
echo [Error] Run install_deps.bat first.
pause
exit /b 1
:fail
echo [Error] See the message above. Send a screenshot to your teacher.
pause
exit /b 1
