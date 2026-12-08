# IP Rotator - Cleanup Script
# Disables system proxy, restores direct connection

$ErrorActionPreference = "SilentlyContinue"

# Clear WinHTTP proxy
netsh winhttp reset proxy | Out-Null

# Clear IE/System proxy
$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings"
Set-ItemProperty -Path $regPath -Name ProxyEnable -Value 0 -Type DWord
Remove-ItemProperty -Path $regPath -Name ProxyServer
Remove-ItemProperty -Path $regPath -Name ProxyOverride
Remove-ItemProperty -Path $regPath -Name AutoConfigURL

# Notify system of proxy change
$signature = '[DllImport("wininet.dll", SetLastError=true)]
public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);'
$type = Add-Type -MemberDefinition $signature -Name WinInet -Namespace Win32 -PassThru
$type::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
$type::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null

# Log cleanup
$logDir = "$env:USERPROFILE\.iprotate"
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
"$(Get-Date -Format o) - Proxy disabled by cleanup" | Out-File -FilePath "$logDir\cleanup.log" -Append
