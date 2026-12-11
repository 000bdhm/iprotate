@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
set "ROOT=%CD%"
set "LOG=%ROOT%\deploy-to-phone.log"
set "OUT=%TEMP%\iprotate-deploy-out.txt"
set "WSLROOT="

echo === iprotate deploy === > "%LOG%"
echo. >> "%LOG%"

call :head "iprotate - telefona kurulum"

rem --- 1) WSL ---
call :say "[1/4] WSL kontrol ediliyor..."
wsl.exe -d Ubuntu -- true >> "%LOG%" 2>&1
if errorlevel 1 (
  call :fail "WSL (Ubuntu) calismiyor." "WSL'i ac ve tekrar dene."
  goto end
)

for /f "usebackq delims=" %%p in (`wsl.exe -d Ubuntu -- wslpath -a "%ROOT%"`) do set "WSLROOT=%%p"
if "!WSLROOT!"=="" (
  call :fail "Proje yolu WSL icinde bulunamadi." "Betigi proje klasorunden calistir."
  goto end
)
call :say "    proje: !WSLROOT!"

rem --- 2) Apple Devices ---
call :say "[2/4] Apple Devices uygulamasi ve telefon kontrol ediliyor..."
powershell.exe -NoProfile -Command "$c=New-Object Net.Sockets.TcpClient; if($c.ConnectAsync('127.0.0.1',27015).Wait(3000)){$c.Close(); exit 0} else {exit 1}" >> "%LOG%" 2>&1
if errorlevel 1 (
  call :fail "Apple Devices uygulamasi kapali veya telefon bagli degil." "1) Apple Devices uygulamasini ac. 2) iPhone'u USB ile bagla. 3) Telefonda 'Guven'e bas ve kilidi ac. 4) Bu dosyayi tekrar calistir."
  goto end
)

rem --- 3) web paketi ---
call :say "[3/4] Web paketi hazirlaniyor..."
pushd "%ROOT%\mobile"
call npm run ios:sync >> "%LOG%" 2>&1
if errorlevel 1 (
  popd
  call :fail "Web paketi olusmadi." "Ayrinti icin deploy-to-phone.log dosyasina bak."
  goto end
)
popd

rem --- 4) build + install ---
call :say "[4/4] Uygulama derleniyor ve telefona kuruluyor... (yaklasik 2 dakika)"
set "RESULT="
wsl.exe -d Ubuntu -- bash "!WSLROOT!/mobile/ios/ship.sh" > "%OUT%" 2>&1
type "%OUT%" >> "%LOG%"
for /f "usebackq tokens=1,2 delims==" %%a in ("%OUT%") do (
  if /i "%%a"=="RESULT" set "RESULT=%%b"
)
if /i "!RESULT!"=="OK" (
  call :say ""
  call :say "SONUC: BASARILI - iprotate telefona kuruldu."
  call :say "Telefonda iprotate simgesine dokun."
  >> "%LOG%" echo RESULT: OK
  goto end
)
if /i "!RESULT!"=="NO_DEVICE" (
  call :fail "Telefon bulunamadi." "Kabloyu kontrol et, telefonun kilidini ac, ekranda 'Guven'e bas, sonra tekrar calistir."
  goto end
)
if /i "!RESULT!"=="NO_RELAY" (
  call :fail "Bilgisayar telefondan cevap alamiyor." "Apple Devices uygulamasini kapat ve yeniden ac. USB kablosunu cikar ve tak. Sonra tekrar calistir."
  goto end
)
if /i "!RESULT!"=="BUILD_FAILED" (
  call :fail "Derleme basarisiz oldu." "Hata metni yukarida ve deploy-to-phone.log icinde."
  goto end
)
if /i "!RESULT!"=="INSTALL_FAILED" (
  call :fail "Kurulum basarisiz oldu." "Telefonun kilidini ac ve tekrar calistir. Ayrinti icin deploy-to-phone.log."
  goto end
)
call :fail "Kurulum tamamlanmadi (RESULT=!RESULT!)." "Cikti yukarida ve deploy-to-phone.log icinde."

:end
echo.
pause
exit /b 0

:say
echo %~1
>> "%LOG%" echo %~1
exit /b 0

:fail
echo.
echo SONUC: BASARISIZ - %~1
echo %~2
>> "%LOG%" echo.
>> "%LOG%" echo SONUC: BASARISIZ - %~1
>> "%LOG%" echo %~2
exit /b 0

:head
echo ==========================================
echo %~1
echo ==========================================
>> "%LOG%" echo %~1
exit /b 0
