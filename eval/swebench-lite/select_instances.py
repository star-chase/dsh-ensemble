#!/usr/bin/env python3
"""Pick the 20-instance SWE-bench Lite subset (reproducible, no hand-picking).

Rule: take all 300 instance_ids of SWE-bench Lite test split, sort them
lexicographically, shuffle with random.Random(20261204), keep the first 20.
Only replacement rule: if an instance's published harness image cannot be
pulled, skip it and take the next id in the shuffled order (recorded).
"""
import json, random, sys
from pathlib import Path

SEED = 20261204
N = 20
HERE = Path(__file__).resolve().parent


def main():
    from datasets import load_dataset
    ds = load_dataset("SWE-bench/SWE-bench_Lite", split="test")
    ids = sorted(ds["instance_id"])
    order = ids[:]
    random.Random(SEED).shuffle(order)
    skip = set(json.loads((HERE / "skipped.json").read_text())) if (HERE / "skipped.json").exists() else set()
    chosen = [i for i in order if i not in skip][:N]
    out = {"dataset": "SWE-bench/SWE-bench_Lite", "split": "test", "seed": SEED, "n": N,
           "rule": "sorted(instance_ids) -> random.Random(seed).shuffle -> first N (skip only if image unavailable)",
           "skipped": sorted(skip), "instance_ids": chosen}
    (HERE / "instances.json").write_text(json.dumps(out, indent=2) + "\n")
    print("\n".join(chosen))


if __name__ == "__main__":
    sys.exit(main())
