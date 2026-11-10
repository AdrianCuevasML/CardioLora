#!/usr/bin/env python3
"""Offline replica of the firmware beat detector (firmware/holter/holter.ino).

Feeds a PicoECG-Sim CSV through the same signal chain as the real setup
(DAC 0-65535 -> 0-3.0 V -> 10-bit ADC with a 5 V reference) and the same
integer arithmetic as the firmware, then prints the detected heart rate.
Use it to check the algorithm before touching the hardware.

Usage:
    python detector_sim.py out/ecg_072bpm.csv [--seconds 60]
    python detector_sim.py out/            # every CSV in a folder
"""
import argparse
import random
from pathlib import Path

FS = 360
MWI_LEN = 54
REFRACTORY = FS // 5
LEARN = 2 * FS
LOST = 3 * FS
MIN_THR = 300
RR_AVG = 8
VREF_SIM = 3.0  # REF3030 on the simulator board
VREF_ADC = 5.0  # The Things Uno default analog reference


def cdiv(a: int, b: int) -> int:
    """C integer division (truncates toward zero)."""
    q = abs(a) // abs(b)
    return q if (a >= 0) == (b > 0) else -q


class Detector:
    def __init__(self) -> None:
        self.hist = [0] * 5
        self.mwi = [0] * MWI_LEN
        self.mwi_sum = 0
        self.mwi_idx = 0
        self.n = 0
        self.spk = self.npk = 0
        self.thr = MIN_THR
        self.in_peak = False
        self.peak_val = self.peak_idx = 0
        self.last_beat = None
        self.rr = []
        self.bpm = 0
        self.beats = []
        self.win = []
        self.flat = False

    def on_beat(self, idx: int) -> None:
        if self.last_beat is not None:
            rr = idx - self.last_beat
            if FS // 4 <= rr <= 3 * FS:
                self.rr = (self.rr + [rr])[-RR_AVG:]
                s = sum(self.rr)
                self.bpm = min(255, (60 * FS * len(self.rr) + s // 2) // s)
                self.beats.append((idx, self.bpm))
        self.last_beat = idx

    def step(self, x: int) -> None:
        self.n += 1
        self.win.append(x)
        if len(self.win) >= FS:
            self.flat = max(self.win) - min(self.win) < 8
            self.win = []
        self.hist = [x] + self.hist[:4]
        h = self.hist
        d = 2 * h[0] + h[1] - h[3] - 2 * h[4]
        sq = (d * d) >> 2
        self.mwi_sum += sq - self.mwi[self.mwi_idx]
        self.mwi[self.mwi_idx] = sq
        self.mwi_idx = (self.mwi_idx + 1) % MWI_LEN
        m = self.mwi_sum // MWI_LEN

        if self.n <= LEARN:
            self.spk = max(self.spk, m)
            self.npk += cdiv(m - self.npk, 64)
            self.thr = max(MIN_THR, self.npk + cdiv(self.spk - self.npk, 4))
            return
        if not self.in_peak:
            if m > self.thr and (self.last_beat is None or self.n - self.last_beat > REFRACTORY):
                self.in_peak, self.peak_val, self.peak_idx = True, m, self.n
            else:
                self.npk += cdiv(m - self.npk, 128)
        else:
            if m > self.peak_val:
                self.peak_val, self.peak_idx = m, self.n
            if m < cdiv(self.thr, 2) or self.n - self.peak_idx > FS // 4:
                self.in_peak = False
                self.spk += cdiv(self.peak_val - self.spk, 8)
                self.on_beat(self.peak_idx)
        since = self.n - (self.last_beat if self.last_beat is not None else LEARN)
        if since > LOST:
            self.bpm = 0
            self.rr = []
            if since % FS == 0:
                self.spk = self.npk + cdiv((self.spk - self.npk) * 3, 4)
        self.thr = max(MIN_THR, self.npk + cdiv(self.spk - self.npk, 4))


def to_adc(dac: int, rng: random.Random) -> int:
    volts = dac / 65535 * VREF_SIM
    return max(0, min(1023, round(volts / VREF_ADC * 1023) + rng.choice((-1, 0, 0, 1))))


def run(path: Path, seconds: int) -> None:
    dac = [int(v) for v in path.read_text().split()]
    rng = random.Random(0)
    det = Detector()
    for i in range(seconds * FS):
        det.step(to_adc(dac[i % len(dac)], rng))
    settled = [b for i, b in det.beats if i > 5 * FS]
    lost = det.flat or det.bpm == 0
    if settled:
        print(f"{path.name:28s} beats={len(det.beats):4d}  bpm last={det.bpm:3d} "
              f"min={min(settled):3d} max={max(settled):3d}  signal_lost={lost}")
    else:
        print(f"{path.name:28s} no beats detected  signal_lost={lost}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("path", type=Path)
    ap.add_argument("--seconds", type=int, default=60)
    args = ap.parse_args()
    files = sorted(args.path.glob("*.csv")) if args.path.is_dir() else [args.path]
    for f in files:
        run(f, args.seconds)


if __name__ == "__main__":
    main()
