#!/usr/bin/env python3
"""Generate synthetic ECG recordings for PicoECG-Sim at a known heart rate.

Output format (expected by the simulator GUI/CLI and firmware):
3600 unsigned 16-bit integers, one per line, no header = 10 s at 360 Hz.

The simulator replays the 10 s buffer in a loop. To avoid a glitch (and a
phantom beat) at the loop point, every file contains a whole number of beats,
so the heart rate is rounded to a multiple of 6 bpm (N beats in 10 s = 6*N bpm).

Each beat is a sum of Gaussians (P, Q, R, S, T waves). P and T positions scale
with the RR interval so that fast rhythms still look plausible.

Usage:
    python make_test_ecg.py --bpm 72 --out ecg_072bpm.csv
    python make_test_ecg.py --set out/          # standard test set
"""
import argparse
import math
import random
from pathlib import Path

FS = 360
N_SAMPLES = 3600
DAC_MAX = 65535
MARGIN = 0.05  # same 5 % margin as the course tool mat2csv.py

# (amplitude, centre relative to R in s at RR = 1 s, width in s)
WAVES = [
    (0.15, -0.20, 0.025),  # P
    (-0.12, -0.035, 0.010),  # Q
    (1.00, 0.0, 0.012),  # R
    (-0.25, 0.035, 0.012),  # S
    (0.30, 0.25, 0.050),  # T
]

STANDARD_SET = [36, 42, 60, 72, 90, 120, 150, 180]


def beats_for(bpm: float) -> int:
    n = max(1, round(bpm / 6))
    return n


def synth(bpm: float, noise: float = 0.0, wander: float = 0.0, seed: int = 0) -> tuple[list[float], int]:
    n_beats = beats_for(bpm)
    rr = 10.0 / n_beats
    scale = math.sqrt(rr)  # Bazett-like scaling of P/T positions
    rng = random.Random(seed)
    sig = []
    for i in range(N_SAMPLES):
        t = i / FS
        phase = t % rr  # time since the last R peak
        v = 0.0
        for k in (-1, 0, 1):  # neighbouring beats, periodic over 10 s
            dt = phase - k * rr
            for amp, mu, sd in WAVES:
                mu_s = mu * scale if abs(mu) > 0.1 else mu
                v += amp * math.exp(-((dt - mu_s) ** 2) / (2 * sd * sd))
        if wander:
            v += wander * math.sin(2 * math.pi * 0.2 * t)  # 0.2 Hz, 2 periods in 10 s
        if noise:
            v += rng.gauss(0, noise)
        sig.append(v)
    return sig, n_beats * 6


def to_dac(sig: list[float]) -> list[int]:
    lo, hi = min(sig), max(sig)
    span = (hi - lo) or 1.0
    lo -= span * MARGIN
    hi += span * MARGIN
    return [max(0, min(DAC_MAX, round((v - lo) / (hi - lo) * DAC_MAX))) for v in sig]


def write_csv(values: list[int], path: Path) -> None:
    assert len(values) == N_SAMPLES
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(str(v) for v in values) + "\n", encoding="ascii")


def flat_line() -> list[int]:
    return [DAC_MAX // 2] * N_SAMPLES


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bpm", type=float, help="target heart rate (rounded to a multiple of 6)")
    ap.add_argument("--noise", type=float, default=0.0, help="gaussian noise, fraction of R amplitude (e.g. 0.02)")
    ap.add_argument("--wander", type=float, default=0.0, help="baseline wander amplitude (e.g. 0.2)")
    ap.add_argument("--out", type=Path, help="output CSV file")
    ap.add_argument("--set", type=Path, metavar="DIR", help="write the standard test set into DIR")
    args = ap.parse_args()

    if args.set:
        for bpm in STANDARD_SET:
            sig, real = synth(bpm)
            write_csv(to_dac(sig), args.set / f"ecg_{real:03d}bpm.csv")
        sig, real = synth(72, noise=0.03, wander=0.2, seed=1)
        write_csv(to_dac(sig), args.set / f"ecg_{real:03d}bpm_noisy.csv")
        write_csv(flat_line(), args.set / "flat_signal_lost.csv")
        print(f"Wrote {len(STANDARD_SET) + 2} files to {args.set}")
        return

    if args.bpm is None or args.out is None:
        ap.error("give --bpm and --out, or --set DIR")
    sig, real = synth(args.bpm, args.noise, args.wander)
    write_csv(to_dac(sig), args.out)
    note = "" if real == args.bpm else f" (rounded from {args.bpm:g})"
    print(f"{args.out}: {real} bpm{note}")


if __name__ == "__main__":
    main()
