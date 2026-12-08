@echo off  
taskkill /F /IM tor.exe  
netsh winhttp reset proxy  
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyEnable /f  
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyServer /f  
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyOverride /f  
echo Killing Tor process...  
echo Resetting WinHTTP proxy...  
echo Clearing registry settings...  
echo Done. Try opening a browser now. 
