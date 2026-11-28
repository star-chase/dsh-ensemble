"""Append non-sensitive log lines from the running demo instance to $FOOTAGE/logs.txt (plugin trace + demo mock log).
Tokens / pairing codes never appear in these sources; a redaction pass runs anyway."""
import json, os, pathlib, re, sys, time
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import demo_lib as d

OUT = pathlib.Path(os.environ.get("FOOTAGE", str(pathlib.Path(__file__).resolve().parents[2] / "ensemble-video-footage")))
label = sys.argv[1] if len(sys.argv) > 1 else "take"
RED = re.compile(r"(token|pair(ing)?[_ -]?code|code|authorization|api[_-]?key)([\"'=: ]+)([A-Za-z0-9_\-\.]{6,})", re.I)
red = lambda s: RED.sub(lambda m: m.group(1) + m.group(3) + "<redacted>", s)
assert d.pair()
lines = [f"===== {label}: plugin trace (GET /dispatch-board/api/test/trace), times UTC as logged =====" ]
st, j = d.http("GET", "/test/trace")
for it in j.get("items") or j.get("trace") or []:
    lines.append(red(json.dumps(it, ensure_ascii=False)))
lines.append(f"===== {label}: demo mock model log (127.0.0.1:{d.MOCK_PORT}) =====")
ml = pathlib.Path(d.DSH_HOME) / "logs" / "mock.out"
if ml.exists():
    for l in ml.read_text(errors="replace").splitlines():
        if "[demo]" in l or "model=" in l:
            lines.append(red(l))
with (OUT / "logs.txt").open("a") as f:
    f.write("\n".join(lines) + "\n\n")
print(f"appended {len(lines)} lines")
