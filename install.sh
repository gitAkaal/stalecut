#!/usr/bin/env sh
# Installs Lean Review into a project.
# Usage: ./install.sh <target-dir> [claude|agents] [--force]
#   claude (default): .claude/skills/lean-review + .claude/agents/code-reviewer.md (Claude Code; GitHub Copilot reads it too)
#   agents:           .agents/skills/lean-review (OpenAI Codex, GitHub Copilot, Gemini CLI)
#   --force replaces an existing install, including any edits to its rules.
set -eu
src=$(cd "$(dirname "$0")" && pwd)
[ $# -ge 1 ] || { echo "Usage: $0 <target-dir> [claude|agents] [--force]" >&2; exit 1; }
target=$(cd "$1" && pwd); shift
tool=claude; force=0
for a in "$@"; do
  case "$a" in
    --force) force=1 ;;
    claude|agents) tool=$a ;;
    *) echo "Unknown option '$a'. Use claude, agents or --force." >&2; exit 1 ;;
  esac
done
dst="$target/.$tool"; skill="$dst/skills/lean-review"
if [ -e "$skill" ]; then
  [ $force -eq 1 ] || { echo "$skill already exists. Re-run with --force to replace it (rule edits there will be lost)." >&2; exit 1; }
  rm -rf "$skill"
fi
mkdir -p "$dst/skills"
cp -R "$src/skills/lean-review" "$skill"
if [ "$tool" = claude ]; then
  mkdir -p "$dst/agents"
  cp "$src/agents/code-reviewer.md" "$dst/agents/"
fi
echo "Lean Review installed in $skill"
echo "Restart your agent, then ask it to run lean review (Claude Code: /lean-review, Codex: \$lean-review)."
