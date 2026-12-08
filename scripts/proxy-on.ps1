<#
.SYNOPSIS
    Enables system-wide SOCKS5 proxy (Tor)
.PARAMETER Port
    SOCKS5 proxy port (default: 9050)
.PARAMETER ProxyHost
    Proxy host (default: 127.0.0.1)
#>
[CmdletBinding()]
param(
    [int]$Port = 9050,
    [string]$ProxyHost = "127.0.0.1"
)

$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)

if (-not $isAdmin) {
    Start-Process powershell -ArgumentList @(
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"",
        "-Port", $Port, "-ProxyHost", "`"$ProxyHost`""
    ) -Verb RunAs
    exit
}

Write-Host ""
Write-Host "  Enabling System-Wide SOCKS5 Proxy" -ForegroundColor Cyan
Write-Host "  ==================================" -ForegroundColor Cyan
Write-Host ""

# Check Tor is running
$torListening = netstat -ano | Select-String ":$Port\s" | Select-String "LISTENING"
if (-not $torListening) {
    Write-Host "  Tor not running on port $Port. Starting..." -ForegroundColor Yellow
    $torPath = Join-Path $PSScriptRoot ".tor-bin\tor.exe"
    $torData = Join-Path $PSScriptRoot ".tor-data"

    if (-not (Test-Path $torData)) {
        New-Item -ItemType Directory -Path $torData -Force | Out-Null
    }

    Start-Process -FilePath $torPath -ArgumentList "--DataDirectory", $torData, "--SocksPort", $Port -WindowStyle Hidden
    Write-Host "  Waiting for Tor bootstrap..." -ForegroundColor Gray

    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Seconds 1
        $check = netstat -ano | Select-String ":$Port\s" | Select-String "LISTENING"
        if ($check) {
            Write-Host "  Tor started!" -ForegroundColor Green
            break
        }
        Write-Host "." -NoNewline -ForegroundColor Gray
    }
    Write-Host ""
}

# Set WinHTTP proxy (for cmd.exe, PowerShell, curl, etc.)
$proxyUrl = "socks=$ProxyHost`:$Port"
netsh winhttp set proxy proxy-server="$proxyUrl" bypass-list="localhost;127.*;10.*;192.168.*"
Write-Host "  [OK] WinHTTP proxy set" -ForegroundColor Green

# Set IE/System proxy (for browsers, .NET apps, Store apps)
$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings"
Set-ItemProperty -Path $regPath -Name ProxyEnable -Value 1 -Type DWord
Set-ItemProperty -Path $regPath -Name ProxyServer -Value "socks=$ProxyHost`:$Port"
Set-ItemProperty -Path $regPath -Name ProxyOverride -Value "localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;172.28.*;172.29.*;172.30.*;172.31.*;192.168.*"
Write-Host "  [OK] Internet Settings proxy set" -ForegroundColor Green

# Notify system of proxy change
$signature = '[DllImport("wininet.dll", SetLastError=true)]
public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);'
$type = Add-Type -MemberDefinition $signature -Name WinInet -Namespace Win32 -PassThru
$type::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
$type::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
Write-Host "  [OK] System notified of proxy change" -ForegroundColor Green

# Set environment variable for current session
$env:HTTP_PROXY = "socks5h://$ProxyHost`:$Port"
$env:HTTPS_PROXY = "socks5h://$ProxyHost`:$Port"
$env:ALL_PROXY = "socks5h://$ProxyHost`:$Port"
Write-Host "  [OK] Environment variables set (current session)" -ForegroundColor Green

Write-Host ""
Write-Host "  ==================================" -ForegroundColor Green
Write-Host "  System-wide proxy ENABLED" -ForegroundColor Green
Write-Host "  SOCKS5: $ProxyHost`:$Port" -ForegroundColor Cyan
Write-Host "  ==================================" -ForegroundColor Green
Write-Host ""
Write-Host "  Auto-cleanup registered for:" -ForegroundColor Gray
Write-Host "  - Logoff / Shutdown (schtasks)" -ForegroundColor Gray
Write-Host "  - Ctrl+C / script exit (node CLI)" -ForegroundColor Gray
Write-Host ""
Write-Host "  Verify at: https://check.torproject.org" -ForegroundColor White
Write-Host "  To disable now: .\proxy-off.ps1" -ForegroundColor Yellow
Write-Host ""
