$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath "$source\package.json" -Raw | ConvertFrom-Json).version
$resources = "$source\apps\desktop\release\win-unpacked\resources"
$stamp = Get-Content -LiteralPath "$resources\install-stamp.json" -Raw | ConvertFrom-Json
if ($stamp.payload -ne 'light' -or $stamp.updateMechanism -ne 'external' -or
    $stamp.baseVersion -ne $version -or (Test-Path -LiteralPath "$resources\agent-payload") -or
    (Test-Path -LiteralPath "$resources\portable-git.sfx")) {
    throw 'Run client.ps1 pack to build the matching Hermes Light application first.'
}

$compiler = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'
if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) {
    $compiler = (Get-Command ISCC.exe -CommandType Application | Select-Object -First 1).Source
}
& $compiler /Q "/DSourceRoot=$source" "/DVersion=$version" "$PSScriptRoot\installer.iss"
if ($LASTEXITCODE) { throw "Inno Setup failed ($LASTEXITCODE)." }
Get-Item -LiteralPath "$source\artifacts\Hermes-Light-$version-win-x64-Setup.exe"
