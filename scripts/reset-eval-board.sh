#!/usr/bin/env bash
# Reset the eval board data (teams, tasks, scopes, dispatchers, preferences)
# before a run so no team/scope from a previous run is left behind.
# The old directory is moved aside, not deleted. Eval homes only.
set -euo pipefail
HOME_DIR="${1:-${DSH_HOME:-}}"
if [[ -z "$HOME_DIR" ]]; then
  echo "reset-eval-board: DSH_HOME (or arg 1) required" >&2; exit 2
fi
base="$(basename "$HOME_DIR")"
if [[ "$HOME_DIR" == "/workspace/dsh-sandbox/dsh-home" || "$base" != *eval* ]]; then
  echo "reset-eval-board: refusing $HOME_DIR (eval homes only; name must contain 'eval')" >&2
  exit 2
fi
BOARD="$HOME_DIR/dispatch-board"
if [[ -d "$BOARD" ]]; then
  BAK="$HOME_DIR/dispatch-board.bak-$(date +%Y%m%d-%H%M%S)"
  mv "$BOARD" "$BAK"
  echo "reset-eval-board: moved $BOARD -> $BAK"
fi
mkdir -p "$BOARD"
