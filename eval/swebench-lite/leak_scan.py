#!/usr/bin/env python3
"""Scan given roots for leaked key material. Prints paths only, never the match."""
import os, re, sys
from pathlib import Path
pat = re.compile(r"(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}")
key = os.environ.get("DEEPSEEK_API_KEY") or ""
skip = {"node_modules", ".git", "repo"}
leaks = []
for root in map(Path, sys.argv[1:]):
    if not root.exists():
        continue
    for p in root.rglob("*"):
        if not p.is_file() or any(s in p.parts for s in skip) or p.stat().st_size > 20_000_000:
            continue
        try:
            t = p.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        if pat.search(t) or (key and key in t):
            leaks.append(str(p))
for p in leaks:
    print("LEAK_PATH", p)
print("leak_scan:", "LEAK_FOUND" if leaks else "clean")
sys.exit(1 if leaks else 0)
