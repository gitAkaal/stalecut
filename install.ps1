<#
.SYNOPSIS
  Installs Lean Review into a project's .claude folder.
.EXAMPLE
  .\install.ps1 -Target C:\code\myapp -Profiles kotlin-android
#>
param(
  [Parameter(Mandatory)][string]$Target,
  [string[]]$Profiles = @(),
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$Profiles = @($Profiles -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$src = $PSScriptRoot
$dst = Join-Path (Resolve-Path $Target) '.claude'

foreach ($p in $Profiles) {
  if (-not (Test-Path (Join-Path $src "rules/profiles/$p.md"))) { throw "Unknown profile '$p'. See rules/profiles/." }
}
$agent = Join-Path $dst 'agents/code-reviewer.md'
if ((Test-Path $agent) -and -not $Force -and
    (Get-FileHash $agent).Hash -ne (Get-FileHash (Join-Path $src 'agents/code-reviewer.md')).Hash) {
  throw "$agent exists and differs. Re-run with -Force to replace it."
}

$copies = @(
  @{ From = 'agents/code-reviewer.md';    To = 'agents' },
  @{ From = 'skills/lean-review/SKILL.md'; To = 'skills/lean-review' },
  @{ From = 'rules/core.md';              To = 'lean-review/rules' }
) + ($Profiles | ForEach-Object { @{ From = "rules/profiles/$_.md"; To = 'lean-review/rules/profiles' } })

foreach ($c in $copies) {
  $dir = Join-Path $dst $c.To
  New-Item -ItemType Directory -Force $dir | Out-Null
  Copy-Item (Join-Path $src $c.From) $dir -Force
}
Write-Host "Lean Review installed in $dst"
Write-Host "Next: add the lines in snippets/CLAUDE-snippet.md to your project's CLAUDE.md."
