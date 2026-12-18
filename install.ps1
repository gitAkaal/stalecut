<#
.SYNOPSIS
  Installs Stalecut into a project.
.DESCRIPTION
  -Tool claude  (default) .claude/skills/stalecut + .claude/agents/code-reviewer.md  (Claude Code; GitHub Copilot reads it too)
  -Tool agents  .agents/skills/stalecut  (OpenAI Codex, GitHub Copilot, Gemini CLI)
  -Force replaces an existing install, including any edits to its rules.
  -NoMap leaves out the reference map (map/, about 8 MB, needs Node 22.22+); reviews then use the search procedure.
.EXAMPLE
  .\install.ps1 -Target C:\code\myapp -Tool agents
#>
param(
  [Parameter(Mandatory)][string]$Target,
  [ValidateSet('claude', 'agents')][string]$Tool = 'claude',
  [switch]$Force,
  [switch]$NoMap
)
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$dst = Join-Path (Resolve-Path $Target) ".$Tool"
$skill = Join-Path $dst 'skills/stalecut'

foreach ($p in $dst, (Join-Path $dst 'skills'), $skill) {
  if ((Test-Path $p) -and ((Get-Item $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "$p is a link or junction; remove it yourself first." }
}
if (Test-Path $skill) {
  if (-not $Force) { throw "$skill already exists. Re-run with -Force to replace it (rule edits there will be lost)." }
  Remove-Item $skill -Recurse -Force
}
New-Item -ItemType Directory -Force (Split-Path $skill) | Out-Null
Copy-Item (Join-Path $src 'skills/stalecut') $skill -Recurse
if ($NoMap) { Remove-Item (Join-Path $skill 'map') -Recurse -Force }

if ($Tool -eq 'claude') {
  New-Item -ItemType Directory -Force (Join-Path $dst 'agents') | Out-Null
  Copy-Item (Join-Path $src 'agents/code-reviewer.md') (Join-Path $dst 'agents') -Force
}
Write-Host "Stalecut installed in $skill"
Write-Host "Restart your agent, then ask it to run stalecut (Claude Code: /stalecut, Codex: `$stalecut)."
