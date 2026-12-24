# Heart-rhythm alarms

How the holter decides that something is wrong with the ECG, how the decision travels to both interfaces, and how it is validated.

* **v1** (deployed, firmware of 2026-11-10): heart-rate thresholds and signal loss.
* **v2** (2026-12-08): irregular rhythm, pause and asystole alarms, plus a persistence delay on the rate alarms. Implemented in the firmware, the replica, the bridge, the TTN formatter and both dashboard tabs, and evaluated offline on the labelled dataset (section 5). Firmware v2 has been running on the board since 2026-12-08; hardware results are in [`acceptance/RESULTS.md`](acceptance/RESULTS.md) (S2–S8).

All the analysis runs **on the board** (The Things Uno). Alarms therefore keep working, and keep being sent over LoRa, when the Raspberry Pi is down.

> Prototype only. The rules below are simple heuristics validated on a public dataset; the device is not a certified medical monitor.

## 1. Processing chain

```
ADC 360 Hz ──► R-peak detector ──► RR intervals ──► heart rate (mean of last 8 RR)
   │            (Pan-Tompkins,          │                   │
   │             simplified)            │                   ├─► high / low rate alarm   (v1, + persistence in v2)
   │                                    ├─► irregularity ───┼─► irregular rhythm alarm  (v2)
   │                                    └─► long RR ────────┼─► pause alarm             (v2)
   ├─► amplitude over 1 s ─► flat line ─────────────────────┼─► signal lost (technical) (v1, narrowed in v2)
   └─► signal present but no R peak for 4 s ────────────────┴─► asystole alarm          (v2)
                                                                  │
                                       flags byte ◄───────────────┘
                                          ├─► USB "S" line every 1 s ─► bridge ─► local tab
                                          └─► LoRa uplink (byte 3): periodic 60 s, immediate on change ─► TTN ─► remote tab
```

### R-peak detection (v1, unchanged)

`firmware/holter/holter.ino`, `processSample()`:

1. 5-point derivative, squaring, 150 ms moving-window integration (Pan-Tompkins front end).
2. Adaptive threshold between a running signal level and a running noise level, learned during the first 2 s.
3. 200 ms refractory period after each beat.
4. Each accepted RR interval (250 ms to 3 s, i.e. 20–240 bpm) updates the heart rate: mean of the last 8 RR intervals.

The Python replica `testbench/detector_sim.py` reproduces this integer arithmetic exactly and is used for every offline test.

## 2. Alarm rules

| Alarm | Flag bit | Version | Rule | What it catches | Kind |
|---|---|---|---|---|---|
| High heart rate | 0 | v1 (+v2) | rate > `th_high` | tachycardia | medical |
| Low heart rate | 1 | v1 (+v2) | rate < `th_low` | bradycardia | medical |
| Signal lost | 2 | v1, narrowed in v2 | v1: flat line **or** no beat for 3 s. v2: flat line only (peak-to-peak < 8 ADC over 1 s) | electrode off, simulator stopped, cable unplugged | technical |
| Irregular rhythm | 4 | v2 | in the last 16 RR intervals, at least 8 of the 15 successive differences exceed 15.6 % of the mean RR | atrial fibrillation, frequent ectopic beats, bigeminy | medical |
| Pause | 5 | v2 | one RR interval ≥ 2.0 s while the signal is present | sinus pause, 2nd-degree block (dropped beat) | medical |
| Asystole / no QRS | 6 | v2 | signal present (not flat) but no R peak for ≥ 4 s | cardiac arrest, ventricular fibrillation without detectable QRS | medical, critical |
| Event | 3 | v1 | set in an uplink sent because a flag or a threshold changed | | transport |
| — | 7 | | reserved | | |

### Details and reasons

* **Persistence (v2).** The high and low rate alarms are raised only when the condition lasts **5 s** without interruption, and cleared with the existing 3 bpm hysteresis. A single noisy or missed beat no longer triggers an alarm. Worst-case latency at 150 bpm: about 3 s for the 8-beat mean plus 5 s, i.e. about 8 s.
* **Irregular rhythm: why "8 of 15 differences".** Counting large successive RR differences, instead of averaging them, makes the rule robust to isolated outliers:
  * a single premature beat produces only 2 large differences;
  * the 10 s loop of the simulator produces one artificial RR interval per loop (about 2 large differences every 12 beats at 72 bpm);
  * atrial fibrillation produces large differences on most beats.
  The 15.6 % margin is computed with shifts only (`(mean >> 3) + (mean >> 5)`), so the rule needs no division. The alarm clears when the count falls to 4 or less (hysteresis). These values were chosen on the dataset (section 5).
