param(
    [ValidateSet('debug', 'release')]
    [string]$Variant = 'debug',
    [string]$JavaHome = $env:JAVA_HOME,
    [switch]$SkipWebBuild,
    [switch]$SkipBundle
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
$DefaultJdk = 'C:\Users\maury\.gemini\antigravity\scratch\tools\jdk-21.0.13.1+2'

if ([string]::IsNullOrWhiteSpace($JavaHome)) {
    if (Test-Path $DefaultJdk) {
        $JavaHome = $DefaultJdk
    } else {
        throw 'JAVA_HOME is not set and default portable JDK was not found.'
    }
}

$env:JAVA_HOME = $JavaHome
$env:Path = "$JavaHome\bin;$env:Path"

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
