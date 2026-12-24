#!/usr/bin/env python3
"""Evaluate the firmware alarms on a labelled ECG dataset.

Reads the 1,000 MIT-BIH fragments (10 s, 360 Hz, lead MLII) straight from
"ECG signals (1000 fragments).zip", scales each one exactly like
the course tool mat2csv.py, plays it looped through the bit-exact
firmware replica (detector_sim.py) and reports, per rhythm class, the share of
fragments that raised each alarm after the warm-up.

Usage:
    python dataset_eval.py [--seconds 60] [--out results.csv] [--export-dir DIR --export-class AFIB ...]

The archive is not in the repository: download it from https://doi.org/10.17632/7dybx7wyfn.3
(P. Plawiak, CC BY 4.0) and place it at the path in ZIP below.

Needs numpy and scipy (requirements-eval.txt).
"""
import argparse
import csv
import io
import re
import zipfile
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import scipy.io

import detector_sim as ds

HERE = Path(__file__).resolve().parent
ZIP = HERE.parent / "reference/picoecg-sim/data/simulator/ECG signals (1000 fragments).zip"
NAME = re.compile(r"MLII/(\d+) ([^/]+)/(\d+m) \((\d+)\)\.mat$")
ALARMS = [ds.F_HIGH, ds.F_LOW, ds.F_LOST, ds.F_IRREGULAR, ds.F_PAUSE, ds.F_ASYSTOLE]


def scale(val: np.ndarray) -> list[int]:
    """Same scaling as mat2csv.py: min..max plus 5 % margin each side -> 0..65536."""
    lo, hi = float(val.min()), float(val.max())
    margin = 0.05 * (hi - lo)
    lo, hi = lo - margin, hi + margin
    return [int((x - lo) * 65536 // (hi - lo)) for x in val]


def load_fragments() -> list[tuple[str, str, list[int]]]:
    out = []
    with zipfile.ZipFile(ZIP) as z:
        for name in z.namelist():
            m = NAME.match(name)
            if not m:
                continue
            mat = scipy.io.loadmat(io.BytesIO(z.read(name)))
            out.append((m.group(2), f"{m.group(3)}-{m.group(4)}", scale(mat["val"].ravel())))
    return out


def evaluate(item: tuple[str, str, list[int], int]) -> dict:
    cls, frag, dac, seconds = item
    det, seconds_set = ds.simulate(dac, seconds)
    settled = [b for i, b in det.beats if i > 15 * ds.FS]
    row = {"class": cls, "fragment": frag, "beats": len(det.beats),
           "bpm_min": min(settled) if settled else 0, "bpm_max": max(settled) if settled else 0}
    row.update({ds.FLAG_NAMES[f]: seconds_set[f] for f in ALARMS})
    return row


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--seconds", type=int, default=60)
    ap.add_argument("--out", type=Path, help="per-fragment results CSV")
    ap.add_argument("--export-dir", type=Path, help="write simulator CSV files for the classes in --export-class")
    ap.add_argument("--export-class", nargs="*", default=[])
    args = ap.parse_args()

    frags = load_fragments()
    if args.export_dir:
        for cls, frag, dac in frags:
            if cls in args.export_class:
                d = args.export_dir / cls
                d.mkdir(parents=True, exist_ok=True)
                (d / f"{cls}-{frag}.csv").write_text("\n".join(map(str, dac)) + "\n")

    with ProcessPoolExecutor() as pool:
        rows = list(pool.map(evaluate, [(c, f, d, args.seconds) for c, f, d in frags], chunksize=8))

    if args.out:
        with args.out.open("w", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=list(rows[0]))
            w.writeheader()
            w.writerows(rows)

    by_class = defaultdict(list)
    for r in rows:
        by_class[r["class"]].append(r)
    names = [ds.FLAG_NAMES[f] for f in ALARMS]
    print(f"{'class':10s} {'n':>4s} " + " ".join(f"{n:>11s}" for n in names) + "   any medical")
    for cls in sorted(by_class, key=lambda c: -len(by_class[c])):
        rs = by_class[cls]
        pct = [100 * sum(1 for r in rs if r[n] > 0) / len(rs) for n in names]
        medical = 100 * sum(1 for r in rs if any(r[n] > 0 for n in names if n != "signal_lost")) / len(rs)
        print(f"{cls:10s} {len(rs):4d} " + " ".join(f"{p:10.0f}%" for p in pct) + f"   {medical:10.0f}%")
    print(f"\n{len(rows)} fragments, {args.seconds} s each (alarms counted after 15 s); "
          f"cell = share of fragments that raised the alarm at least once")


if __name__ == "__main__":
    main()