* **Signal lost vs asystole (v2).** v1 reports both a flat line and "no beat" as `signal_lost`, which mixes a technical fault with a medical emergency. v2 separates them:
  * a flat line means nothing is measured: **technical** fault;
  * a varying signal without any QRS: **asystole** alarm.
* **Pause.** An RR interval ≥ 2 s is a single event, so the flag is latched until the next uplink has been sent; this guarantees that the remote side sees it even if it lasted one beat.
* **Priority** (display order when several flags are set): signal lost > asystole > high rate > low rate > irregular > pause > normal. While the signal is lost, the medical alarms are cleared: they cannot be evaluated.

## 3. Transport

No new message type: the flags byte already exists on both paths.

| Path | Where the flags are | Change in v2 |
|---|---|---|
| USB serial, line `S,<bpm>,<flags>,…` every 1 s | `flags` field | new bits 4–6 |
| Local MQTT `holter/status` (bridge) | `flags` + one boolean per alarm | add `irregular`, `pause`, `asystole` |
| InfluxDB `holter.status` | `flags` | none (bits already stored) |
| LoRa uplink fPort 1, byte 3 | flags + bit 3 `event` | new bits 4–6; uplink stays **6 bytes** |
| TTN formatter `ttn/uplink_formatter.js` | decoded booleans | add `irregular`, `pause`, `asystole` |
| InfluxDB `holter_remote.uplink` (remote tab) | one field per alarm | add the three fields |

* **Event uplinks (v1, unchanged).** Any change of the flags triggers an immediate uplink, subject to a 15 s minimum gap between uplinks. In the worst case, a new alarm therefore reaches the remote interface 15 s plus the TTN latency (about 1–2 s) after it is raised.
* **Compatibility.** Old decoders ignore bits 4–6, so v1 dashboards keep working with a v2 board; they show the new alarms as "Normal".

## 4. Display

Both tabs keep a single "Alarm" line using the priority order above, for example `IRREGULAR RHYTHM` or `ASYSTOLE (no QRS 4 s)`.

* **Local tab:** the line is red as soon as any alarm flag is set.
* **Remote tab:** the line also says when the uplink is an event uplink.
* **Remote history:** the uplink table stores one field per alarm, so the history can show when each alarm occurred.

Files to change: `raspberry/node-red/src/local_status.js`, `raspberry/node-red/src/remote_uplink.js`, `raspberry/node-red/src/remote_history_*.js`, then `python build_flows.py` and redeploy.

## 5. Validation

### Offline: the 1,000-fragment dataset

