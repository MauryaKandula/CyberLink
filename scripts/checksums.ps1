param(
    [Parameter(Mandatory = $true)]
    [string]$ReleaseDir,
    [string]$OutputFile = ''
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $ReleaseDir)) {
    throw "Release directory not found: $ReleaseDir"
}

$resolvedDir = (Resolve-Path $ReleaseDir).Path
if ([string]::IsNullOrWhiteSpace($OutputFile)) {
    $OutputFile = Join-Path $resolvedDir 'SHA256SUMS.txt'
}

$files = Get-ChildItem -Path $resolvedDir -File |
    Where-Object { $_.Name -ne 'SHA256SUMS.txt' } |
    Sort-Object Name

$lines = foreach ($f in $files) {
    $hash = (Get-FileHash -Path $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $($f.Name)"
}

[System.IO.File]::WriteAllLines($OutputFile, $lines, [System.Text.UTF8Encoding]::new($false))
Write-Host "Wrote $($lines.Count) checksums to $OutputFile"
