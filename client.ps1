#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('install', 'build', 'start', 'dev', 'pack', 'test', 'typecheck', 'smoke')]
    [string]$Command = 'start'
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw 'This bootstrap script targets Windows x64.'
}

$tools = Join-Path $PSScriptRoot '.tools'
$pins = (Get-Content -LiteralPath "$PSScriptRoot\pm\lock.json" -Raw | ConvertFrom-Json).packages
$node = Join-Path $tools 'node\node.exe'
$pnpm = Join-Path $tools 'pnpm\pnpm.exe'

function Install-ClientTool($Pin, [string]$Archive, [string]$Member, [string]$Target) {
    $file = Join-Path $tools $Archive
    $dir = Split-Path -Parent $Target
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    if (!(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Pin.sha256) {
        $temporary = "$file.$PID.part"
        try {
            & curl.exe --fail --location --proto '=https' --retry 3 --output $temporary $Pin.url
            if ($LASTEXITCODE -or (Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash -ne $Pin.sha256) {
                throw "Download or hash validation failed for $Archive."
            }
            Move-Item -LiteralPath $temporary -Destination $file -Force
        } finally {
            if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
        }
    }
    & tar.exe -xf $file --strip-components 1 -C $dir $Member
    if ($LASTEXITCODE -or !(Test-Path -LiteralPath $Target)) { throw "Cannot extract $Member." }
}

$previous = @{}
foreach ($key in 'PATH', 'PNPM_HOME', 'pnpm_config_store_dir', 'npm_config_cache') {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
}
Push-Location -LiteralPath $PSScriptRoot
try {
    if ($Command -eq 'install') {
        Install-ClientTool $pins.node.artifacts.'win32-x64' 'node.zip' "node-v$($pins.node.version)-win-x64/node.exe" $node
        Install-ClientTool $pins.pnpm.artifacts.'win32-x64'[0] 'pnpm.tgz' 'package/pnpm.exe' $pnpm
    }
    if (!(Test-Path -LiteralPath $node) -or !(Test-Path -LiteralPath $pnpm)) {
        throw 'Run .\client.ps1 install first.'
    }
    $env:PATH = "$tools\node;$tools\pnpm;$env:PATH"
    $env:PNPM_HOME = Join-Path $tools 'pnpm'
    $env:pnpm_config_store_dir = Join-Path $PSScriptRoot '.cache\pnpm-store'
    $env:npm_config_cache = Join-Path $PSScriptRoot '.cache\npm'
    if ($Command -eq 'install') {
        & $pnpm install --frozen-lockfile --trust-lockfile
    } else {
        & $pnpm run $Command
    }
    if ($LASTEXITCODE) { throw "Client $Command failed with exit code $LASTEXITCODE." }
    if ($Command -eq 'pack') { & "$PSScriptRoot\scripts\archive.ps1" }
} finally {
    Pop-Location
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
}
