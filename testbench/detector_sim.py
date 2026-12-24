#!/usr/bin/env python3
"""Offline replica of the firmware beat detector and alarms (firmware/holter/holter.ino).

Feeds a PicoECG-Sim CSV through the same signal chain as the real setup
(DAC 0-65535 -> 0-3.0 V -> 10-bit ADC with a 5 V reference) and the same
integer arithmetic as the firmware, then prints the detected heart rate and
the alarms raised (rules in docs/ALARMS.md). Use it to check the algorithm
before touching the hardware.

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
# rhythm alarms (docs/ALARMS.md)
RR_WIN = 16            # RR intervals used by the irregularity rule
# a successive RR difference is 'large' when > 15.6 % of the mean RR (tuned on the dataset, docs/ALARMS.md)
IRR_ON = 8             # irregular when >= 8 of the 15 differences are large
IRR_OFF = 4            # cleared when <= 4
PAUSE = 2 * FS         # one RR >= 2 s with the signal present
ASYSTOLE = 4 * FS      # signal present, no R peak for 4 s
PERSIST_S = 5          # rate alarms need the condition for 5 s
HYSTERESIS = 3         # bpm
F_HIGH, F_LOW, F_LOST, F_EVENT, F_IRREGULAR, F_PAUSE, F_ASYSTOLE = 1, 2, 4, 8, 16, 32, 64
FLAG_NAMES = {F_HIGH: "high", F_LOW: "low", F_LOST: "signal_lost", F_IRREGULAR: "irregular",
              F_PAUSE: "pause", F_ASYSTOLE: "asystole"}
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
        # rhythm analysis
        self.rr_win = []
        self.irregular = False
        self.pause = False          # latched until the next uplink (firmware) / read by the caller here
        self.th_low, self.th_high = 50, 120
        self.alarm_high = self.alarm_low = False
        self.high_s = self.low_s = 0
        self.flags = 0

    def check_irregular(self) -> None:
        w = self.rr_win
        mean = sum(w) >> 4
        tol = (mean >> 3) + (mean >> 5)  # 15.6 % of the mean RR, shifts only
        k = sum(1 for i in range(1, RR_WIN) if abs(w[i] - w[i - 1]) > tol)
        if not self.irregular and k >= IRR_ON:
            self.irregular = True
        elif self.irregular and k <= IRR_OFF:
            self.irregular = False

    def update_alarms(self) -> int:
        """Called once per second, like updateAlarms() in the firmware."""
        since = self.n - (self.last_beat if self.last_beat is not None else LEARN)
        lost = self.flat
        asystole = not lost and since >= ASYSTOLE
        if lost or asystole:
            self.alarm_high = self.alarm_low = False
            self.high_s = self.low_s = 0
            self.irregular = False
        else:
            if self.alarm_high:
                if self.bpm + HYSTERESIS <= self.th_high:
                    self.alarm_high = False
            else:
                self.high_s = self.high_s + 1 if self.bpm > self.th_high else 0
                if self.high_s >= PERSIST_S:
                    self.alarm_high = True
            if self.alarm_low:
                if self.bpm >= self.th_low + HYSTERESIS or self.bpm == 0:
                    self.alarm_low = False
            else:
                self.low_s = self.low_s + 1 if 0 < self.bpm < self.th_low else 0
                if self.low_s >= PERSIST_S:
                    self.alarm_low = True
        self.flags = ((F_HIGH if self.alarm_high else 0) | (F_LOW if self.alarm_low else 0) |
                      (F_LOST if lost else 0) | (F_IRREGULAR if self.irregular else 0) |
                      (F_PAUSE if self.pause else 0) | (F_ASYSTOLE if asystole else 0))
        return self.flags

    def on_beat(self, idx: int) -> None:
        if self.last_beat is not None:
            rr = idx - self.last_beat
            if rr >= PAUSE and not self.flat:
                self.pause = True
            if FS // 4 <= rr <= 3 * FS:
                self.rr = (self.rr + [rr])[-RR_AVG:]
                s = sum(self.rr)
                self.bpm = min(255, (60 * FS * len(self.rr) + s // 2) // s)
                self.beats.append((idx, self.bpm))
                self.rr_win = (self.rr_win + [rr])[-RR_WIN:]
                if len(self.rr_win) == RR_WIN:
                    self.check_irregular()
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
            self.rr_win = []
            if since % FS == 0:
                self.spk = self.npk + cdiv((self.spk - self.npk) * 3, 4)
        self.thr = max(MIN_THR, self.npk + cdiv(self.spk - self.npk, 4))


def to_adc(dac: int, rng: random.Random) -> int:
    volts = dac / 65535 * VREF_SIM
    return max(0, min(1023, round(volts / VREF_ADC * 1023) + rng.choice((-1, 0, 0, 1))))


def simulate(dac: list[int], seconds: int, warmup_s: int = 15) -> tuple["Detector", dict[int, int]]:
    """Play a looped recording; return the detector and, per alarm flag, the seconds it was set after warm-up.

    The pause flag is cleared after each 60 s period, as the firmware does once the uplink is sent."""
    rng = random.Random(0)
    det = Detector()
    seconds_set = {f: 0 for f in FLAG_NAMES}
    for i in range(seconds * FS):
        det.step(to_adc(dac[i % len(dac)], rng))
        if (i + 1) % FS == 0:
            sec = (i + 1) // FS
            flags = det.update_alarms()
            if sec > warmup_s:
                for f in seconds_set:
                    if flags & f:
                        seconds_set[f] += 1
            if sec % 60 == 0:
                det.pause = False
    return det, seconds_set


def run(path: Path, seconds: int) -> None:
    dac = [int(v) for v in path.read_text().split()]
    det, seconds_set = simulate(dac, seconds)
    settled = [b for i, b in det.beats if i > 5 * FS]
    alarms = ", ".join(f"{FLAG_NAMES[f]} {n} s" for f, n in seconds_set.items() if n) or "none"
    if settled:
        print(f"{path.name:28s} beats={len(det.beats):4d}  bpm last={det.bpm:3d} "
              f"min={min(settled):3d} max={max(settled):3d}  alarms: {alarms}")
    else:
        print(f"{path.name:28s} no beats detected  alarms: {alarms}")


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
