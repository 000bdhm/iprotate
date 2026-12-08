@echo off
title Fix IPRotate Proxy Issue
cls
echo ============================================================
echo  IPROTATE PROXY FIX - Restoring Direct Internet Connection
echo ============================================================
echo.

REM Kill any iprotate or Tor processes (optional, may prompt for admin)
taskkill /F /IM tor.exe 2>nul
taskkill /F /IM iprotate.exe 2>nul
echo [ok] Checked for running iprotate/Tor processes

echo.
echo ============================================================
echo  Step 1: Resetting WinHTTP Proxy
echo ============================================================
netsh winhttp reset proxy
if %errorlevel%==0 echo [ok] WinHTTP proxy cleared else echo [!] WinHTTP reset may require admin

echo.
echo ============================================================
echo  Step 2: Clearing Internet Settings Registry
echo ============================================================
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyEnable /f
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyServer /f  
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyOverride /f
echo [ok] Internet Settings proxy cleared

echo.
echo ============================================================
echo  Step 3: Clearing Environment Variables
echo ============================================================
set HTTP_PROXY=
set HTTPS_PROXY=
set ALL_PROXY=
for /f "tokens=2 delims==" %%a in ('reg query "HKCU\Environment" /v HTTP_PROXY 2^>nul ^| findstr "REG_SZ"') do (
    reg delete "HKCU\Environment" /v HTTP_PROXY /f 2>nul
)
for /f "tokens=2 delims==" %%a in ('reg query "HKCU\Environment" /v HTTPS_PROXY 2^>nul ^| findstr "REG_SZ"') do (
    reg delete "HKCU\Environment" /v HTTPS_PROXY /f 2>nul
)
for /f "tokens=2 delims==" %%a in ('reg query "HKCU\Environment" /v ALL_PROXY 2^>nul ^| findstr "REG_SZ"') do (
    reg delete "HKCU\Environment" /v ALL_PROXY /f 2>nul
)
echo [ok] Environment variables cleared

echo.
echo ============================================================
echo  Step 4: Notifying System of Proxy Removal
echo ============================================================
for %%a in ("wininet.dll") do (
    for /f "tokens=3" %%b in ('where wininet.dll') do (
        set WININET_PATH=%%b
    )
)
if defined WININET_PATH (
    python -c "import ctypes; ctypes.windll.wininet.InternetSetOption(None, 39, None, 0); ctypes.windll.wininet.InternetSetOption(None, 37, None, 0)" 2>nul
    echo [ok] System notified of proxy removal
) else (
    echo [!] Could not find wininet.dll - skipping system notification
)

echo.
echo ============================================================
echo  DONE! Your direct connection should now be restored
echo ============================================================
echo.
echo Please restart your browser if it was using the proxy.
echo If you still can't connect, please restart your computer.
echo.
pause
