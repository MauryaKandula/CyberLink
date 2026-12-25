param(
    [ValidateSet('debug', 'release')]
    [string]$Variant = 'debug',
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$AndroidSdk = $env:ANDROID_HOME,
    [switch]$SkipWebBuild,
    [switch]$SkipBundle
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot

# Auto-detect JDK 21+
if ([string]::IsNullOrWhiteSpace($JavaHome)) {
    $javaCmd = Get-Command java -ErrorAction SilentlyContinue
    if ($javaCmd) {
        $JavaHome = Split-Path -Parent (Split-Path -Parent $javaCmd.Source)
    } else {
        $candidates = @(
            'C:\Program Files\Eclipse Adoptium\jdk-21*',
            'C:\Program Files\Java\jdk-21*',
            'C:\Program Files\Microsoft\jdk-21*'
        )
        foreach ($pattern in $candidates) {
            $hit = Get-Item $pattern -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($hit) { $JavaHome = $hit.FullName; break }
        }
    }
}

if ([string]::IsNullOrWhiteSpace($JavaHome) -or -not (Test-Path (Join-Path $JavaHome 'bin\java.exe'))) {
    throw 'JDK 21+ not found. Set JAVA_HOME or install Temurin JDK 21 before building Android artifacts.'
}

$env:JAVA_HOME = $JavaHome
$env:Path = "$JavaHome\bin;$env:Path"

# Auto-detect Android SDK
if ([string]::IsNullOrWhiteSpace($AndroidSdk)) {
    $AndroidSdk = $env:ANDROID_SDK_ROOT
}
if ([string]::IsNullOrWhiteSpace($AndroidSdk)) {
    $sdkCandidates = @(
        (Join-Path $env:LOCALAPPDATA 'Android\Sdk'),
        'C:\Android\Sdk',
        'D:\Android\Sdk'
    )
    foreach ($p in $sdkCandidates) {
        if ($p -and (Test-Path $p)) { $AndroidSdk = $p; break }
    }
}
if (-not [string]::IsNullOrWhiteSpace($AndroidSdk) -and (Test-Path $AndroidSdk)) {
    $env:ANDROID_HOME = $AndroidSdk
    $env:ANDROID_SDK_ROOT = $AndroidSdk
} else {
    Write-Warning 'ANDROID_HOME / Android SDK not detected; Gradle may fail unless android/local.properties defines sdk.dir.'
}

Push-Location $RepoRoot
try {
    if (-not $SkipWebBuild) {
        Write-Host '[1/3] Building web bundle...' -ForegroundColor Cyan
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "Web build failed with exit code $LASTEXITCODE" }
    }

    Write-Host '[2/3] Syncing Capacitor Android project...' -ForegroundColor Cyan
    npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "cap sync failed with exit code $LASTEXITCODE" }

    Write-Host "[3/3] Running Gradle ($Variant)..." -ForegroundColor Cyan
    Push-Location (Join-Path $RepoRoot 'android')
    try {
        if ($Variant -eq 'debug') {
            .\gradlew.bat assembleDebug
            if ($LASTEXITCODE -ne 0) { throw "assembleDebug failed with exit code $LASTEXITCODE" }
        } else {
            .\gradlew.bat assembleRelease
            if ($LASTEXITCODE -ne 0) { throw "assembleRelease failed with exit code $LASTEXITCODE" }
            if (-not $SkipBundle) {
                .\gradlew.bat bundleRelease
                if ($LASTEXITCODE -ne 0) { throw "bundleRelease failed with exit code $LASTEXITCODE" }
            }
        }
    } finally {
        Pop-Location
    }
} finally {
    Pop-Location
}
