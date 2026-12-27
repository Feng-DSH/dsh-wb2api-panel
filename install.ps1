#requires -Version 5.1
<#
.SYNOPSIS
  dsh-wb2api-panel one-click installer for DeepSeek Harness (Windows).

.DESCRIPTION
  Installs the plugin from the GitHub tag archive:
      https://codeload.github.com/Feng-DSH/dsh-wb2api-panel/tar.gz/refs/tags/v<Version>

  CLI-managed profiles (web, custom):
      dsh plugin --profile <profile> add <archive-url>

  The desktop profile is managed exclusively by the Electron application, and the
  DSH CLI refuses it. For the desktop profile this script runs the bundled pnpm
  add inside the profile directory and adds the package to dsh.profile.bundles
  when it is missing.

  After installation the script checks the profile manifest and the installed
  package version. Restart DeepSeek Harness afterwards.

.PARAMETER Profile
  DSH profile name. Default: $env:DSH_PROFILE, then the running DSH host's profile
  directory, then desktop (or web when only that profile exists).

.PARAMETER DshHome
  DSH data directory. Default: $env:DSH_HOME, then $HOME\.dsh.

.PARAMETER Version
  Release version to install. Default: 0.2.3.

.PARAMETER Spec
  Override the install spec: an npm package name (once published), a local .tgz
  path, or a URL. Default: the codeload archive URL of the requested version.

.PARAMETER DryRun
  Print the resolved CLI, home, profile and command, then return without installing.

