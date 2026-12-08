<#
.SYNOPSIS
    Disable the system-wide proxy and restore a direct connection.

.DESCRIPTION
    Standalone equivalent of `iprotate proxy-off`. Requires an elevated
    PowerShell; the script re-launches itself when needed.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)

if (-not $isAdmin) {
    Start-Process powershell -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"") -Verb RunAs
    exit
}

Write-Host ""
Write-Host "  Disabling system-wide proxy" -ForegroundColor Yellow
Write-Host "  ===========================" -ForegroundColor Yellow
Write-Host ""

netsh winhttp reset proxy | Out-Null
Write-Host "  [ok] WinHTTP proxy cleared" -ForegroundColor Green

$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings"
Set-ItemProperty -Path $regPath -Name ProxyEnable -Value 0 -Type DWord
Remove-ItemProperty -Path $regPath -Name ProxyServer -ErrorAction SilentlyContinue
Remove-ItemProperty -Path $regPath -Name ProxyOverride -ErrorAction SilentlyContinue
Write-Host "  [ok] Internet Settings proxy cleared" -ForegroundColor Green

$signature = '[DllImport("wininet.dll", SetLastError=true)]'
$signature += 'public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);'
$winInet = Add-Type -MemberDefinition $signature -Name WinInet -Namespace Win32 -PassThru
$winInet::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
$winInet::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
Write-Host "  [ok] System notified of the proxy removal" -ForegroundColor Green

Remove-Item Env:\HTTP_PROXY -ErrorAction SilentlyContinue
Remove-Item Env:\HTTPS_PROXY -ErrorAction SilentlyContinue
Remove-Item Env:\ALL_PROXY -ErrorAction SilentlyContinue
Write-Host "  [ok] Proxy environment variables cleared" -ForegroundColor Green

Write-Host ""
Write-Host "  Direct connection restored" -ForegroundColor Green
Write-Host ""
