@echo off
setlocal EnableExtensions
title iprotate setup

:: This file lives in scripts\, so the project root is one level up.
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
set "TOR_BIN=%ROOT%\.tor-bin"
set "TOR_EXE=%TOR_BIN%\tor.exe"
set "NODE_MSI=%TEMP%\iprotate-node.msi"
set "TOR_ARCHIVE=%TEMP%\iprotate-tor.tar.gz"
set "TOR_EXTRACT=%TEMP%\iprotate-tor-extract"
set "LOG=%ROOT%\setup.log"

echo.
echo  ============================================
echo    iprotate - one-shot installer
echo  ============================================
echo.
echo Log started: %date% %time% > "%LOG%"
call :log "Project root: %ROOT%"

rem ==================== 1. Node.js ====================
call :log "Step 1/3 - Node.js"

node --version >nul 2>&1
if %errorlevel% neq 0 goto :install_node
goto :node_found

:node_found
for /f "delims=" %%V in ('node --version') do set "NODE_VER=%%V"
set /a NODE_MAJOR=0
for /f "tokens=1 delims=v." %%M in ("%NODE_VER%") do set /a NODE_MAJOR=%%M
if %NODE_MAJOR% GEQ 18 (
    call :log "Node.js %NODE_VER% found (ok)"
    goto :npm_step
)
call :log "Node.js %NODE_VER% too old (need 18+), upgrading"
goto :install_node

:install_node
if /i "%PROCESSOR_ARCHITECTURE%"=="AMD64" (set "NODE_ARCH=x64") else (set "NODE_ARCH=x86")
call :log "Downloading Node.js installer (%NODE_ARCH%)..."
echo    Downloading Node.js installer...
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/v24.19.0/node-v24.19.0-%NODE_ARCH%.msi' -OutFile '%NODE_MSI%' -TimeoutSec 300; exit 0 } catch { Write-Host $_.Exception.Message; exit 1 }"
if errorlevel 1 goto :node_fail
call :log "Installing Node.js silently (approve the UAC prompt if shown)"
echo    Installing Node.js... (if a permission prompt appears, click Yes)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$m='%NODE_MSI%'; $q=[char]34; Start-Process -FilePath 'msiexec.exe' -ArgumentList ('/i',($q+$m+$q),'/qn','/norestart') -Verb RunAs -Wait"
del "%NODE_MSI%" >nul 2>&1
set "PATH=%ProgramFiles%\nodejs;%PATH%"
node --version >nul 2>&1
if errorlevel 1 goto :node_fail
for /f "delims=" %%V in ('node --version') do set "NODE_VER=%%V"
call :log "Node.js %NODE_VER% installed"
goto :npm_step

:node_fail
call :log "ERROR: Node.js install failed"
echo.
echo    FAILED to install Node.js.
echo      - check your internet connection, then re-run setup.bat
echo      - or install Node.js LTS manually from https://nodejs.org
echo    Full log saved to: %LOG%
echo.
pause
exit /b 1

rem ==================== 2. npm dependencies ====================
:npm_step
call :log "Step 2/3 - npm dependencies"
echo    Installing npm dependencies...
pushd "%ROOT%"
call npm ci --omit=dev --no-audit --no-fund 2>nul
if errorlevel 1 call npm install --omit=dev --no-audit --no-fund
if errorlevel 1 (
    call :log "ERROR: dependency install failed"
    popd
    goto :npm_fail
)
popd
call :log "npm dependencies installed"
goto :tor_step

:npm_fail
call :log "ERROR: npm install failed"
echo.
echo    FAILED: npm install. Check internet connection and re-run.
echo    Full log saved to: %LOG%
echo.
pause
exit /b 1

rem ==================== 3. Tor ====================
:tor_step
call :log "Step 3/3 - Tor"
if exist "%TOR_EXE%" (
    call :log "tor.exe already present"
    goto :verify
)

