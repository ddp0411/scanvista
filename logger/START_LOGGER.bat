@echo off
rem Masibus scanner logger - double-click to start the logger window.
rem   START_LOGGER.bat --nogui            console mode (for Task Scheduler / no desktop)
rem   START_LOGGER.bat --check-platform   test the ScanVista address and API key
setlocal
cd /d "%~dp0"

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY (
  echo Python 3 is not installed. Install it from python.org and tick "Add python.exe to PATH".
  pause
  exit /b 1
)

%PY% -c "import serial, openpyxl" >nul 2>nul
if errorlevel 1 (
  echo Installing pyserial and openpyxl ...
  if exist "%~dp0wheels" (
    rem Offline install from a "wheels" folder next to this file
    %PY% -m pip install --user --no-index --find-links "%~dp0wheels" pyserial openpyxl
  ) else (
    %PY% -m pip install --user pyserial openpyxl
  )
)

if "%~1"=="" (
  rem Window mode, no console window behind it
  if "%PY%"=="py -3" (start "" pyw -3 "%~dp0masibus_logger.py") else (start "" pythonw "%~dp0masibus_logger.py")
  exit /b 0
)
%PY% "%~dp0masibus_logger.py" %*
if errorlevel 1 pause
