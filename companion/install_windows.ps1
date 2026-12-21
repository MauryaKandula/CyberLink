# CYBERLINK TITAN — Windows Companion Installer
# Run in PowerShell inside the CyberLink repository root.
param(
  [switch]$EnableScreen,
  [switch]$RequireToken,
  [switch]$AllowPower,
  [switch]$ConfigureFirewall,
  [switch]$NoStart,
  [int]$Monitor = 1,
  [double]$Scale = 0.75,
  [int]$Quality = 68,
  [string]$AllowedOrigin = ""
)

$ErrorActionPreference = "Stop"

Write-Host "[CYBERLINK] Checking Python 3..." -ForegroundColor Cyan
python --version

if (-not (Test-Path ".venv-companion")) {
  Write-Host "[CYBERLINK] Creating virtual environment (.venv-companion)..." -ForegroundColor Cyan
  python -m venv .venv-companion
}
.\.venv-companion\Scripts\Activate.ps1

Write-Host "[CYBERLINK] Installing companion dependencies..." -ForegroundColor Cyan
pip install --upgrade pip
pip install -r companion\requirements.txt

if ($ConfigureFirewall) {
  Write-Host "[CYBERLINK] Adding Windows Firewall rules for PRIVATE networks only..." -ForegroundColor Yellow
  New-NetFirewallRule -DisplayName "CyberLink TCP Control (1978)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 1978 -Profile Private -ErrorAction SilentlyContinue | Out-Null
  New-NetFirewallRule -DisplayName "CyberLink HTTP Stream/Telemetry (1979)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 1979 -Profile Private -ErrorAction SilentlyContinue | Out-Null
  New-NetFirewallRule -DisplayName "CyberLink UDP Pointer/Discovery (1980,2008)" -Direction Inbound -Action Allow -Protocol UDP -LocalPort 1980,2008 -Profile Private -ErrorAction SilentlyContinue | Out-Null
}

$argsList = @("companion\wifi_mouse_server.py", "--monitor", "$Monitor", "--scale", "$Scale", "--quality", "$Quality")
if ($EnableScreen) { $argsList += "--enable-screen" }
if ($RequireToken) { $argsList += "--require-token" }
if ($AllowPower) { $argsList += "--allow-power" }
if ($AllowedOrigin -ne "") { $argsList += @("--allowed-origin", $AllowedOrigin) }

$launcher = @"
@echo off
cd /d "%~dp0"
call .venv-companion\Scripts\activate.bat
python $($argsList -join " ")
pause
"@
Set-Content -Path "start_cyberlink_companion.bat" -Value $launcher -Encoding ASCII
Write-Host "[CYBERLINK] Created start_cyberlink_companion.bat for one-click startup." -ForegroundColor Green

if ($NoStart) {
  Write-Host "[CYBERLINK] Setup complete. Run .\start_cyberlink_companion.bat when ready." -ForegroundColor Green
  exit 0
}

Write-Host "[CYBERLINK] Starting companion server..." -ForegroundColor Green
Write-Host "Tip: Only allow ports 1978-1980 & 2008 on Private Wi-Fi networks in Windows Defender Firewall." -ForegroundColor Yellow
python @argsList
