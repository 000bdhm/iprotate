@echo off
setlocal EnableExtensions

:: Auto-elevate to admin
net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~dpnx0' -WorkingDirectory '%~dp0' -Verb RunAs"
    exit /b
)

:: Paths (this file lives in scripts\, so the project root is one level up)
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
set "SCRIPTS=%~dp0"
set "TOR_EXE=%ROOT%\.tor-bin\tor.exe"
set "TOR_DIR=%ROOT%\.tor-bin"
set "TOR_DATA=%ROOT%\.tor-data"

:: Pre-flight checks
if not exist "%TOR_EXE%" (
    echo [ERROR] tor.exe not found at "%TOR_EXE%"
    echo          Run scripts\setup.bat first to install it.
    echo.
    pause
    exit /b 1
)
if not exist "%ROOT%\node_modules" (
    echo [ERROR] node_modules missing. Run scripts\setup.bat first to install dependencies.
    echo.
    pause
    exit /b 1
)

:: Kill any old tor processes
taskkill /IM tor.exe /F >nul 2>&1
timeout /t 2 /nobreak >nul

if not exist "%TOR_DATA%" mkdir "%TOR_DATA%"

:: Write proper torrc
echo SocksPort 9050 > "%TOR_DIR%\torrc"
echo DataDirectory %TOR_DATA% >> "%TOR_DIR%\torrc"
echo Log notice file %TOR_DATA%\tor.log >> "%TOR_DIR%\torrc"

:: Check if Tor is already running
netstat -ano | findstr :9050 | findstr LISTENING >nul 2>&1
if %errorlevel% neq 0 (
    echo Starting Tor...
    if exist "%TOR_DATA%\tor.log" del /q "%TOR_DATA%\tor.log"
    start "iprotate-tor" /MIN "%TOR_EXE%" -f "%TOR_DIR%\torrc"
    powershell -NoProfile -ExecutionPolicy Bypass -Command "$log='%TOR_DATA%\tor.log'; $ok=$false; for ($i=0; $i -lt 120; $i++) { Start-Sleep 1; if (Test-Path $log) { if (Select-String -Path $log -Pattern '100%%' -Quiet) { $ok=$true; break } } }; if (-not $ok) { Write-Host 'WARNING: Tor bootstrap timeout - check .tor-data\tor.log' }"
)

netsh winhttp set proxy proxy-server="socks=127.0.0.1:9050" bypass-list="localhost;127.*;10.*;192.168.*" >nul
REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyEnable /t REG_DWORD /d 1 /f >nul
REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyServer /t REG_SZ /d "socks=127.0.0.1:9050" /f >nul
REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyOverride /t REG_SZ /d "localhost;127.*;10.*;192.168.*" /f >nul

REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Group Policy\Scripts\Logoff\0" /v Script /t REG_SZ /d "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"%SCRIPTS%cleanup.ps1\"" /f >nul 2>&1
REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Group Policy\Scripts\Logoff\0" /v IsPowershell /t REG_DWORD /d 1 /f >nul 2>&1

cd /d "%ROOT%"
node bin\iprotate.js start

powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS%cleanup.ps1" >nul 2>&1
pause
