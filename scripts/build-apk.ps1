# Portable Windows APK Builder for VandeTrack (works on any Windows PC with JDK 17+ & Android SDK)
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

if (-not $env:JAVA_HOME -or -not (Test-Path $env:JAVA_HOME)) {
  $jdkCandidates = @(
    @(
      "C:\Program Files\Android\Android Studio\jbr",
      (Get-ChildItem "C:\Program Files\Microsoft\jdk-*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName),
      (Get-ChildItem "C:\Program Files\Eclipse Adoptium\jdk-*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName),
      (Get-ChildItem "C:\Program Files\Java\jdk-*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName)
    ) | Where-Object { $_ -and (Test-Path $_) }
  )
  if ($jdkCandidates.Count -eq 0) { throw "JAVA_HOME not set and no JDK 17+ found." }
  $env:JAVA_HOME = $jdkCandidates[0]
}

if (-not $env:ANDROID_HOME -or -not (Test-Path $env:ANDROID_HOME)) {
  $sdkCandidates = @(@("$env:LOCALAPPDATA\Android\Sdk", "C:\Android\Sdk") | Where-Object { Test-Path $_ })
  if ($sdkCandidates.Count -eq 0) { throw "ANDROID_HOME not set and Android SDK not found." }
  $env:ANDROID_HOME = $sdkCandidates[0]
}
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"

Write-Host "Using JAVA_HOME=$env:JAVA_HOME" -ForegroundColor Gray
Write-Host "Using ANDROID_HOME=$env:ANDROID_HOME" -ForegroundColor Gray

Write-Host "1/4 Building static Next.js bundle for APK..." -ForegroundColor Green
Set-Location "$RepoRoot\apps\web"
$env:NEXT_EXPORT = "true"
# No personal LAN IP is hardcoded: set NEXT_PUBLIC_API_URL to a URL reachable from
# the phone (this PC's LAN IP for same-WiFi dev, or https://api.<domain> for release).
if (-not $env:NEXT_PUBLIC_API_URL) {
  Write-Host "WARNING: NEXT_PUBLIC_API_URL not set - defaulting to http://localhost:4000 (emulator-only). For a physical phone set it to this PC's LAN IP, e.g. http://192.168.1.10:4000" -ForegroundColor Yellow
  $env:NEXT_PUBLIC_API_URL = "http://localhost:4000"
}
npm run build
if ($LASTEXITCODE -ne 0) { throw "Next.js static export failed" }
Remove-Item Env:NEXT_EXPORT -ErrorAction SilentlyContinue

Write-Host "2/4 Syncing Capacitor Android project..." -ForegroundColor Green
if (-not $env:CAP_SERVER_SCHEME) { $env:CAP_SERVER_SCHEME = "http" }
if (-not $env:CAP_ALLOW_CLEARTEXT) { $env:CAP_ALLOW_CLEARTEXT = "true" }
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw "Capacitor sync failed" }

Write-Host "3/4 Compiling debug APK via Gradle..." -ForegroundColor Green
Set-Location "$RepoRoot\apps\web\android"
.\gradlew.bat assembleDebug --no-daemon
if ($LASTEXITCODE -ne 0) { throw "Gradle assembleDebug failed" }

Write-Host "4/4 Copying APK to $RepoRoot\VandeTrack.apk..." -ForegroundColor Green
$apk = "$RepoRoot\apps\web\android\app\build\outputs\apk\debug\app-debug.apk"
if (-not (Test-Path $apk)) { throw "APK not found at $apk" }
Copy-Item -Force $apk "$RepoRoot\VandeTrack.apk"
$sizeMb = [math]::Round((Get-Item "$RepoRoot\VandeTrack.apk").Length / 1MB, 2)
Write-Host "DONE! $RepoRoot\VandeTrack.apk ($sizeMb MB)" -ForegroundColor Cyan