The archive *ECG signals (1000 fragments)* (P. Pławiak, Mendeley Data v3, [doi:10.17632/7dybx7wyfn.3](https://doi.org/10.17632/7dybx7wyfn.3), CC BY 4.0) contains 1,000 real MIT-BIH fragments (lead MLII, 10 s, 360 Hz), each labelled with its rhythm:

| Class | Fragments | Expected v2 alarm |
|---|---|---|
| NSR (normal sinus rhythm) | 283 | none (specificity) |
| AFIB | 135 | irregular |
| AFL | 20 | irregular when the conduction is variable |
| PVC, APB | 133, 66 | irregular only when frequent |
| Bigeminy, Trigeminy | 55, 13 | irregular |
| SDHB (2nd-degree block) | 10 | pause (when a beat is dropped) |
| VFL, VT | 10, 10 | asystole or high rate |
| LBBB, RBBB, WPW, PR, IVR, SVTA, Fusion | others | reported, no specific target |

Procedure:

1. Convert the fragments to simulator CSV files with the scaling of the course tool `mat2csv.py` (reproduced in `testbench/dataset_eval.py`).
2. Extend `testbench/detector_sim.py` with the v2 rules (bit-exact with the firmware).
3. Run every fragment looped for 60 s (as the simulator plays it), after the 2 s learning phase.
4. Report, per class, the share of fragments raising each alarm. Sensitivity for AFIB = irregular rate on AFIB; false-alarm rate = any medical alarm on NSR.
5. Tune the four irregularity parameters on these results; report the final values and the measured rates (no target figure is claimed before the measurement).

### Results (2026-12-08)

Command: `python testbench/dataset_eval.py --out docs/evaluation/alarms_v2_per_fragment.csv` (needs `testbench/requirements-eval.txt`). Each fragment is played looped for 60 s; alarms are counted after a 15 s warm-up. Full table: [`evaluation/alarms_v2_summary.txt`](evaluation/alarms_v2_summary.txt); per fragment: [`evaluation/alarms_v2_per_fragment.csv`](evaluation/alarms_v2_per_fragment.csv).

**Choice of the irregularity parameters.** Window 16 or 32 RR intervals, margin 12.5 %, 15.6 % or 18.8 % of the mean RR, and raise thresholds from 8 to 12 of 15 were swept on the RR sequences produced by the detector (share of fragments raising the alarm):

| Window | Margin | Raise at | NSR (false alarms) | AFIB | AFL | Bigeminy |
|---|---|---|---|---|---|---|
| 16 | 12.5 % | 8 | 14 % | 94 % | 80 % | 96 % |
| 16 | 12.5 % | 10 | 3 % | 76 % | 80 % | 96 % |
| **16** | **15.6 %** | **8** | **4 %** | **81 %** | **80 %** | **96 %** |
| 16 | 18.8 % | 8 | 1 % | 66 % | 80 % | 96 % |
| 32 | 12.5 % | 16 | 6 % | 90 % | 80 % | 93 % |

The bold line keeps false alarms on normal rhythm low while detecting most AF; it needs a 16-value buffer only.

**Main results with the chosen parameters** (share of fragments raising the alarm at least once):

| Class | n | Irregular | Any medical alarm | Note |
|---|---|---|---|---|
| NSR | 283 | 4 % | 12 % | the low-rate alarms are real: records 117 and 124 are at 48 bpm (< 50) |
| AFIB | 135 | 83 % | 86 % | the rate alarms alone fire on 4 % (high) and 1 % (low) of these fragments |
| AFL | 20 | 80 % | 100 % | |
| Bigeminy | 55 | 95 % | 100 % | |
| Trigeminy | 13 | 92 % | 100 % | |
| PVC / APB | 133 / 66 | 61 % / 61 % | 65 % / 62 % | depends on how frequent the ectopic beats are |
| VT | 10 | 100 % | 100 % | |
| VFL | 10 | 80 % | 100 % | read as fast and irregular rather than asystole (see limits) |
| SDHB | 10 | 0 % | 100 % | 2:1 block at 36 bpm: low-rate alarm; no RR reaches 2 s |
| LBBB / RBBB / WPW / PR | 103 / 62 / 21 / 45 | ≤ 1 % | ≤ 18 % | conduction disorders at normal rate; RBBB alarms are record 124 at 48 bpm |

**Test-bench artefact.** The isolated pause alarms at about 48 bpm (e.g. PVC 114m-9, 202m-1) come from the 10 s loop: the gap between the last beat of a fragment and the first beat of the next loop can exceed 2 s. This affects the bench, not a continuous recording.

**Comparison with published RR-only AF detectors.** Tateno & Glass (2001) report 94.4 % sensitivity / 97.2 % specificity and Petrėnas et al. (2015) 97.1 % / 98.3 % on the MIT-BIH AF database, with longer analysis windows and ectopic-beat filtering. Our rule is simpler (16 RR intervals, integer arithmetic) and is evaluated per 10 s fragment on a different database, so the figures are not directly comparable.

### On the hardware

After flashing v2, replay through the PicoECG-Sim a few fragments chosen from the offline results (one NSR, one AFIB, one bigeminy, one SDHB, one VFL), and check, for each one, the local tab, the remote tab and the TTN uplink. These runs are added to [`acceptance/RESULTS.md`](acceptance/RESULTS.md) as scenarios S8 and following.

## 6. Cost on the board

| Resource | v1 | v2 addition |
|---|---|---|
| RAM | 8 RR intervals | +16 RR intervals (32 bytes) and a few counters (ATmega32u4: 2.5 KB RAM) |
| CPU | per sample: filter + threshold | per beat only: about 15 comparisons; nothing added per sample except the asystole timer |
| LoRa airtime | 6-byte uplink | unchanged |

## 7. Limits

* RR-based rules cannot see the shape of the QRS: wide-complex rhythms (VT, bundle branch blocks) are only detected through their rate.
* VFL may be read as a fast, irregular rhythm instead of asystole, depending on whether the detector finds peaks in the fibrillation waves; either way an alarm is raised.
* Each dataset fragment is only 10 s long and looped, so slow phenomena (paroxysmal episodes, trends) cannot be tested with the simulator.
* Thresholds are tuned on the same dataset used to measure them: the figures will be optimistic.
