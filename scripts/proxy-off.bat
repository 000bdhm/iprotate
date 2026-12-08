@echo off
setlocal enabledelayedexpansion
netsh winhttp reset proxy
echo [ok] WinHTTP proxy cleared
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyEnable /f
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyServer /f
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyOverride /f
echo [ok] Internet Settings proxy cleared
set HTTP_PROXY=
set HTTPS_PROXY=
set ALL_PROXY=
echo [ok] Environment variables cleared
echo Direct connection restored
