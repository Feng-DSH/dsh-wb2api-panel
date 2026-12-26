#requires -Version 5.1
<#
.SYNOPSIS
  dsh-wb2api-panel one-click installer for DeepSeek Harness (Windows).

.DESCRIPTION
  Locates the DSH CLI and the profile used by the running DSH host (or -Profile), then
  installs the GitHub Release tarball with:
      dsh plugin --profile <profile> add <release-url>
  pnpm downloads the tarball. After installation the script checks the profile manifest
  and the installed package version. Restart DSH afterwards so the host assembles the
  plugin's client bundle.

.PARAMETER Profile
  DSH profile name. Default: $env:DSH_PROFILE, then the running DSH host's profile
  directory, then desktop (or web when only that profile exists).

.PARAMETER DshHome
  DSH data directory. Default: $env:DSH_HOME, then $HOME\.dsh.

.PARAMETER Version
  Release version to install. Default: 0.2.0.

.PARAMETER DryRun
  Print the resolved CLI, home, profile and command, then exit without installing.

.EXAMPLE
  irm https://raw.githubusercontent.com/Feng-DSH/dsh-wb2api-panel/main/install.ps1 | iex

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Profile desktop -DryRun
#>
param(
  [string]$Profile,
  [string]$DshHome,
  [string]$Version = '0.2.0',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repo = 'Feng-DSH/dsh-wb2api-panel'
$package = 'dsh-wb2api-panel'
$releaseUrl = "https://github.com/$repo/releases/download/v$Version/$package-$Version.tgz"

function Resolve-DshHome {
  if (-not [string]::IsNullOrWhiteSpace($DshHome)) { return $DshHome }
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_HOME)) { return $env:DSH_HOME }
  return (Join-Path $HOME '.dsh')
}

function Resolve-DshProfile {
  if (-not [string]::IsNullOrWhiteSpace($Profile)) { return $Profile }
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_PROFILE)) { return $env:DSH_PROFILE }
  try {
    $hosts = Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.Name -like 'DeepSeek*' -and $_.CommandLine }
    foreach ($proc in $hosts) {
      $m = [regex]::Match($proc.CommandLine, '[\\/]profiles[\\/]([^\\/"\s]+)')
      if ($m.Success) { return $m.Groups[1].Value }
    }
  } catch { }
  $homeDir = Resolve-DshHome
  if (Test-Path (Join-Path $homeDir 'profiles\desktop')) { return 'desktop' }
  if (Test-Path (Join-Path $homeDir 'profiles\web')) { return 'web' }
  return 'desktop'
}

function Resolve-DshCli {
  $relative = 'resources\app\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js'
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_CLI) -and (Test-Path -LiteralPath $env:DSH_CLI)) {
    return @{ Path = $env:DSH_CLI; Node = $true }
  }
  $cmd = Get-Command 'dsh' -ErrorAction SilentlyContinue
  if ($cmd) { return @{ Path = $cmd.Source; Node = $false } }
  $candidates = @()
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_APP)) {
    $candidates += (Join-Path $env:DSH_APP $relative)
  }
  # Running desktop host (its install directory may be outside %LOCALAPPDATA%)
  try {
    $hosts = Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.Name -like 'DeepSeek*' -and $_.ExecutablePath }
    foreach ($proc in $hosts) {
      $candidates += (Join-Path (Split-Path -Parent $proc.ExecutablePath) $relative)
    }
  } catch { }
  # Install locations recorded by the uninstall entries
  foreach ($uninstall in @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )) {
    try {
      Get-ItemProperty $uninstall -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like '*DeepSeek Harness*' -and $_.InstallLocation } |
        ForEach-Object { $candidates += (Join-Path $_.InstallLocation $relative) }
    } catch { }
  }
  if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA ('Programs\DeepSeek Harness\' + $relative)) }
  if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles ('DeepSeek Harness\' + $relative)) }
  if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} ('DeepSeek Harness\' + $relative)) }
  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate) { return @{ Path = $candidate; Node = $true } }
  }
  return $null
}

$homeDir = Resolve-DshHome
$profileName = Resolve-DshProfile
$cli = Resolve-DshCli
if (-not $cli) {
  Write-Host "dsh-wb2api-panel: DSH CLI not found." -ForegroundColor Red
  Write-Host "Put 'dsh' on PATH, set DSH_CLI to ...\@deepseek-ai\dsh\lib\bin.js, or install DeepSeek Harness Desktop."
  exit 1
}

$nodeExe = $null
if ($cli.Node) {
  $nodeCmd = Get-Command 'node' -ErrorAction SilentlyContinue
  if ($nodeCmd) { $nodeExe = $nodeCmd.Source }
  if (-not $nodeExe) {
    Write-Host "dsh-wb2api-panel: node.exe not found on PATH (needed to run the DSH CLI)." -ForegroundColor Red
    exit 1
  }
}

$arguments = @('plugin', '--profile', $profileName, 'add', $releaseUrl)
if ($cli.Node) {
  $display = "`"$nodeExe`" `"$($cli.Path)`" $($arguments -join ' ')"
} else {
  $display = "dsh $($arguments -join ' ')"
}

Write-Host "dsh-wb2api-panel $Version"
Write-Host "  DSH home : $homeDir"
Write-Host "  profile  : $profileName"
Write-Host "  command  : $display"
if ($DryRun) { exit 0 }

$previousHome = $env:DSH_HOME
$env:DSH_HOME = $homeDir
try {
  if ($cli.Node) {
    & $nodeExe $cli.Path @arguments
  } else {
    & $cli.Path @arguments
  }
  $code = $LASTEXITCODE
} finally {
  $env:DSH_HOME = $previousHome
}
if ($code -ne 0) {
  Write-Host "Install failed: DSH CLI exited with $code." -ForegroundColor Red
  exit $code
}

$profileDir = Join-Path $homeDir "profiles\$profileName"
$manifestPath = Join-Path $profileDir 'package.json'
$installedPath = Join-Path $profileDir "node_modules\$package\package.json"
$problems = @()
if (-not (Test-Path $manifestPath)) {
  $problems += "profile manifest missing: $manifestPath"
} else {
  $manifest = Get-Content -Raw -Encoding UTF8 $manifestPath | ConvertFrom-Json
  $bundles = @()
  if ($manifest.dsh -and $manifest.dsh.profile -and $manifest.dsh.profile.bundles) {
    $bundles = @($manifest.dsh.profile.bundles)
  }
  if ($bundles -notcontains $package) { $problems += "profile bundles do not list '$package'" }
}
$installedVersion = ''
if (-not (Test-Path $installedPath)) {
  $problems += "installed package missing: $installedPath"
} else {
  $installedVersion = (Get-Content -Raw -Encoding UTF8 $installedPath | ConvertFrom-Json).version
  if ($installedVersion -ne $Version) { $problems += "installed version is $installedVersion, expected $Version" }
}
if ($problems.Count -gt 0) {
  Write-Host 'Installed, but verification reported problems:' -ForegroundColor Yellow
  $problems | ForEach-Object { Write-Host "  - $_" }
  exit 1
}
Write-Host "Installed $package@$installedVersion into profile '$profileName'." -ForegroundColor Green
Write-Host "Restart DeepSeek Harness to load the plugin's client bundle."
exit 0