call :log "Looking for Tor Browser install..."
set "TOR_FOUND="
for %%P in (
    "%LOCALAPPDATA%\Tor Browser\Browser\TorBrowser\Tor\tor.exe"
    "C:\Program Files\Tor Browser\Browser\TorBrowser\Tor\tor.exe"
    "C:\Program Files (x86)\Tor Browser\Browser\TorBrowser\Tor\tor.exe"
) do (
    if exist %%P (
        call :log "Found Tor Browser: %%~P"
        if not exist "%TOR_BIN%" mkdir "%TOR_BIN%"
        copy /y "%%~dpPtor.exe" "%TOR_EXE%" >nul
        copy /y "%%~dpP*.dll" "%TOR_BIN%\" >nul
        set "TOR_FOUND=1"
    )
)
if defined TOR_FOUND (
    call :log "tor.exe copied from Tor Browser"
    goto :verify
)

call :log "Downloading Tor expert bundle..."
if /i "%PROCESSOR_ARCHITECTURE%"=="AMD64" (set "TOR_ARCH=x86_64") else (set "TOR_ARCH=i686")
set "DL_OK="
for %%U in (
    "https://www.torproject.org/dist/torbrowser/15.0.19/tor-expert-bundle-windows-%TOR_ARCH%-15.0.19.tar.gz"
    "https://archive.torproject.org/tor-package-archive/torbrowser/15.0.19/tor-expert-bundle-windows-%TOR_ARCH%-15.0.19.tar.gz"
    "https://www.torproject.org/dist/torbrowser/14.0.3/tor-expert-bundle-windows-%TOR_ARCH%-14.0.3.tar.gz"
    "https://archive.torproject.org/tor-package-archive/torbrowser/14.0.3/tor-expert-bundle-windows-%TOR_ARCH%-14.0.3.tar.gz"
) do (
    call :log "Trying %%~U"
    powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -UseBasicParsing -Uri '%%~U' -OutFile '%TOR_ARCHIVE%' -TimeoutSec 180; exit 0 } catch { exit 1 }"
    if not errorlevel 1 (
        set "DL_OK=1"
        call :log "Downloaded Tor bundle"
        goto :tor_extract
    )
)
goto :tor_manual

:tor_extract
call :log "Extracting Tor archive..."
echo    Extracting...
if exist "%TOR_EXTRACT%" rmdir /s /q "%TOR_EXTRACT%"
mkdir "%TOR_EXTRACT%"
tar -xzf "%TOR_ARCHIVE%" -C "%TOR_EXTRACT%"
if errorlevel 1 goto :tor_manual

set "FOUND_TOR="
for /r "%TOR_EXTRACT%" %%F in (tor.exe) do if not defined FOUND_TOR if exist "%%F" set "FOUND_TOR=%%F"
if not defined FOUND_TOR goto :tor_manual
if not exist "%FOUND_TOR%" goto :tor_manual

if not exist "%TOR_BIN%" mkdir "%TOR_BIN%"
copy /y "%FOUND_TOR%" "%TOR_EXE%" >nul
if errorlevel 1 goto :tor_manual
if not exist "%TOR_EXE%" goto :tor_manual
for %%F in ("%FOUND_TOR%") do set "TOR_SRC_DIR=%%~dpF"
copy /y "%TOR_SRC_DIR%*.dll" "%TOR_BIN%\" >nul 2>&1
del "%TOR_ARCHIVE%" >nul 2>&1
rmdir /s /q "%TOR_EXTRACT%" >nul 2>&1
call :log "tor.exe installed: %TOR_EXE%"
goto :verify

:tor_manual
call :log "WARNING: could not install Tor automatically"
echo.
echo    Could not install Tor automatically.
echo    Download it from https://www.torproject.org/download/
echo    and place tor.exe (with its DLL files) into:
echo      %TOR_BIN%
echo.

rem ==================== Done ====================
:verify
call :log "Verify project structure"
if not exist "%ROOT%\bin\iprotate.js" call :log "WARNING: bin\iprotate.js missing"
echo.
echo  ============================================
echo    Setup finished
echo  ============================================
echo    Next step: double-click scripts\start.bat
echo    Or run:  node bin\iprotate.js --help
echo.
echo    Full log saved to: %LOG%
echo.
pause
exit /b 0

rem ==================== helper ====================
:log
echo [setup] %~1
echo %~1 >> "%LOG%"
exit /b
