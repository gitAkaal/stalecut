<#
.SYNOPSIS
  Installs Lean Review into a project.
.DESCRIPTION
  -Tool claude  (default) .claude/skills/lean-review + .claude/agents/code-reviewer.md  (Claude Code; GitHub Copilot reads it too)
  -Tool agents  .agents/skills/lean-review  (OpenAI Codex, GitHub Copilot, Gemini CLI)
  -Force replaces an existing install, including any edits to its rules.
.EXAMPLE
  .\install.ps1 -Target C:\code\myapp -Tool agents
#>
param(
  [Parameter(Mandatory)][string]$Target,
  [ValidateSet('claude', 'agents')][string]$Tool = 'claude',
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$dst = Join-Path (Resolve-Path $Target) ".$Tool"
$skill = Join-Path $dst 'skills/lean-review'

if (Test-Path $skill) {
  if (-not $Force) { throw "$skill already exists. Re-run with -Force to replace it (rule edits there will be lost)." }
  Remove-Item $skill -Recurse -Force
}
New-Item -ItemType Directory -Force (Split-Path $skill) | Out-Null
Copy-Item (Join-Path $src 'skills/lean-review') $skill -Recurse

if ($Tool -eq 'claude') {
  New-Item -ItemType Directory -Force (Join-Path $dst 'agents') | Out-Null
  Copy-Item (Join-Path $src 'agents/code-reviewer.md') (Join-Path $dst 'agents') -Force
}
Write-Host "Lean Review installed in $skill"
Write-Host "Restart your agent, then ask it to run lean review (Claude Code: /lean-review, Codex: `$lean-review)."
