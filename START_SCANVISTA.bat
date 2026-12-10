@echo off
rem ScanVista - start the local stack (app + database + nightly backup) on this PC.
rem Double-click it. Safe to run again at any time.
setlocal
cd /d "%~dp0"
title ScanVista

if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo A settings file .env was created. Set the passwords and APP_URL in it, save, close Notepad,
  echo then run START_SCANVISTA.bat again.
  notepad ".env"
  exit /b 0
)
findstr /c:"change-me" ".env" >nul && (
  echo .env still contains "change-me" values. Edit .env, then run this again.
  notepad ".env"
  exit /b 1
)

docker info >nul 2>&1
if not errorlevel 1 goto dockerup
echo Starting Docker Desktop ...
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
set /a tries=0
:waitdocker
timeout /t 5 /nobreak >nul
docker info >nul 2>&1
if not errorlevel 1 goto dockerup
set /a tries+=1
if %tries% lss 36 goto waitdocker
echo Docker Desktop did not start. Open it by hand, wait until it says "running", and try again.
pause
exit /b 1
:dockerup

docker image inspect scanvista-app:latest >nul 2>&1
if errorlevel 1 (
  if exist "scanvista-images.tar" (
    echo Loading images from scanvista-images.tar ^(offline install^) ...
    docker load -i scanvista-images.tar || goto failed
  ) else (
    echo Building the ScanVista app image. The first time this needs internet and takes a few minutes ...
    docker compose --profile local build app || goto failed
  )
)

echo Starting ScanVista ...
docker compose --profile local up -d || goto failed

echo Waiting for the app to answer ...
set /a tries=0
:waitapp
timeout /t 3 /nobreak >nul
powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 http://localhost:3000/api/health).StatusCode } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 goto ready
set /a tries+=1
if %tries% lss 60 goto waitapp
echo The app did not answer within 3 minutes. Logs: docker compose --profile local logs app
pause
exit /b 1

:ready
echo.
echo ScanVista is running:  http://localhost:3000
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notlike 'vEthernet*' } | ForEach-Object { '  from other PCs:  http://' + $_.IPAddress + ':3000' }"
echo.
echo It starts again by itself after a reboot (Docker Desktop must be set to start at login).
start "" http://localhost:3000
timeout /t 10
exit /b 0

:failed
echo Something went wrong. See the messages above.
pause
exit /b 1
