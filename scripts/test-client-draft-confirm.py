"""Regression: the 合奏 tab's 确认创建 / 放弃 must not send an actor.
confirmDraft/rejectDraft return user-only if actor is present in query, header, or body.
"""
import pathlib, re, sys
src = (pathlib.Path(__file__).resolve().parents[1] / "lib" / "client.js").read_text()
m = re.search(r"draft:\s*async\s*\(id,\s*ok\)\s*=>\s*\{(.*?)\n        \},", src, re.S)
if not m:
    print("FAIL: could not find go.draft in lib/client.js")
    sys.exit(1)
body = m.group(1)
if "q(actor)" in body or "actor=" in body or "body.actor" in body or "'actor'" in body or '"actor"' in body:
    print("FAIL: go.draft still sends an actor; confirm would be rejected as user-only")
    print(body)
    sys.exit(1)
if "/api/requests/" not in body:
    print("FAIL: go.draft does not POST /api/requests/:id/confirm")
    sys.exit(1)
print("ok: go.draft confirm/reject has no actor")
