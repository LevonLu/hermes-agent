# Windows x64 output. The optional WSL launcher sits beside the application,
# outside Electron's application archive and its native resources.
$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $PSScriptRoot
$program = Join-Path $source 'apps\desktop\release\win-unpacked'
$metadata = Get-Content -LiteralPath "$program\resources\install-stamp.json" -Raw | ConvertFrom-Json
if ($metadata.payload -ne 'light' -or $metadata.updateMechanism -ne 'external' -or
    (Test-Path -LiteralPath "$program\resources\agent-payload") -or
    (Test-Path -LiteralPath "$program\resources\portable-git.sfx") -or
    !(Test-Path -LiteralPath "$program\Hermes Light.exe")) {
    throw 'Unexpected package contents.'
}
$version = (Get-Content -LiteralPath "$source\package.json" -Raw | ConvertFrom-Json).version
$out = Join-Path $source 'artifacts'
New-Item -ItemType Directory -Path $out -Force | Out-Null
$sevenZip = Get-Command 7z.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
if (!$sevenZip) { $sevenZip = Join-Path $env:ProgramFiles '7-Zip\7z.exe' }
if (!(Test-Path -LiteralPath $sevenZip -PathType Leaf)) {
    throw 'Install 7-Zip or add 7z.exe to PATH to create the distribution archive.'
}

$file = Join-Path $out "Hermes-Light-$version-win-x64.7z"
$temp = "$file.$([guid]::NewGuid().ToString('N')).tmp.7z"
$options = 'a', '-t7z', '-m0=LZMA2', '-mx=7', '-ms=on', '-mmt=4', '-bso0', '-bsp0'
try {
    Push-Location -LiteralPath $program
    try {
        & $sevenZip @options $temp '.\*'
        if ($LASTEXITCODE) { throw "Application compression failed ($LASTEXITCODE)." }
    } finally { Pop-Location }

    Push-Location -LiteralPath $source
    try {
        & $sevenZip @options $temp 'Start-Debian.cmd' 'scripts\debian.ps1' 'scripts\debian-ssh.sh' 'LICENSE' 'RUNNING.md'
        if ($LASTEXITCODE) { throw "Launcher compression failed ($LASTEXITCODE)." }
    } finally { Pop-Location }

    & $sevenZip t -bso0 -bsp0 $temp
    if ($LASTEXITCODE) { throw "7z archive verification failed ($LASTEXITCODE)." }
    Move-Item -LiteralPath $temp -Destination $file -Force
    Write-Host "Created $file"
} finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
}
