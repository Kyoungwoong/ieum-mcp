#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -gt 1 || (${1:-} != "" && $1 != --branch) ]]; then
  echo "Usage: bash scripts/check.sh [--branch]" >&2
  exit 2
fi

for file in README.md AGENTS.md CLAUDE.md CURRENT_TASK.md docs/requirements.md docs/adr/0001-context-capture.md; do
  [[ -s $file ]] || { echo "Missing or empty: $file" >&2; exit 1; }
done
grep -Fxq '@AGENTS.md' CLAUDE.md || { echo "Missing AGENTS.md import" >&2; exit 1; }
echo "Harness documents OK"

if [[ $(git rev-parse --show-toplevel 2>/dev/null || true) != "$PWD" ]]; then
  echo "No Git repository at project root. Git checks skipped." >&2
  [[ $# == 0 ]] || exit 1
  exit 0
fi
if [[ ${1:-} == --branch ]]; then
  branch=$(git branch --show-current)
  if [[ ! $branch =~ ^(feat|fix|docs|refactor|test|chore)/[a-z0-9]+(-[a-z0-9]+)*$ ]]; then
    echo "Expected a work branch such as feat/task-checkpoint. Found ${branch:-detached HEAD}" >&2
    exit 1
  fi
fi
git diff --check
git diff --cached --check
echo "Git checks OK"
