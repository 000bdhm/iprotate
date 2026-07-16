# Auto-elevate to admin
if (-not ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Start-Process powershell -ArgumentList "-ExecutionPolicy Bypass -File `"$PSCommandPath`"" -Verb RunAs
    exit
}

<#
.SYNOPSIS
    Disables system-wide proxy, restores direct connection
#>

$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "  Disabling System-Wide Proxy" -ForegroundColor Yellow
Write-Host "  ============================" -ForegroundColor Yellow
Write-Host ""

# Clear WinHTTP proxy
netsh winhttp reset proxy
Write-Host "  [OK] WinHTTP proxy cleared" -ForegroundColor Green

# Clear IE/System proxy
$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings"
Set-ItemProperty -Path $regPath -Name ProxyEnable -Value 0 -Type DWord
Remove-ItemProperty -Path $regPath -Name ProxyServer -ErrorAction SilentlyContinue
Remove-ItemProperty -Path $regPath -Name ProxyOverride -ErrorAction SilentlyContinue
Write-Host "  [OK] Internet Settings proxy cleared" -ForegroundColor Green

# Notify system of proxy change
$signature = '[DllImport("wininet.dll", SetLastError=true)]
public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);'
$type = Add-Type -MemberDefinition $signature -Name WinInet -Namespace Win32 -PassThru
$type::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
$type::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
Write-Host "  [OK] System notified of proxy removal" -ForegroundColor Green

# Clear environment variables
Remove-Item Env:\HTTP_PROXY -ErrorAction SilentlyContinue
Remove-Item Env:\HTTPS_PROXY -ErrorAction SilentlyContinue
Remove-Item Env:\ALL_PROXY -ErrorAction SilentlyContinue
Write-Host "  [OK] Environment variables cleared" -ForegroundColor Green

Write-Host ""
Write-Host "  ============================" -ForegroundColor Green
Write-Host "  System-wide proxy DISABLED" -ForegroundColor Green
Write-Host "  Direct connection restored" -ForegroundColor Green
Write-Host "  ============================" -ForegroundColor Green
Write-Host ""
