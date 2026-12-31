@echo off
set "ROOT=%~dp0.."
cd /d "%ROOT%"
set "PY=%ROOT%\.venv\Scripts\python.exe"
if not exist "%ROOT%\.venv\ready.txt" goto nodeps
echo Step 1: collect reviewed slices into review_train ...
"%PY%" -u "%ROOT%\collect_review.py"
if errorlevel 1 goto fail
echo Step 2: retrain model with reviewed slices ...
"%PY%" -u "%ROOT%\feedback.py"
if errorlevel 1 goto fail
echo Done. forest3.npz updated, previous model saved as forest3_prev.npz.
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
