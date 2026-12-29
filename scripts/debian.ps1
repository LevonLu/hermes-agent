#requires -Version 7.0
[CmdletBinding()]
param([switch]$Verify, [switch]$Restart)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'Hermes Light.exe'
if (!(Test-Path -LiteralPath $app)) {
    $app = Join-Path $root 'apps\desktop\release\win-unpacked\Hermes Light.exe'
}
if (!(Test-Path -LiteralPath $app)) { throw 'Build the Windows client with .\client.ps1 pack first.' }
# Git for Windows OpenSSH honors the launcher's temporary HOME and SSH config.
$gitPaths = @(
    foreach ($dir in $env:ProgramFiles, ${env:ProgramFiles(x86)}) {
        if ($dir) { Join-Path $dir 'Git\cmd\git.exe' }
    }
    if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\Git\cmd\git.exe' }
    Get-Command git.exe -CommandType Application -All -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
)
$ssh = $null
foreach ($git in ($gitPaths | Select-Object -Unique)) {
    if (!(Test-Path -LiteralPath $git -PathType Leaf)) { continue }
    $bin = Join-Path (Split-Path (Split-Path $git)) 'usr\bin'
    $candidate = Join-Path $bin 'ssh.exe'
    $keygen = Join-Path $bin 'ssh-keygen.exe'
    if (!(Test-Path -LiteralPath $candidate -PathType Leaf) -or !(Test-Path -LiteralPath $keygen -PathType Leaf)) { continue }
    try { & $git --version *> $null } catch { continue }
    if ($LASTEXITCODE -eq 0) {
        $ssh = $candidate
        break
    }
}
if (!$ssh) {
    $url = 'https://git-scm.com/download/win'
    $zh = (Get-UICulture).Name -like 'zh*'
    $message = if ($zh) {
        "连接 Debian 需要 Git for Windows 自带的 OpenSSH。请安装后重新运行此快捷方式。$url"
    } else {
        "Debian needs Git for Windows with OpenSSH. Install it, then run this launcher again. $url"
    }
    if ($Verify -or [Console]::IsInputRedirected) { throw $message }
    Write-Host $message
    $question = if ($zh) { '打开 Git 下载页？[y/N]' } else { 'Open the Git download page? [y/N]' }
    if ((Read-Host $question) -match '^(y|yes)$') { Start-Process -FilePath $url }
    return
}
$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
$helper = (Get-Content -LiteralPath "$PSScriptRoot\debian-ssh.sh" -Raw).Replace([string][char]13, '')
$id = [guid]::NewGuid().ToString('N')
$state = Join-Path $env:LOCALAPPDATA 'HermesLight-Debian'
if ($Verify) { $state += '-Verify' }
$session = Join-Path $state "ssh-$id"
$keys = Join-Path $session '.ssh'
$data = Join-Path $state 'user-data'
$clientHome = Join-Path $state 'hermes-home'
$previous = @{}
foreach ($key in 'HOME','SHELL','MSYS2_ARG_CONV_EXCL','WSL_UTF8','HERMES_HOME','HERMES_DESKTOP_USER_DATA_DIR','HERMES_RUNTIME_DIR') {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
}
$opened = $false
try {
    New-Item -ItemType Directory -Path $data, $clientHome -Force | Out-Null
    New-Item -ItemType Directory -Path $session | Out-Null
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & icacls.exe $session '/inheritance:r' '/grant:r' ("*" + $sid + ':(OI)(CI)F') | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot restrict access to temporary SSH credentials.' }
    New-Item -ItemType Directory -Path $keys | Out-Null
    $env:HOME = $session
    $env:SHELL = '/bin/sh'
    $env:MSYS2_ARG_CONV_EXCL = '*'
    $env:WSL_UTF8 = '1'
    $env:HERMES_HOME = $clientHome
    $env:HERMES_DESKTOP_USER_DATA_DIR = $data
    $env:HERMES_RUNTIME_DIR = Join-Path $state 'runtime'

    & $keygen -q -t ed25519 -N '' -f "$keys\client"
    if ($LASTEXITCODE) { throw 'Could not generate an ephemeral SSH key.' }
    $pub = ((Get-Content -LiteralPath "$keys\client.pub") -split ' ')[0..1] -join ' '
    Write-Host 'Starting or reusing the Debian Hermes Gateway...'
    $opened = $true
    $output = & $wsl -d Debian --exec /bin/bash -lc $helper hermes-light open $id $pub
    if ($LASTEXITCODE) { throw 'Debian Gateway or temporary SSH setup failed.' }
    $remote = @($output)[-1] | ConvertFrom-Json
    if ($remote.proxy -notmatch '^/home/[A-Za-z0-9._-]+/\.cache/hermes-light-client/run-[0-9a-f]{32}/stdio$' -or
        $remote.user -notmatch '^[a-zA-Z0-9._-]+$' -or $remote.publicKey -notmatch '^ssh-ed25519 [A-Za-z0-9+/=]+$') {
        throw 'Unexpected local SSH configuration.'
    }

    Set-Content -LiteralPath "$keys\known_hosts" -Encoding ascii -Value "debian-hermes $($remote.publicKey)"
    $config = @"
Host debian-hermes
  HostName debian-hermes
  User $($remote.user)
  IdentitiesOnly yes
  IdentityAgent none
  IdentityFile ~/.ssh/client
  UserKnownHostsFile ~/.ssh/known_hosts
  StrictHostKeyChecking yes
  UpdateHostKeys no
  ProxyCommand '$($wsl.Replace('\','/'))' -d Debian --exec $($remote.proxy)
"@
    Set-Content -LiteralPath "$keys\config" -Value $config -Encoding utf8
    if (!(Test-Path -LiteralPath "$clientHome\config.yaml")) {
        $sshYaml = $ssh.Replace('\','/').Replace("'","''")
        Set-Content -LiteralPath "$clientHome\config.yaml" -Encoding utf8 -Value @('desktop:', "  ssh_path: '$sshYaml'")
    }
    if (!(Test-Path -LiteralPath "$data\connection.json") -and !(Test-Path -LiteralPath "$data\connections.json")) {
        $route = @{ mode = 'ssh'; host = 'debian-hermes'; user = $remote.user; remoteHermesPath = $remote.hermes }
        @{mode='ssh'; remote=$route; profiles=@{}} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath "$data\connection.json" -Encoding utf8
    }
    & $ssh -o BatchMode=yes -o ConnectTimeout=15 debian-hermes true
    if ($LASTEXITCODE) { throw 'The SSH handshake with Debian failed.' }
    Write-Host 'Debian Gateway ready. SSH uses local standard I/O only.'
    if ($Verify) {
        $count = if ($Restart) { 2 } else { 1 }
        for ($i = 0; $i -lt $count; $i++) {
            & "$root\.tools\node\node.exe" "$PSScriptRoot\smoke.mjs" --packaged --ssh --plugin
            if ($LASTEXITCODE) { throw 'Packaged client integration test failed.' }
        }
    } else {
        $process = Start-Process -FilePath $app -WorkingDirectory (Split-Path $app) -PassThru
        $process.WaitForExit()
        if ($process.ExitCode) { throw "Hermes Light exited with code $($process.ExitCode)." }
    }
} finally {
    if ($opened) {
        & $wsl -d Debian --exec /bin/bash -c $helper hermes-light close $id
        if ($LASTEXITCODE) { Write-Warning "Debian cleanup failed for run-$id (exit $LASTEXITCODE)." }
    }
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
    if ((Split-Path -Parent $session) -eq $state -and (Split-Path -Leaf $session) -eq "ssh-$id") {
        foreach ($name in 'config','known_hosts','client','client.pub') {
            $file = Join-Path $keys $name
            if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
        }
        if (Test-Path -LiteralPath $keys) { [IO.Directory]::Delete($keys) }
        if (Test-Path -LiteralPath $session) { [IO.Directory]::Delete($session) }
    }
}
