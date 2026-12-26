param(
  [switch]$NoSetup,
  [switch]$NoSkill,
  [switch]$DryRun,
  [switch]$ReadOnly,
  [string]$Agents = $env:ACTOS_MCP_AGENTS,
  [string]$Toolsets = $env:ACTOS_MCP_TOOLSETS,
  [string]$Local = $env:ACTOS_MCP_LOCAL_DIR,
  [switch]$Help
)

$ErrorActionPreference = "Stop"
$Pkg = "@actos-dev/mcp"
$SkillRepo = "actos-dev/skills"
$SkillName = "actos-mcp"

if ($env:ACTOS_MCP_NO_SETUP -eq "1") { $NoSetup = $true }
if ($env:ACTOS_MCP_NO_SKILL -eq "1") { $NoSkill = $true }
if ($env:ACTOS_MCP_DRY_RUN -eq "1") { $DryRun = $true }
if ($env:ACTOS_MCP_READ_ONLY -eq "1") { $ReadOnly = $true }

if ($Help) {
  Write-Host @"
Install @actos-dev/mcp, configure coding agents, and install the actos-mcp skill.

Usage:
  install.ps1 [-NoSetup] [-NoSkill] [-Agents <csv>] [-Toolsets <csv>] [-ReadOnly] [-Local <dir>] [-DryRun] [-Help]
"@
  exit 0
}

function Invoke-Step {
  param([string[]]$Cmd)
  if ($DryRun) {
    Write-Host "[dry-run] $($Cmd -join ' ')"
    return
  }
  $Exe = $Cmd[0]
  if ($Cmd.Length -gt 1) {
    $Rest = $Cmd[1..($Cmd.Length - 1)]
    & $Exe @Rest
  } else {
    & $Exe
  }
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed with exit code $LASTEXITCODE: $($Cmd -join ' ')"
  }
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js (>= 20) is required. Install it from https://nodejs.org/"
}

$NodeMajor = [int](node -p 'process.versions.node.split(".")[0]')
if ($NodeMajor -lt 20) {
  throw "Node.js >= 20 is required (found $(node -v))."
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw "npm is required but was not found on PATH."
}

Write-Host "Installing $Pkg..."
if ($Local) {
  Invoke-Step @("npm", "install", "-g", $Local)
} else {
  try {
    Invoke-Step @("npm", "install", "-g", $Pkg)
  } catch {
    Write-Warning "Global install failed; falling back to npx execution."
  }
}

if (-not $NoSetup) {
  $SetupArgs = @("setup")
  if ($Agents) {
    $SetupArgs += @("--agents", $Agents)
  } else {
    $SetupArgs += "--all"
  }
  if ($Toolsets) { $SetupArgs += @("--toolsets", $Toolsets) }
  if ($ReadOnly) { $SetupArgs += "--read-only" }
  if ($DryRun) { $SetupArgs += "--dry-run" }

  if (Get-Command actos-mcp -ErrorAction SilentlyContinue) {
    Write-Host "Running: actos-mcp $($SetupArgs -join ' ')"
    & actos-mcp @SetupArgs
  } elseif (Get-Command npx -ErrorAction SilentlyContinue) {
    Write-Host "Running: npx -y $Pkg $($SetupArgs -join ' ')"
    if ($DryRun) {
      Write-Host "[dry-run] npx -y $Pkg $($SetupArgs -join ' ')"
    } else {
      & npx -y $Pkg @SetupArgs
    }
  } else {
    Write-Warning "Neither actos-mcp nor npx found; skipping setup."
  }
}

if (-not $NoSkill) {
  if (Get-Command npx -ErrorAction SilentlyContinue) {
    Write-Host "Installing companion skill ($SkillName)..."
    try {
      Invoke-Step @("npx", "-y", "skills", "add", $SkillRepo, "--skill", $SkillName, "-y")
    } catch {
      Write-Warning "Companion skill install skipped or failed."
    }
  } else {
    Write-Warning "npx not found; skipping companion skill install."
  }
}

Write-Host "Done! Run 'actos-mcp doctor' to verify your setup."
