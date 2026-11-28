# Never signal a process bound to reserved port 3083, or $DSH_RESERVED_PID.
# Sourced by test/eval launch scripts. Safe under `set -euo pipefail`.

pid_is_reserved() {
  local pid="${1:-}"
  if [[ ! "$pid" =~ ^[0-9]+$ ]]; then
    return 1
  fi
  if [[ -n "${DSH_RESERVED_PID:-}" && "$pid" == "$DSH_RESERVED_PID" ]]; then
    return 0
  fi
  local cmd=""
  if [[ -r "/proc/${pid}/cmdline" ]]; then
    cmd="$(tr '\0' ' ' < "/proc/${pid}/cmdline" 2>/dev/null || true)"
  elif command -v ps >/dev/null 2>&1; then
    cmd="$(ps -p "$pid" -o args= 2>/dev/null || true)"
  fi
  if [[ "$cmd" == *"--port 3083"* || "$cmd" == *"--port=3083"* ]]; then
    return 0
  fi
  return 1
}
