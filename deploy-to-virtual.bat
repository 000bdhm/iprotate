@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
set "ROOT=%CD%"
set "LOG=%ROOT%\deploy-to-emulator.log"
set "OUT=%TEMP%\iprotate-emulator-out.txt"
set "APK=%ROOT%\mobile\android\app\build\outputs\apk\debug\app-debug.apk"
set "PKG=com.iprotate.mobile"

echo === iprotate emulator deploy === > "%LOG%"
echo. >> "%LOG%"

call :head "iprotate - sanal telefona kurulum"

rem --- 1) Android SDK ---
call :say "[1/5] Android SDK kontrol ediliyor..."
set "SDK=%ANDROID_HOME%"
if not defined SDK set "SDK=%ANDROID_SDK_ROOT%"
if not defined SDK set "SDK=%LOCALAPPDATA%\Android\Sdk"
if not exist "%SDK%\platform-tools\adb.exe" (
  call :fail "Android SDK bulunamadi." "Android Studio'yu kur ya da ANDROID_HOME degiskenini SDK klasorune ayarla."
  goto end
)
set "ADB=%SDK%\platform-tools\adb.exe"
set "EMU=%SDK%\emulator\emulator.exe"
rem Gradle SDK'yi bu degiskenlerden bulur; android/local.properties yok.
set "ANDROID_HOME=%SDK%"
set "ANDROID_SDK_ROOT=%SDK%"
call :say "    sdk: %SDK%"

rem --- 2) sanal telefon ---
call :say "[2/5] Sanal telefon kontrol ediliyor..."
set /a T=0
call :findDevice
if defined SERIAL goto bootwait

set "AVD="
call :listAvd
for /f "usebackq delims=" %%a in ("%OUT%") do if not defined AVD set "AVD=%%a"
if not defined AVD (
  call :fail "Tanimli sanal telefon (AVD) yok." "Android Studio > Device Manager'dan bir emulator olustur."
  goto end
)
call :say "    baslatiliyor: !AVD!"
start "android emulator" "%EMU%" -avd "!AVD!"

:bootwait
call :findDevice
if not defined SERIAL goto bootnext
"%ADB%" -s !SERIAL! shell getprop sys.boot_completed > "%OUT%" 2>nul
findstr /r /c:"^1" "%OUT%" >nul
if not errorlevel 1 goto booted

:bootnext
set /a T+=1
if !T! GEQ 180 (
  call :fail "Sanal telefon acilmadi." "Emulator penceresindeki hatayi kontrol et. Ayrinti: deploy-to-emulator.log"
  goto end
)
timeout /t 1 /nobreak >nul
goto bootwait

:booted
call :say "    cihaz: !SERIAL!"

rem --- 3) arayuz ---
call :say "[3/5] Arayuz derleniyor..."
pushd "%ROOT%\mobile"
call npm run sync >> "%LOG%" 2>&1
set "RC=!errorlevel!"
popd
if not "!RC!"=="0" (
  call :fail "Arayuz derlenemedi." "Ayrinti: deploy-to-emulator.log"
  goto end
)

rem --- 4) APK ---
call :say "[4/5] APK derleniyor..."
pushd "%ROOT%\mobile\android"
call gradlew.bat assembleDebug >> "%LOG%" 2>&1
set "RC=!errorlevel!"
popd
if not "!RC!"=="0" (
  call :fail "Derleme basarisiz oldu." "Ayrinti: deploy-to-emulator.log"
  goto end
)
if not exist "%APK%" (
  call :fail "APK olusmadi." "Ayrinti: deploy-to-emulator.log"
  goto end
)

rem --- 5) kur + ac ---
call :say "[5/5] APK kuruluyor ve aciliyor..."
"%ADB%" -s !SERIAL! install -r "%APK%" > "%OUT%" 2>&1
type "%OUT%" >> "%LOG%"
findstr /i /c:"Success" "%OUT%" >nul
if errorlevel 1 (
  call :fail "Kurulum basarisiz oldu." "Ayrinti: deploy-to-emulator.log"
  goto end
)
"%ADB%" -s !SERIAL! shell am start -n %PKG%/.MainActivity >> "%LOG%" 2>&1

call :say ""
call :say "SONUC: BASARILI - iprotate sanal telefona kuruldu."
call :say "Emulator penceresinde iprotate simgesine dokun."
>> "%LOG%" echo RESULT: OK
goto end

:end
echo.
pause
exit /b 0

:findDevice
set "SERIAL="
"%ADB%" devices > "%OUT%" 2>nul
for /f "usebackq skip=1 tokens=1,2" %%a in ("%OUT%") do (
  if not defined SERIAL if /i "%%b"=="device" set "SERIAL=%%a"
)
exit /b 0

:listAvd
"%EMU%" -list-avds > "%OUT%" 2>nul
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