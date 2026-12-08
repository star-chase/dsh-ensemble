#!/usr/bin/env bash
# Round-2 orchestrator (run detached: setsid nohup sg docker -c <this script>). Waits until SWEB_NOT_BEFORE (default 2026-12-08 18:00:30
# Asia/Shanghai), then runs both groups (run.sh full), grades incrementally (r2_grader.py), and at the end: official-harness grading of
# whatever is left, pause scan, REPORT-r2.md, leak scan, local commit (never pushes). Real model calls happen only inside run.sh, after the wait.
# Never prints DEEPSEEK_API_KEY (only tested with [ -n ]).
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKETCH_DIR="$(cd "$HERE/../.." && pwd)"
export SWEB_WORK="${SWEB_WORK:-/workspace/swebench-lite-work-r2}"
export SWEB_RESULTS_DIR=results-r2 SWEB_PROGRESS_FILE=PROGRESS-r2.md
# --- round-2 caps (all at the standard/peak list price); round 1 was 0.20 / 6M / 1200 s / $2
export SWEB_RUN_CAP_USD="${SWEB_RUN_CAP_USD:-0.40}" SWEB_RUN_CAP_INPUT_TOKENS="${SWEB_RUN_CAP_INPUT_TOKENS:-12000000}" SWEB_RUN_CAP_WALL_S="${SWEB_RUN_CAP_WALL_S:-2400}"
export SWEB_TOTAL_CAP_USD="${SWEB_TOTAL_CAP_USD:-5.0}" SWEB_PROJECTION_STOP=0 SWEB_NO_TASK_S=180
export SWEB_NOT_BEFORE="${SWEB_NOT_BEFORE:-2026-12-08 18:00:30}"
PY="$SKETCH_DIR/../swebench-venv/.venv/bin/python"
LOG="$SWEB_WORK/r2-orchestrator.log"
PROG="$HERE/PROGRESS-r2.md"
mkdir -p "$SWEB_WORK"
ts() { TZ=Asia/Shanghai date '+%Y-%m-%d %H:%M:%S Asia/Shanghai'; }
note() { echo "- $(ts) $*" >>"$PROG"; echo "$(ts) $*" >>"$LOG"; }

note "[orchestrator] pid $$ started; waiting until $SWEB_NOT_BEFORE before the first real model call"
nb=$(date -d "$SWEB_NOT_BEFORE" +%s)
while (( $(date +%s) < nb )); do sleep 15; done
note "[orchestrator] wait over; preflight"
[[ -n "${DEEPSEEK_API_KEY:-}" ]] || { note "[orchestrator] ABORT: DEEPSEEK_API_KEY not set in the detached environment"; exit 1; }
if ! docker info >/dev/null 2>&1; then
  note "[orchestrator] docker daemon not reachable; trying to start dockerd (sudo, no socket chmod)"
  sudo -n bash -c 'nohup setsid dockerd >>/var/log/dockerd.log 2>&1 </dev/null &'
  for i in $(seq 1 30); do docker info >/dev/null 2>&1 && break; sleep 2; done
fi
docker info >/dev/null 2>&1 || { note "[orchestrator] ABORT: docker daemon unavailable"; exit 1; }

FLAG="$SWEB_WORK/r2-grader.stop"; rm -f "$FLAG"
"$PY" "$HERE/r2_grader.py" "$FLAG" >>"$SWEB_WORK/r2-grader.log" 2>&1 &
GPID=$!
note "[orchestrator] grader pid $GPID; caps: run \$$SWEB_RUN_CAP_USD / $SWEB_RUN_CAP_INPUT_TOKENS input tok / $SWEB_RUN_CAP_WALL_S s, total \$$SWEB_TOTAL_CAP_USD (standard price)"

nfin() { ls "$HERE/results-r2/runs"/*/*.json 2>/dev/null | wc -l; }
for attempt in 1 2 3; do
  note "[orchestrator] run.sh full attempt $attempt (finished runs so far: $(nfin)/40)"
  "$HERE/run.sh" full --force >>"$SWEB_WORK/r2-run.log" 2>&1
  rc=$?
  note "[orchestrator] run.sh exit code $rc; finished runs $(nfin)/40"
  (( $(nfin) >= 40 )) && break
  [[ $rc == 6 || $rc == 3 || $rc == 4 ]] && break      # 6 = budget stop, 3/4 = guard refusals: do not retry
  sleep 60
done

touch "$FLAG"; wait "$GPID" 2>/dev/null
note "[orchestrator] final grading + report"
"$PY" "$HERE/evaluate.py" --results results-r2 --max-workers 2 >>"$SWEB_WORK/r2-final-eval.log" 2>&1 || note "[orchestrator] evaluate.py exited non-zero (see r2-final-eval.log); rerun: $PY eval/swebench-lite/evaluate.py --results results-r2"
"$PY" "$HERE/pause_scan.py" "$SWEB_WORK/dsh-home-swebench-eval" >>"$SWEB_WORK/r2-final-eval.log" 2>&1 || true
"$PY" "$HERE/make_report_r2.py" >>"$SWEB_WORK/r2-final-eval.log" 2>&1 || note "[orchestrator] make_report_r2.py failed; rerun: SWEB_RESULTS_DIR=results-r2 $PY eval/swebench-lite/make_report_r2.py"
if "$PY" "$HERE/leak_scan.py" "$HERE/results-r2" "$HERE/PROGRESS-r2.md" "$HERE/REPORT-r2.md" >>"$LOG" 2>&1; then
  cd "$SKETCH_DIR" && git add eval/swebench-lite/results-r2 eval/swebench-lite/PROGRESS-r2.md eval/swebench-lite/REPORT-r2.md 2>>"$LOG" \
    && git commit -q -m "eval/swebench-lite: round 2 (grace caps) results, grades, report" >>"$LOG" 2>&1 \
    && note "[orchestrator] committed locally (not pushed): $(git rev-parse --short HEAD)"
else
  note "[orchestrator] leak_scan flagged something; NOT committing. Inspect $LOG"
fi
note "[orchestrator] DONE"
