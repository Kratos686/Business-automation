@echo off
REM Launch the legacy AMEERA assistant and the business platform.
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (
    set "PYTHON=%~dp0\.venv\Scripts\python.exe"
) else if exist ".venv-1\Scripts\python.exe" (
    set "PYTHON=%~dp0\.venv-1\Scripts\python.exe"
) else (
    where python >nul 2>nul
    if errorlevel 1 (
        echo Python was not found. Install Python or create the project virtual environment.
        pause
        exit /b 1
    )
    set "PYTHON=python"
)

where npm >nul 2>nul
if errorlevel 1 (
    echo Node.js and npm are required to build the AMEERA business interface.
    pause
    exit /b 1
)

call "%PYTHON%" -c "import fastapi, sqlalchemy, alembic, pwdlib, jwt, slowapi, reportlab, httpx"
if errorlevel 1 (
    echo Installing AMEERA business API dependencies...
    call "%PYTHON%" -m pip install -r requirements-business.txt
    if errorlevel 1 (
        echo Could not install AMEERA business API dependencies.
        pause
        exit /b 1
    )
)

pushd "%~dp0frontend"
if not exist "node_modules\.bin\vite.cmd" (
    call npm install
    if errorlevel 1 (
        popd
        echo Could not install AMEERA frontend dependencies.
        pause
        exit /b 1
    )
)
call npm run build
if errorlevel 1 (
    popd
    echo Could not build the AMEERA business interface.
    pause
    exit /b 1
)
popd

curl.exe --fail --silent http://localhost:5000/_health >nul 2>nul
if not errorlevel 1 goto server_ready

start "AMEERA Server" cmd /k ""%PYTHON%" -m backend.server"

for /L %%i in (1,1,30) do (
    curl.exe --fail --silent http://localhost:5000/_health >nul 2>nul
    if not errorlevel 1 goto server_ready
    timeout /t 1 /nobreak >nul
)

echo AMEERA backend did not become ready at http://localhost:5000.
echo Check the AMEERA Server window for the startup error.
pause
exit /b 1

:server_ready
curl.exe --fail --silent http://localhost:5000/voice/transcribe >nul 2>nul
if errorlevel 1 (
    echo The AMEERA backend is running, but it does not support local voice transcription.
    echo Close the existing AMEERA Server window with Ctrl+C, then run launch_ameera.bat again.
    pause
    exit /b 1
)

curl.exe --fail --silent http://localhost:8000/_health >nul 2>nul
if errorlevel 1 (
    start "AMEERA Business API" cmd /k ""%PYTHON%" -m alembic upgrade head && "%PYTHON%" -m uvicorn business_api.main:app --host localhost --port 8000"
)

for /L %%i in (1,1,45) do (
    curl.exe --fail --silent http://localhost:8000/_health >nul 2>nul
    if not errorlevel 1 goto business_api_ready
    timeout /t 1 /nobreak >nul
)

echo AMEERA Business API did not become ready at http://localhost:8000.
echo Check the AMEERA Business API window for migration or startup errors.
pause
exit /b 1

:business_api_ready
start "AMEERA Business UI" "http://localhost:8000"
exit /b
