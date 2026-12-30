@echo off
rem Harness shim: host capability bridge CLI (call host tools from any CLI agent).
rem Kept in tools/cli-shims and placed before python\Scripts in PATH.
setlocal
set "TOOLS=%~dp0.."
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
if not exist "%TOOLS%\python\python.exe" goto usepython
"%TOOLS%\python\python.exe" -S "%TOOLS%\harness-tool-bridge.py" %*
exit /b %ERRORLEVEL%
:usepython
python -S "%TOOLS%\harness-tool-bridge.py" %*
exit /b %ERRORLEVEL%
