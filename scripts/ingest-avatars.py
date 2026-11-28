#!/usr/bin/env python3
"""Ingest ensemble avatar files into avatars/neon/ and validate them.

  python3 scripts/ingest-avatars.py                       # from /workspace/ensemble-avatars-v2/ -> avatars/neon/
  python3 scripts/ingest-avatars.py --src DIR --dest DIR
  python3 scripts/ingest-avatars.py --check               # validate only, copy nothing
  python3 scripts/ingest-avatars.py --only harp,oboe      # a subset

Instrument ids come from AVATAR_IDS in lib/avatars.js (single source of truth). For each id the drop folder should hold
<id>.png <id>.webp <id>.gif (see /workspace/ensemble-avatars-v2/SPEC.md). Rules (errors stop that instrument from being copied):
  png   256x256, RGBA, a transparent background (corner pixels alpha 0), has visible content
  webp  512x512, animated, >= 12 frames, loops forever, <= 600 KB, transparent
  gif   256x256, animated, same frame count as the webp, loops forever (opaque; baked on the dark board colour #12141c)
Missing ids are reported ("missing") and are not an error unless --strict. Exit code 1 on any invalid file (or on missing with --strict).
"""
import argparse, pathlib, re, shutil, sys
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[1]
WEBP_MAX = 600 * 1024
BOARD_BG = (0x12, 0x14, 0x1c)


def ids_from_js():
    src = (ROOT / "lib" / "avatars.js").read_text()
    m = re.search(r"export const AVATAR_IDS = \[([^\]]*)\]", src)
    if not m: sys.exit("cannot find AVATAR_IDS in lib/avatars.js")
    return re.findall(r"'([a-z0-9-]+)'", m.group(1))


def frames_of(im):
    n = getattr(im, "n_frames", 1)
    return n


def validate(src, id_):
    errs, warns, info = [], [], {}
    p = {e: src / f"{id_}.{e}" for e in ("png", "webp", "gif")}
    for e, f in p.items():
        if not f.exists(): errs.append(f"{id_}.{e}: missing")
    if errs: return errs, warns, info
    # png
    try:
        im = Image.open(p["png"]); im.load()
        if im.size != (256, 256): errs.append(f"png: size {im.size}, need 256x256")
        if im.mode != "RGBA": errs.append(f"png: mode {im.mode}, need RGBA")
        else:
            a = im.getchannel("A"); lo, hi = a.getextrema()
            corners = [a.getpixel(c) for c in ((0, 0), (255, 0), (0, 255), (255, 255))]
            if max(corners) > 8: errs.append(f"png: background is not transparent (corner alpha {corners})")
            if hi < 128: errs.append("png: nothing visible (max alpha < 128)")
            if lo != 0: warns.append("png: no fully transparent pixel")
    except Exception as ex: errs.append(f"png: unreadable ({ex})")
    # webp
    try:
        im = Image.open(p["webp"]); nf = frames_of(im)
        info["webp_frames"] = nf
        if im.size != (512, 512): errs.append(f"webp: size {im.size}, need 512x512")
        if nf < 12: errs.append(f"webp: {nf} frame(s), need an animation of >= 12 frames")
        if im.info.get("loop", 0) != 0: errs.append(f"webp: loop={im.info.get('loop')}, need 0 (forever)")
        if p["webp"].stat().st_size > WEBP_MAX: errs.append(f"webp: {p['webp'].stat().st_size // 1024} KB, max {WEBP_MAX // 1024} KB")
        im.seek(0); a = im.convert("RGBA").getchannel("A"); c = [a.getpixel(x) for x in ((0, 0), (511, 0), (0, 511), (511, 511))]
        if max(c) > 8: errs.append(f"webp: background is not transparent (corner alpha {c})")
        dur = im.info.get("duration")
        if dur is not None and not (40 <= dur <= 120): warns.append(f"webp: frame duration {dur} ms (spec 80 ms)")
    except Exception as ex: errs.append(f"webp: unreadable ({ex})")
    # gif
    try:
        im = Image.open(p["gif"]); nf = frames_of(im)
        info["gif_frames"] = nf
        if im.size != (256, 256): errs.append(f"gif: size {im.size}, need 256x256")
        if nf < 12: errs.append(f"gif: {nf} frame(s), need an animation of >= 12 frames")
        if im.info.get("loop", 0) != 0: errs.append(f"gif: loop={im.info.get('loop')}, need 0 (forever)")
        if "webp_frames" in info and nf != info["webp_frames"]: errs.append(f"gif: {nf} frames but webp has {info['webp_frames']}")
        im.seek(0); px = im.convert("RGB").getpixel((0, 0))
        if max(abs(px[i] - BOARD_BG[i]) for i in range(3)) > 6: warns.append(f"gif: corner colour {px} is not the board background #12141c")
    except Exception as ex: errs.append(f"gif: unreadable ({ex})")
    return errs, warns, info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--src", default="/workspace/ensemble-avatars-v2"); ap.add_argument("--dest", default=str(ROOT / "avatars" / "neon"))
    ap.add_argument("--check", action="store_true"); ap.add_argument("--strict", action="store_true"); ap.add_argument("--only", default="")
    a = ap.parse_args()
    src, dest = pathlib.Path(a.src), pathlib.Path(a.dest)
    ids = ids_from_js()
    if a.only: ids = [i for i in ids if i in set(a.only.split(","))]
    if not src.is_dir(): sys.exit(f"source folder not found: {src}")
    bad, missing, copied = [], [], []
    for id_ in ids:
        have = [e for e in ("png", "webp", "gif") if (src / f"{id_}.{e}").exists()]
        if not have: missing.append(id_); print(f"  missing  {id_}"); continue
        errs, warns, info = validate(src, id_)
        for w in warns: print(f"  warn     {id_}: {w}")
        if errs:
            bad.append(id_)
            for e in errs: print(f"  INVALID  {id_}: {e}")
            continue
        if not a.check:
            dest.mkdir(parents=True, exist_ok=True)
            for e in ("png", "webp", "gif"): shutil.copyfile(src / f"{id_}.{e}", dest / f"{id_}.{e}")
        copied.append(id_); print(f"  ok       {id_}  ({info.get('webp_frames')} frames)")
    stray = sorted(p.name for p in src.glob("*") if p.suffix in (".png", ".webp", ".gif") and p.stem not in ids and p.stem not in (a.only.split(",") if a.only else []) and not re.search(r"(overview|check|preview|sheet)", p.stem))
    if stray: print("  note     files that are not an instrument id (ignored):", ", ".join(stray))
    print(f"{'validated' if a.check else 'ingested'} {len(copied)}/{len(ids)}; invalid {len(bad)}; missing {len(missing)}")
    sys.exit(1 if bad or (a.strict and missing) else 0)


main()
