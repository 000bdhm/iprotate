@echo off
:: Auto-elevate to admin
net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~dpnx0' -WorkingDirectory '%~dp0' -Verb RunAs"
    exit /b
)

:: Kill any old tor processes
taskkill /IM tor.exe /F >nul 2>&1
timeout /t 2 /nobreak >nul

:: Paths (relative to project root)
set "TOR_EXE=%~dp0.tor-bin\tor.exe"
set "TOR_DIR=%~dp0.tor-bin"
set "TOR_DATA=%~dp0.tor-data"
set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

if not exist "%TOR_DATA%" mkdir "%TOR_DATA%"

:: Write proper torrc
echo SocksPort 9050 > "%TOR_DIR%\torrc"
echo DataDirectory %TOR_DATA% >> "%TOR_DIR%\torrc"
echo Log notice file %TOR_DATA%\tor.log >> "%TOR_DIR%\torrc"

:: Check if Tor is already running
netstat -ano | findstr :9050 | findstr LISTENING >nul 2>&1
if %errorlevel% neq 0 (
    start /B "" "%TOR_EXE%" -f "%TOR_DIR%\torrc" >nul 2>&1
    powershell -Command "$ok=$false; for ($i=0; $i -lt 30; $i++) { Start-Sleep 1; if (Select-String -Path '%~dp0.tor-data\tor.log' -Pattern '100%%' -Quiet) { $ok=$true; break } }; if (-not $ok) { Write-Host 'WARNING: Tor bootstrap timeout' }"
)

netsh winhttp set proxy proxy-server="socks=127.0.0.1:9050" bypass-list="localhost;127.*;10.*;192.168.*" >nul
REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyEnable /t REG_DWORD /d 1 /f >nul
REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyServer /t REG_SZ /d "socks=127.0.0.1:9050" /f >nul
REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyOverride /t REG_SZ /d "localhost;127.*;10.*;192.168.*" /f >nul

REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Group Policy\Scripts\Logoff\0" /v Script /t REG_SZ /d "powershell.exe -ExecutionPolicy Bypass -File \"%SCRIPT_DIR%\cleanup.ps1\"" /f >nul 2>&1
REG ADD "HKCU\Software\Microsoft\Windows\CurrentVersion\Group Policy\Scripts\Logoff\0" /v IsPowershell /t REG_DWORD /d 1 /f >nul 2>&1

cd /d "%SCRIPT_DIR%"
node bin\iprotate.js start

powershell -ExecutionPolicy Bypass -File "%SCRIPT_DIR%\cleanup.ps1" >nul 2>&1
pause
