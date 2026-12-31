@echo off
set "ROOT=%~dp0.."
cd /d "%ROOT%"
set "PY=%ROOT%\.venv\Scripts\python.exe"
if not exist "%ROOT%\.venv\ready.txt" goto nodeps
echo Generating 20 base samples into input ...
"%PY%" -u "%ROOT%\make_input.py"
if errorlevel 1 goto fail
echo Done. Base_to3.zip is in input.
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
