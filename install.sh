#!/usr/bin/env sh
# Installs Lean Review into a project's .claude folder.
# Usage: ./install.sh <target-dir> [profile ...] [--force]
set -eu
src=$(cd "$(dirname "$0")" && pwd)
[ $# -ge 1 ] || { echo "Usage: $0 <target-dir> [profile ...] [--force]" >&2; exit 1; }
dst="$(cd "$1" && pwd)/.claude"; shift
force=0; profiles=""
for a in "$@"; do
  if [ "$a" = "--force" ]; then force=1; continue; fi
  [ -f "$src/rules/profiles/$a.md" ] || { echo "Unknown profile '$a'. See rules/profiles/." >&2; exit 1; }
  profiles="$profiles $a"
done
agent="$dst/agents/code-reviewer.md"
if [ -f "$agent" ] && [ $force -eq 0 ] && ! cmp -s "$agent" "$src/agents/code-reviewer.md"; then
  echo "$agent exists and differs. Re-run with --force to replace it." >&2; exit 1
fi
mkdir -p "$dst/agents" "$dst/skills/lean-review" "$dst/lean-review/rules/profiles"
cp "$src/agents/code-reviewer.md" "$dst/agents/"
cp "$src/skills/lean-review/SKILL.md" "$dst/skills/lean-review/"
cp "$src/rules/core.md" "$dst/lean-review/rules/"
for p in $profiles; do cp "$src/rules/profiles/$p.md" "$dst/lean-review/rules/profiles/"; done
echo "Lean Review installed in $dst"
echo "Next: add the lines in snippets/CLAUDE-snippet.md to your project's CLAUDE.md."
