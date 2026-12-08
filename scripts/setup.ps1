# iprotate - One-shot installer
# Works on any Windows machine. Run as Administrator.

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

function Write-Status($msg) { Write-Host "[*] $msg" -ForegroundColor Cyan }
function Write-Ok($msg)    { Write-Host "[+] $msg" -ForegroundColor Green }
function Write-Fail($msg)  { Write-Host "[!] $msg" -ForegroundColor Red }
function Write-Warn($msg)  { Write-Host "[~] $msg" -ForegroundColor Yellow }

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# ── 1. Check / Install Node.js ────────────────────────────────────────
Write-Status "Checking for Node.js..."

$nodeInstalled = $false
try {
    $nodeVersion = & node --version 2>$null
    if ($nodeVersion -match "v(\d+)") {
        $major = [int]$Matches[1]
        if ($major -ge 18) {
            $nodeInstalled = $true
            Write-Ok "Node.js $nodeVersion found."
        } else {
            Write-Warn "Node.js $nodeVersion found but v18+ is required."
        }
    }
} catch {}

if (-not $nodeInstalled) {
    Write-Status "Node.js v18+ not found. Downloading installer..."

    $arch = if ([Environment]::Is64BitOperatingSystem) { "x64" } else { "x86" }
    $installerUrl = "https://nodejs.org/dist/v24.19.0/node-v24.19.0-$arch.msi"
    $installerPath = "$env:TEMP\node-installer.msi"

    try {
        Invoke-WebRequest -Uri $installerUrl -OutFile $installerPath -UseBasicParsing
    } catch {
        Write-Fail "Download failed. Install Node.js v20+ manually from https://nodejs.org"
        exit 1
    }

    Write-Status "Installing Node.js (silent install, requires admin)..."
    $proc = Start-Process "msiexec.exe" -ArgumentList "/i `"$installerPath`" /qn /norestart" -Wait -PassThru -Verb RunAs

    if ($proc.ExitCode -ne 0) {
        Write-Fail "MSI install failed (exit code $($proc.ExitCode))."
        exit 1
    }

    Remove-Item $installerPath -Force -ErrorAction SilentlyContinue
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")

    try {
        $nodeVersion = & node --version 2>$null
        Write-Ok "Node.js $nodeVersion installed."
    } catch {
        Write-Fail "Node.js installed but not on PATH. Restart terminal and re-run."
        exit 1
    }
}

# ── 2. Install npm dependencies ───────────────────────────────────────
Write-Status "Installing npm dependencies..."
Push-Location $ProjectRoot

& npm ci --omit=dev --no-audit --no-fund 2>$null
if ($LASTEXITCODE -ne 0) {
    & npm install --omit=dev --no-audit --no-fund
}
if ($LASTEXITCODE -ne 0) {
    Write-Fail "Dependency install failed."
    Pop-Location
    exit 1
}
Pop-Location
Write-Ok "npm packages installed."

# ── 3. Install Tor ────────────────────────────────────────────────────
Write-Status "Checking for Tor..."

$torBinDir = Join-Path $ProjectRoot ".tor-bin"
$torExe = Join-Path $torBinDir "tor.exe"
$torInstalled = $false

# Check if tor.exe already exists locally in the project
if (Test-Path $torExe) {
    $torInstalled = $true
    Write-Ok "Tor already installed locally: .tor-bin\tor.exe"
}

# Check common system-wide Tor Browser install locations
if (-not $torInstalled) {
    $systemPaths = @(
        "$env:LOCALAPPDATA\Tor Browser\Browser\TorBrowser\Tor\tor.exe",
        "C:\Program Files\Tor Browser\Browser\TorBrowser\Tor\tor.exe",
        "C:\Program Files (x86)\Tor Browser\Browser\TorBrowser\Tor\tor.exe"
    )
    foreach ($p in $systemPaths) {
        if (Test-Path $p) {
            $torInstalled = $true
            Write-Ok "Tor Browser found at: $p"
            Write-Status "Copying tor.exe to local .tor-bin for portability..."
            if (-not (Test-Path $torBinDir)) { New-Item -ItemType Directory -Path $torBinDir | Out-Null }
            Copy-Item $p $torExe -Force
            # Also copy supporting DLLs if they exist
            $torBrowserDir = Split-Path $p
            $dlls = Get-ChildItem -Path $torBrowserDir -Filter "*.dll" -ErrorAction SilentlyContinue
            foreach ($dll in $dlls) {
                Copy-Item $dll.FullName $torBinDir -Force
            }
            Write-Ok "Tor copied to .tor-bin\tor.exe"
            break
        }
    }
}

# Download Tor if not found anywhere
if (-not $torInstalled) {
    Write-Warn "Tor not found locally. Attempting download..."

    $arch = if ([Environment]::Is64BitOperatingSystem) { "x86_64" } else { "i686" }
    $torArchive = "$env:TEMP\tor-bundle.tar.gz"
    $torExtractDir = "$env:TEMP\tor-extract"

    # Try a few known download URL patterns
    $urls = @(
        "https://www.torproject.org/dist/torbrowser/16.0.4/tor-expert-bundle-windows-$arch-16.0.4.tar.gz",
        "https://archive.torproject.org/tor-package-archive/torbrowser/16.0.4/tor-expert-bundle-windows-$arch-16.0.4.tar.gz",
        "https://www.torproject.org/dist/torbrowser/15.0.26/tor-expert-bundle-windows-$arch-15.0.26.tar.gz"
    )

    $downloaded = $false
    foreach ($url in $urls) {
        try {
            Write-Status "Trying: $url"
            Invoke-WebRequest -Uri $url -OutFile $torArchive -UseBasicParsing -TimeoutSec 30
            $downloaded = $true
            break
        } catch {
            Write-Warn "Failed, trying next..."
        }
    }

    if ($downloaded) {
        Write-Status "Extracting..."
        if (-not (Test-Path $torExtractDir)) { New-Item -ItemType Directory -Path $torExtractDir | Out-Null }

        try {
            & tar -xzf $torArchive -C $torExtractDir 2>$null
        } catch {
            # tar might not exist on older Windows — fall back to .NET gzip
            Add-Type -AssemblyName System.IO.Compression
            $gz = [System.IO.Compression.ZipFile]::OpenRead($torArchive)
            $tarPath = Join-Path $torExtractDir "tor.tar"
            $dest = [System.IO.File]::Create($tarPath)
            $gz.Entries[0].Open().CopyTo($dest)
            $dest.Close()
            $gz.Dispose()
            & tar -xf $tarPath -C $torExtractDir 2>$null
            Remove-Item $tarPath -Force -ErrorAction SilentlyContinue
        }

        $foundTor = Get-ChildItem -Path $torExtractDir -Recurse -Filter "tor.exe" -ErrorAction SilentlyContinue | Select-Object -First 1

        if ($foundTor) {
            if (-not (Test-Path $torBinDir)) { New-Item -ItemType Directory -Path $torBinDir | Out-Null }
            Copy-Item $foundTor.FullName $torExe -Force
            Get-ChildItem -Path $foundTor.DirectoryName -Filter "*.dll" -ErrorAction SilentlyContinue | ForEach-Object {
                Copy-Item $_.FullName $torBinDir -Force
            }
            $torInstalled = $true
            Write-Ok "Tor installed to .tor-bin\tor.exe"
        } else {
            Write-Fail "tor.exe not found in downloaded archive."
        }

        Remove-Item $torArchive -Force -ErrorAction SilentlyContinue
        Remove-Item $torExtractDir -Recurse -Force -ErrorAction SilentlyContinue
    }

    if (-not $torInstalled) {
        Write-Host ""
        Write-Host "  Could not download Tor automatically." -ForegroundColor Yellow
        Write-Host "  Download it manually from:" -ForegroundColor Yellow
        Write-Host "    https://www.torproject.org/download/" -ForegroundColor White
        Write-Host "  Then place tor.exe at: $torExe" -ForegroundColor White
        Write-Host "  (or re-run this script after placing it)" -ForegroundColor Gray
        Write-Host ""
    }
}

if (-not $torInstalled) {
    Write-Host ""
    Write-Warn "Tor is not installed."
    Write-Host "  Rotation works fine with SOCKS/HTTP proxies." -ForegroundColor Gray
    Write-Host "  Tor is only needed if you want to route through the Tor network." -ForegroundColor Gray
    Write-Host ""
}

# ── 4. Verify project structure ───────────────────────────────────────
$binPath = Join-Path $ProjectRoot "bin\iprotate.js"
if (-not (Test-Path $binPath)) {
    Write-Fail "bin\iprotate.js not found. Project may be incomplete."
}

# ── 5. Done ───────────────────────────────────────────────────────────
Write-Host ""
Write-Ok "Done."
Write-Host ""
Write-Host "  node bin\iprotate.js --help       Show all commands" -ForegroundColor Gray
Write-Host "  node bin\iprotate.js proxy add    Add a proxy" -ForegroundColor Gray
Write-Host "  node bin\iprotate.js start        Start rotating" -ForegroundColor Gray
Write-Host ""
