#!/usr/bin/env bash
# Recreate the tiny neutral demo repo shown on screen ($DEMO_HOME/demo-repo, default /home/dev/demo-repo).
set -euo pipefail
DEMO_HOME="${DEMO_HOME:-/home/dev}"
if [[ ! -d "$DEMO_HOME" ]]; then sudo mkdir -p "$DEMO_HOME" && sudo chown "$(id -u):$(id -g)" "$DEMO_HOME"; fi
R="$DEMO_HOME/demo-repo"
rm -rf "$R"; mkdir -p "$R/build"; cd "$R"
cat > calc.py <<'PY'
"""Tiny pricing helpers for the demo shop."""


def subtotal(items):
    return sum(i["price"] * i["qty"] for i in items)


def apply_discount(total, percent):
    # BUG: percent is treated as a fraction
    return total - total * percent


def tax(total, rate=0.08):
    return round(total * rate, 2)
PY
cat > test_calc.py <<'PY'
from calc import subtotal, apply_discount, tax


def test_subtotal():
    assert subtotal([{"price": 10, "qty": 2}]) == 20


def test_discount():
    assert apply_discount(100, 10) == 90


def test_tax():
    assert tax(100) == 8.0
PY
printf '# demo-shop\n\nSmall pricing helpers (`calc.py`) with tests.\n' > README.md
printf 'zip\n' > build/old-2026-10.zip; printf 'zip\n' > build/old-2026-11.zip
git init -q; git add -A
git -c user.name=demo -c user.email=demo@example.com commit -qm "demo-shop: initial"
echo "demo repo at $R"
