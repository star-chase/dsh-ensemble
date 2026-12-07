#!/usr/bin/env python3
"""Loopback OpenAI-compatible stub for group B's placeholder owner session.

dsh-ensemble only lets the dispatcher that owns a team create tasks on it, so a
group-B task needs *some* owner session. This stub backs that session: every
request gets the fixed text reply "收到。" with zero usage and no tool calls, so the
owner never plans, re-dispatches, verifies or talks to the worker. Binds 127.0.0.1 only.
"""
import json, os, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("OWNER_STUB_PORT", "3093"))
CALLS = {"n": 0}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        body = json.dumps({"ok": True, "calls": CALLS["n"]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)

    def do_POST(self):
        n = int(self.headers.get("content-length") or 0)
        try:
            req = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            req = {}
        CALLS["n"] += 1
        model = req.get("model") or "owner-stub"
        base = {"id": f"stub-{CALLS['n']}", "object": "chat.completion.chunk", "created": int(time.time()), "model": model}
        if req.get("stream"):
            self.send_response(200)
            self.send_header("content-type", "text/event-stream"); self.send_header("cache-control", "no-cache")
            self.end_headers()
            for ch in ({"index": 0, "delta": {"role": "assistant", "content": "收到。"}, "finish_reason": None},
                       {"index": 0, "delta": {}, "finish_reason": "stop"}):
                self.wfile.write(f"data: {json.dumps({**base, 'choices': [ch]}, ensure_ascii=False)}\n\n".encode())
            usage = {**base, "choices": [], "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}}
            self.wfile.write(f"data: {json.dumps(usage)}\n\ndata: [DONE]\n\n".encode())
            self.wfile.flush()
        else:
            body = json.dumps({**base, "object": "chat.completion", "choices": [{"index": 0, "message": {"role": "assistant", "content": "收到。"}, "finish_reason": "stop"}],
                               "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}}, ensure_ascii=False).encode()
            self.send_response(200); self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
