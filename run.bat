@echo off
rem MWS Charts (with Market Lab at /lab): http://127.0.0.1:8860  (Ctrl+C stops everything)
rem First run creates .venv and installs requirements.txt. Settings: optional .env file (see .env.example).
setlocal EnableDelayedExpansion
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  where py >nul 2>nul && (py -3 -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" && py -3 -m venv .venv)
  if not exist ".venv\Scripts\python.exe" (
    python -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" && python -m venv .venv
  )
  if not exist ".venv\Scripts\python.exe" (
    echo MWS Charts needs Python 3.11 or newer: https://www.python.org/downloads/  ^(tick "Add python.exe to PATH"^)
    exit /b 1
  )
  echo Installing Python packages ^(requirements.txt^) ...
  ".venv\Scripts\python.exe" -m pip install -q --upgrade pip
  ".venv\Scripts\python.exe" -m pip install -q -r requirements.txt || exit /b 1
)

if exist ".env" (
  for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do if not "%%B"=="" set "%%A=%%B"
)
if "%MWS_HOST%"=="" set "MWS_HOST=127.0.0.1"
if "%MWS_PORT%"=="" set "MWS_PORT=8860"

echo MWS Charts: http://%MWS_HOST%:%MWS_PORT%
".venv\Scripts\python.exe" -m uvicorn server.main:app --host %MWS_HOST% --port %MWS_PORT% --log-level warning --timeout-graceful-shutdown 3