.EXAMPLE
  irm https://raw.githubusercontent.com/Feng-DSH/dsh-wb2api-panel/main/install.ps1 | iex

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Profile desktop -DryRun
#>
param(
  [string]$Profile,
  [string]$DshHome,
  [string]$Version = '0.2.3',
  [string]$Spec,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repo = 'Feng-DSH/dsh-wb2api-panel'
$package = 'dsh-wb2api-panel'
$archiveUrl = "https://codeload.github.com/$repo/tar.gz/refs/tags/v$Version"
$installSpec = $archiveUrl
if (-not [string]::IsNullOrWhiteSpace($Spec)) { $installSpec = $Spec }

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

function Get-AppRoot([string]$cliPath) {
  if ($cliPath -and ($cliPath -match '^(.*)\\resources\\app\\dsh\\node_modules\\')) { return $Matches[1] }
  return $null
}

function Resolve-Pnpm([string]$appRoot) {
  if ($appRoot) {
    $mjs = Join-Path $appRoot 'resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs'
    if (Test-Path -LiteralPath $mjs) { return @{ Path = $mjs; Node = $true } }
  }
  $cmd = Get-Command 'pnpm' -ErrorAction SilentlyContinue
  if ($cmd) { return @{ Path = $cmd.Source; Node = $false } }
  return $null
}

function Install-DesktopProfile {
  param(
    [string]$ProfileDir,
    [string]$NodeExe,
    [string]$PnpmPath,
    [bool]$PnpmNeedsNode
  )
  $manifestPath = Join-Path $ProfileDir 'package.json'
  if (-not (Test-Path -LiteralPath $manifestPath)) {
    throw "dsh-wb2api-panel: desktop profile not found at $ProfileDir. Start DeepSeek Harness Desktop once, then run this installer again."
  }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $manifestBackup = "$manifestPath.bak-$stamp"
  $lockPath = Join-Path $ProfileDir 'pnpm-lock.yaml'
  $lockBackup = "$lockPath.bak-$stamp"
  Copy-Item -LiteralPath $manifestPath -Destination $manifestBackup -Force
  if (Test-Path -LiteralPath $lockPath) { Copy-Item -LiteralPath $lockPath -Destination $lockBackup -Force }

  Push-Location -LiteralPath $ProfileDir
  try {
    if ($PnpmNeedsNode) {
      & $NodeExe $PnpmPath add $installSpec
    } else {
      & $PnpmPath add $installSpec
    }
    $code = $LASTEXITCODE
  } finally {
    Pop-Location
  }
  if ($code -ne 0) {
    Copy-Item -LiteralPath $manifestBackup -Destination $manifestPath -Force
    if (Test-Path -LiteralPath $lockBackup) { Copy-Item -LiteralPath $lockBackup -Destination $lockPath -Force }
    throw "Install failed: pnpm exited with $code. package.json and pnpm-lock.yaml were restored from the $stamp backup."
  }

  $manifest = Get-Content -Raw -Encoding UTF8 $manifestPath | ConvertFrom-Json
  $bundles = @()
  if ($manifest.dsh -and $manifest.dsh.profile -and $manifest.dsh.profile.bundles) {
    $bundles = @($manifest.dsh.profile.bundles)
  }
  if ($bundles -notcontains $package) {
    if (-not $manifest.PSObject.Properties['dsh']) {
      $manifest | Add-Member -NotePropertyName 'dsh' -NotePropertyValue ([pscustomobject]@{})
    }
    if (-not $manifest.dsh.PSObject.Properties['profile']) {
      $manifest.dsh | Add-Member -NotePropertyName 'profile' -NotePropertyValue ([pscustomobject]@{})
    }
    if (-not $manifest.dsh.profile.PSObject.Properties['bundles']) {
      $manifest.dsh.profile | Add-Member -NotePropertyName 'bundles' -NotePropertyValue @()
    }
    $manifest.dsh.profile.bundles = @($manifest.dsh.profile.bundles) + $package
    $json = $manifest | ConvertTo-Json -Depth 20
    [IO.File]::WriteAllText($manifestPath, $json + "`n", (New-Object Text.UTF8Encoding($false)))
    Write-Host "Added '$package' to dsh.profile.bundles in $manifestPath"
  }
}

$homeDir = Resolve-DshHome
$profileName = Resolve-DshProfile
$profileDir = Join-Path $homeDir "profiles\$profileName"
$manifestPath = Join-Path $profileDir 'package.json'
$installedPath = Join-Path $profileDir "node_modules\$package\package.json"
$isDesktop = $profileName -ieq 'desktop'
$cli = Resolve-DshCli

if ($isDesktop) {
  $nodeCmd = Get-Command 'node' -ErrorAction SilentlyContinue
  $nodeExe = $null
  if ($nodeCmd) { $nodeExe = $nodeCmd.Source }
  $appRoot = $null
  if ($cli -and $cli.Node) { $appRoot = Get-AppRoot $cli.Path }
  if (-not $appRoot) {
    try {
      $hosts = Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.Name -like 'DeepSeek*' -and $_.ExecutablePath }
      foreach ($proc in $hosts) { $appRoot = Split-Path -Parent $proc.ExecutablePath; break }
    } catch { }
  }
  $pnpm = Resolve-Pnpm $appRoot

  Write-Host "dsh-wb2api-panel $Version"
  Write-Host "  DSH home : $homeDir"
  Write-Host "  profile  : $profileName (Electron-managed: pnpm add + dsh.profile.bundles)"
  if (-not $nodeExe) {
    throw "dsh-wb2api-panel: node.exe not found on PATH (needed to run pnpm)."
  }
  if (-not $pnpm) {
    throw "dsh-wb2api-panel: pnpm not found (no bundled pnpm under the DSH app, and 'pnpm' is not on PATH)."
  }
  if ($pnpm.Node) {
    $display = "`"$nodeExe`" `"$($pnpm.Path)`" add $installSpec"
  } else {
    $display = "pnpm add $installSpec"
  }
  Write-Host "  command  : $display  (cwd: $profileDir)"
  if ($DryRun) { return }
  Install-DesktopProfile -ProfileDir $profileDir -NodeExe $nodeExe -PnpmPath $pnpm.Path -PnpmNeedsNode $pnpm.Node
} else {
  if (-not $cli) {
    throw "dsh-wb2api-panel: DSH CLI not found. Put 'dsh' on PATH, set DSH_CLI to ...\@deepseek-ai\dsh\lib\bin.js, or install DeepSeek Harness Desktop."
  }
  $nodeExe = $null
  if ($cli.Node) {
    $nodeCmd = Get-Command 'node' -ErrorAction SilentlyContinue
    if ($nodeCmd) { $nodeExe = $nodeCmd.Source }
    if (-not $nodeExe) {
      throw "dsh-wb2api-panel: node.exe not found on PATH (needed to run the DSH CLI)."
    }
  }

  $arguments = @('plugin', '--profile', $profileName, 'add', $installSpec)
  if ($cli.Node) {
    $display = "`"$nodeExe`" `"$($cli.Path)`" $($arguments -join ' ')"
  } else {
    $display = "dsh $($arguments -join ' ')"
  }

  Write-Host "dsh-wb2api-panel $Version"
  Write-Host "  DSH home : $homeDir"
  Write-Host "  profile  : $profileName"
  Write-Host "  command  : $display"
  if ($DryRun) { return }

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
    throw "Install failed: DSH CLI exited with $code."
  }
}

$problems = @()
if (-not (Test-Path -LiteralPath $manifestPath)) {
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
if (-not (Test-Path -LiteralPath $installedPath)) {
  $problems += "installed package missing: $installedPath"
} else {
  $installedVersion = (Get-Content -Raw -Encoding UTF8 $installedPath | ConvertFrom-Json).version
  if ($installedVersion -ne $Version) { $problems += "installed version is $installedVersion, expected $Version" }
}
if ($problems.Count -gt 0) {
  throw ("Installed, but verification reported problems: " + ($problems -join '; '))
}
Write-Host "Installed $package@$installedVersion into profile '$profileName'." -ForegroundColor Green
if ($isDesktop) {
  Write-Host "Restart DeepSeek Harness Desktop (quit and reopen) to load the plugin's client bundle."
} else {
  Write-Host "Restart DeepSeek Harness to load the plugin's client bundle."
}
