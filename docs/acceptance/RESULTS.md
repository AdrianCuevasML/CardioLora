# Acceptance tests — results (Phase 6)

Two sessions in the lab:

* **2026-12-08** — firmware v1, scenario S1 (below, unchanged).
* **2026-12-15** — firmware v2 (rhythm alarms), physician web app, scenarios S2–S8.

All times in this document and in the exported data are **UTC**. The dashboards and the web app show local time (CET = UTC+1). Raw data exported from InfluxDB is in [`data/`](data/). Dashboard and web-app screenshots are in [`screenshots/`](screenshots/).

## Test setup

| Element | Configuration |
|---|---|
| Signal source | PicoECG-Sim on a Windows PC (COM4). Session 1 used the course GUI. Session 2 used `testbench/sim_drive.py`, which sends the same serial protocol (stop, load 3600 samples, run) from the command line. CSV files: `testbench/signals/` and `testbench/signals/mitbih/`. |
| Analog link | jack tip → A0, sleeve → GND of The Things Uno |
| Holter | The Things Uno on USB `/dev/ttyACM0` of the Raspberry Pi 2. Firmware: `firmware/holter`, v1 in session 1, v2 in session 2. |
| Server | Raspberry Pi 2: `holter-bridge`, InfluxDB 1.8, Mosquitto, Node-RED. Interfaces: tabs "Holter local" and "Holter remote (TTN)" on `/ui`, and the physician app on `/holter/app/`. |
| LoRaWAN | TTN eu1, application `adrian-aymen-ceri-holter-ecg`. SF7. Periodic uplink every 60 s; event uplink on any flag change, at most one every 15 s. |
| Initial thresholds | 50 / 120 bpm |
| Screenshots | headless Edge (Playwright) from a PC on the lab network |
| Session-2 action log | [`data/actions_2026-12-15.jsonl`](data/actions_2026-12-15.jsonl): every simulator command, threshold change, acknowledgement and screenshot, with its time |

## Pre-test checks

| Check | 2026-12-08 | 2026-12-15 |
|---|---|---|
| Services `holter-bridge`, `influxdb`, `mosquitto`, `nodered` | active | active |
| Clock | NTP synchronised | NTP synchronised |
| Board on USB | detected (`2341:8036` Arduino Leonardo) | detected |
| LoRaWAN | joined, `TX_OK` every 60 s | joined, `TX_OK` every 60 s |
| Without signal | `bpm = 0`, flags = 4 (`signal_lost`), uplinks `000000043278` | same |
| End to end with `ecg_072bpm.csv` | 72 bpm locally and remotely | 72 bpm locally and remotely |
| Educational-use notice | — | visible on both dashboard tabs and in the web app ([`notice_local.png`](screenshots/notice_local.png), [`notice_remote.png`](screenshots/notice_remote.png), [`notice_app.png`](screenshots/notice_app.png)) |

How to read the uplink hex strings: `bpm_avg bpm_min bpm_max flags th_low th_high` ([`PROTOCOLS.md`](../PROTOCOLS.md)). For example, `969696093278` decodes to 150/150/150 bpm, flags 9 = high + event, thresholds 0x32/0x78 = 50/120.

## Scenario results

| # | Scenario | Expected | Observed | Status |
|---|---|---|---|---|
| S1 | `ecg_072bpm.csv` (2026-12-08) | ≈72 bpm locally and remotely, no alarm | Local: 72 bpm, flags 0, 360 samples/s, 0 samples dropped, 0 batches lost. Remote: 72/72/72 (fcnt 42–52), "Normal". Link: RSSI −54 to −63 dBm, SNR 9.25–11 dB | **PASS** |
| S2 | `ecg_150bpm.csv` | high alarm, immediate event uplink, shown and acknowledged remotely | See S2 below | **PASS** |
| S3 | `ecg_042bpm.csv` | low alarm locally and remotely | See S3 below | **PASS** |
| S4 | simulator stopped, then restarted | `signal_lost` (technical), cleared on restart | See S4 below | **PASS** |
| S5 | thresholds 60/100 by downlink, then `ecg_120bpm.csv` | downlink echoed in the next uplink; high alarm at 120 bpm | See S5 below | **PASS** |
| S6 | Pi software stopped | the board keeps sending LoRa summaries to TTN | See S6 below | **PASS** |
| S7 | gateway unreachable | local recording unaffected | not provoked (no access to the gateway); observed once by chance: 7 uplinks lost at TTN, 183,599 / 183,600 samples recorded locally | **PASS (observed, not provoked)** |
| S8 | six MIT-BIH fragments on the hardware | same alarms as the offline replica | 5 of 6 identical; VFL: high and irregular raised, pause not raised | **PASS with 1 deviation** |

### S2 — high heart rate (150 bpm)

| Time (UTC) | Event |
|---|---|
| 14:55:17.8 | `ecg_150bpm.csv` playing. The load itself stops the simulator for about 7 s, so `signal_lost` appears from 14:55:14 to 14:55:18. |
| 14:55:23 | event uplink fcnt 37, `764898083278` (signal-lost cleared) |
| 14:55:24 | local flag `high` (150 bpm), after the 5 s persistence |
| 14:55:38 | event uplink fcnt 38, `969696093278` (high + event), 15 s after the previous uplink (minimum gap) |
| ≈14:55:43 | web app shows "!! HIGH HEART RATE (> 120 bpm)", 25 s after the start of the signal ([`S2_app_overview.png`](screenshots/S2_app_overview.png)) |
| 14:56:38 | periodic uplink fcnt 39, `96969601` (high, still active) |
| 14:58:37 | episode acknowledged in the web app by "AC" with the comment "Acceptance test S2 (simulated 150 bpm)" ([`S2_app_events_ack.png`](screenshots/S2_app_events_ack.png), [`data/acks_2026-12-15.csv`](data/acks_2026-12-15.csv)) |

The high episode ended at 14:57:18, when the simulator was stopped to load the next file (fcnt 40, flags 12 = `signal_lost` + event). The first beats after the flat interval then gave one pause (fcnt 41, flags 40). Both come from the test procedure (see Observations), not from the 150 bpm signal. Evidence: [`S2_local.png`](screenshots/S2_local.png), [`S2_app_events.png`](screenshots/S2_app_events.png).

### S3 — low heart rate (42 bpm)

| Time (UTC) | Event |
|---|---|
| 14:58:50 | `ecg_042bpm.csv` playing (stop-and-load: `signal_lost` 14:58:47–14:58:51, then one pause flag, as in S2) |
| 14:59:04 | local flag `low` (42 bpm) |
| 14:59:18 | event uplink fcnt 45, `2A2A2A0A3278` (low + event); web app shows the low alarm about 30 s after the start of the signal |
| 15:00:18 | periodic uplink fcnt 46, flags 2 (low still active) |
| 15:00:59 | 72 bpm loaded without stopping the simulator; local flags 0 at 15:01:02; event uplink fcnt 47, flags 8 (cleared) at 15:01:02 |

Evidence: [`S3_local.png`](screenshots/S3_local.png), [`S3_app_overview.png`](screenshots/S3_app_overview.png), [`S3_app_events.png`](screenshots/S3_app_events.png).

### S4 — signal lost

| Time (UTC) | Event |
|---|---|
| 15:01:05 | simulator stopped (flat output) |
| 15:01:07 | local flag `signal_lost`, 2 s later |
| 15:01:17 | event uplink fcnt 48, `4039480C3278` (`signal_lost` + event), delayed by the 15 s minimum gap after fcnt 47 |
| 15:01:41 | simulator restarted with 72 bpm |
| 15:01:42 | local flags 0; event uplink fcnt 49, `000000083278`. bpm 0 is expected here: no RR interval had been measured yet. |

The web app showed the technical alarm "Signal lost" and then closed the episode (25 s). Evidence: [`S4_local.png`](screenshots/S4_local.png), [`S4_app_overview.png`](screenshots/S4_app_overview.png).

### S5 — remote thresholds by downlink (requirement R4)

| Time (UTC) | Event |
|---|---|
| 15:02:47.3 | thresholds 60/100 sent from the web app ("Change thresholds…", initials AC, reason "Acceptance test S5"). Status "sent" ([`S5_app_pending.png`](screenshots/S5_app_pending.png)) |
| 15:02:48.5 | board log `RX,2 3C64`: downlink fPort 2 `[60, 100]` received in the receive window of the uplink then in progress. The new thresholds are written to EEPROM (`config` source `LORA`). |
| 15:02:57.6 | event uplink fcnt 51, `484848083C64`, echoes 60/100. Web app status "confirmed" 10 s after sending, counter "1 of 10 downlinks used today" ([`S5_app_confirmed.png`](screenshots/S5_app_confirmed.png)) |
| 15:03:12.8 | `ecg_120bpm.csv` playing |
| 15:03:20 | local `high` with the new threshold; event uplink fcnt 52, `574879093C64` (87/72/121, high + event). Web app: "!! HIGH HEART RATE (> 100 bpm)" |
| 15:05:01.7 | 72 bpm playing; cleared at 15:05:05 (fcnt 54, flags 8) |
| 15:05:06.9 | defaults 50/120 sent; received by the board at 15:05:10.4; echoed by fcnt 55 at 15:05:20.5 ("confirmed") |

Two downlinks were used, within TTN's limit of 10 per day. Exported data: [`threshold_changes_2026-12-15.csv`](data/threshold_changes_2026-12-15.csv), [`config_2026-12-15.csv`](data/config_2026-12-15.csv). Evidence: [`S5_local.png`](screenshots/S5_local.png), [`S5_app_overview.png`](screenshots/S5_app_overview.png), [`S5_app_events.png`](screenshots/S5_app_events.png).

### S6 — Pi software stopped

At 15:22:32 the holter software was stopped on the Pi (`sudo systemctl stop holter-bridge nodered`): no more local recording (last status row 15:22:30) and no more remote interface. The board stays powered by USB and keeps running.

TTN uplinks were captured from a separate process on the Pi, `~/ttn_capture.py`, which subscribes to the TTN MQTT broker. The capture is in [`S6_ttn_capture_2026-12-15.csv`](data/S6_ttn_capture_2026-12-15.csv).

* The capture started at fcnt 75. fcnt 75 to 80 arrived every 60 s with no gap, `4e4d4f003278` (78/77/79 bpm, no alarm), RSSI −51 to −62 dBm, SNR 8 to 10.25 dB.
* fcnt 81 and 82 (flags 12, `signal_lost` + event) were sent when the simulator was unplugged and replugged at the end of the test. They show that alarm transmission continues without the Pi.

After `sudo systemctl start holter-bridge nodered` (before 15:31:19), fcnt 81 onwards were stored again. The database `holter_remote` has no rows for fcnt 72–80. This gap is expected: the remote side runs on the Pi, so nothing records the uplinks while it is down (a known limitation). The board's analysis and LoRa transmission do not depend on the Pi.

### S7 — gateway unreachable (not provoked; observed once by chance)

The team has access only to the Raspberry Pi, the Uno and the simulator. It has no access to the TTN gateway, its antenna or the TTN configuration, so the radio link could not be cut on purpose.

**Unplanned outage, 2026-12-15 16:06–16:14 UTC.** Seven uplinks never reached TTN:

* The board sent fcnt 133 to 139 every 60 s, and the modem reported `TX_OK` for each. The RN2483 reports the end of the transmission, not its reception.
* A capture subscribed directly to the TTN MQTT broker (`~/ttn_capture.py`) received nothing during the gap.
* Reception resumed with fcnt 140 at **−119 dBm / SNR −5.75 dB**, against −51 to −58 dBm before the gap. This suggests that the nearby gateway stopped receiving and that a distant gateway picked up the board. The cause was not verified (no access to the gateway).
* During the 510 s from 16:06:30 to 16:15:00, the local recording was unaffected:
  * **183,599 raw samples** were stored, of 183,600 expected at 360 Hz;
  * 510 status lines were stored, one per second;
  * `overflow` stayed at 0;
  * the rate was a steady 72 bpm.

Data: [`S7_unplanned_uplinks_2026-12-15.csv`](data/S7_unplanned_uplinks_2026-12-15.csv), [`S7_unplanned_lora_events_2026-12-15.csv`](data/S7_unplanned_lora_events_2026-12-15.csv), [`S7_unplanned_local_counts_2026-12-15.csv`](data/S7_unplanned_local_counts_2026-12-15.csv).

Supporting evidence:

* Throughout session 2 (4,408 status rows, 14:20–15:50), every status line reports `overflow` = 0. No sample was dropped on the board, including during every LoRa transmission, and the bridge reported 0 lost USB batches.
* The modem driver is non-blocking (firmware design), and uplinks are unconfirmed, so the firmware never waits for the network.

**Procedure for a controlled run** (requires access to the gateway):

1. Power off the gateway, or put the Uno in a closed metal box (USB cable passing through), for 3 minutes.
2. Expected: `TX_OK` still logged, the uplinks missing at TTN, and the local tab and InfluxDB `holter` unaffected (`overflow` = 0, 360 samples/s).

### S8 — MIT-BIH fragments played on the hardware

Six fragments of the 1,000-fragment dataset were exported with `python testbench/dataset_eval.py --export-dir testbench/signals/mitbih` and played one after the other.

The expected result is the output of the bit-exact firmware replica: `python testbench/detector_sim.py testbench/signals/mitbih`, 60 s per fragment.

| Fragment | Played (UTC) | Replica (expected) | Hardware (observed) | Result |
|---|---|---|---|---|
| NSR-100m-0 (normal sinus rhythm) | 15:05:27 | 76–79 bpm, no alarm | 77–79 bpm, flags 0 (uplinks fcnt 56–57) | match |
| AFIB-201m-0 (atrial fibrillation) | 15:46:19 (re-run) | 80–86 bpm, irregular | 80–86 bpm. `irregular` from 15:46:38, 12 s after the start. Event uplink fcnt 112, flags 24 (irregular + event). | match |
| Bigeminy-106m-0 (ventricular bigeminy) | 15:32:28 | 42–87 bpm, irregular | 82 bpm. `irregular` from 15:32:40. Event uplink fcnt 86 (84/81/87 bpm), flags 24. | match |
| SDHB-231m-0 (2nd-degree heart block) | 15:33:51 | 36 bpm, low | 36–41 bpm. `low` from 15:34:00. Event uplink fcnt 88, flags 10. Periodic uplink fcnt 89: 36 bpm, flags 2. | match |
| IVR-207m-0 (idioventricular rhythm) | 15:35:14 | 39–50 bpm, pause, asystole (4 s) | `asystole` 15:35:15–17, then repeated `pause`. 49–50 bpm. Event uplinks fcnt 90–95, flags 40 (pause + event). | match |
| VFL-207m-0 (ventricular flutter) | 15:36:37 | 22–175 bpm, high, irregular, pause | 108–175 bpm. `irregular` from 15:36:44, `high` intermittent. Event uplinks fcnt 96–99: 131–137 bpm avg, max 175, flags 25 (high + irregular + event). No `pause`. | **partial**: pause not raised |

Notes:

* The first AFIB attempt (15:07:00) is **not valid**. The simulator acknowledged the load, but the recorded rate kept the exact NSR values (77–79 bpm, same distribution as during the following 13 min), and the next command at 15:08:27 got no reply: the Pico program had stopped responding while its DMA kept playing the previous signal (see Observations). The screenshot of that attempt is kept as [`S8_local_AFIB-201m-0_not_played.png`](screenshots/S8_local_AFIB-201m-0_not_played.png). After a power cycle of the simulator the remaining fragments were played, and AFIB was re-run at the end of the session.
* VFL deviation: on the hardware, the detector kept finding beats often enough that no RR interval reached 2 s. The analog path (DAC, cable, ADC noise) is not modelled by the replica. The likely explanation is that one extra detection split each long interval, but this was not verified. The clinically relevant alarms for this rhythm (high rate, irregular) were raised.
* The IVR asystole flag appeared right after the load interval. The replica raises it for the same fragment (4 s), so it is counted as a match, but it cannot be separated from the power-up effect described in Observations.

Evidence: `S8_local_<fragment>.png` for each fragment, [`S8_app_events.png`](screenshots/S8_app_events.png) (alarm journal), [`S8_app_events_afib_rerun.png`](screenshots/S8_app_events_afib_rerun.png), [`uplinks_2026-12-15.csv`](data/uplinks_2026-12-15.csv), [`status_1s_2026-12-15.csv`](data/status_1s_2026-12-15.csv).

## Requirement coverage (CDC)

| Requirement | Interface | Evidence |
|---|---|---|
| L1 Raw ECG measurements | local | "Raw sample" (ADC and mV), 360 samples/s (S1, all S8 screenshots) |
| L2 Live ECG plot | local | "Live ECG" canvas (S1, S8) |
| L3 History over an adjustable period, with the plot of the recorded ECG | local | From/To + Load, Last 30 s / 10 min / 1 h; 10,670 raw samples plotted for a 30 s window (S1); [`S8_local_AFIB-201m-0.png`](screenshots/S8_local_AFIB-201m-0.png) |
| L4 LoRa RSSI / SNR | local | "LoRa link" group (S1–S8) |
| R1 Heart rate from TTN | remote | gauge and 6 h chart (S1); web app overview (S2–S5) |
| R2 Heart-rate history between two timestamps | remote | From/To + Load (S1); web app "Review" with CSV export |
| R3 LoRa RSSI / SNR | remote | "LoRa link" group (S1); web app overview card (S5) |
| R4 Remote alarm thresholds | remote | S5: downlink 60/100 confirmed by the device echo 10 s after sending; alarm raised at 120 bpm with the new limit; defaults restored the same way |

## Issues found and fixed

| Session | Issue | Cause | Fix |
|---|---|---|---|
| 1 | Remote history: Load / Last buttons not visible | `ui_template` "History period" declared 1 row high | height 2 rows (`build_flows.py`) |
| 1 | Local "Heart rate, last 10 min" chart hidden under the History group | "Heart rate" group taller than the first layout row | gauge and chart set to 3 rows |
| 1 | Deployed `hl_l_init_th` older than the repo version | raw-byte fallback never redeployed | deployed with the fixes |
| 2 | Web app: all views displayed at once | `.view{display:flex}` overrode the `hidden` attribute | `[hidden]{display:none !important}` |
| 2 | Web app: horizontal overflow at phone width | screen-reader-only text positioned against the page | `.table-wrap{position:relative}` |

Deployment method: flows merged into the running Node-RED through its admin HTTP API with `raspberry/node-red/deploy.py`, keeping the non-Holter nodes, including the tab "LoRa - Built-in nodes only", unchanged.

## Observations

* **Reload artefact (test procedure).** Loading a CSV stops the simulator for about 7 s, so the board sees a flat line: `signal_lost`, then one `pause` from the first RR interval after the gap. These appear in the alarm journal after every stop-and-load and end the episode in progress (S2, S3). Loading while the simulator plays avoids it (`sim_drive.py --seamless`), but see the next point.
* **Simulator hang.** After seven loads in a row without a stop (15:00–15:07), the Pico program stopped answering serial commands while its DMA kept playing the last waveform. A power cycle fixed it. `sim_drive.py` therefore stops before loading by default.
* **False asystole at power-up.** Twice (14:27:25 and 15:31:26), right after the simulator was plugged in or powered, a handling transient with a peak-to-peak amplitude of 12–17 ADC counts was above the 8-count `signal_lost` limit but contained no QRS. The board raised `asystole` for 1–2 s, and the web app recorded one "!!! Asystole" episode. **Proposed smallest fix (not implemented):** start the 4 s asystole timer only after the signal has been present for 4 s, as the warm-up already does for the rate.
* **InfluxDB reachable without authentication.** InfluxDB listens on port 8086 on all interfaces with authentication disabled, so anyone on the lab network can read or write both databases. Smallest fix: `bind-address = "127.0.0.1:8086"` in `[http]` (Node-RED and the bridge are on the Pi), or enable `auth-enabled`. Not changed, to keep the tested configuration.
* **Node-RED without authentication.** The editor, the admin API, the dashboards and the web app are open on the lab network (`adminAuth` and `httpNodeAuth` not set).
* **Manual acknowledgement during the session.** At 15:35:31 a signal-lost episode was acknowledged from the web app with initials "PEPE" and the comment "sick". This was not part of the test procedure. It shows that, without authentication, initials are not verified.
* **InfluxDB writes rejected after boot (session 1).** The Pi has no real-time clock. Until NTP corrects the date, samples fall outside the retention policy and are rejected (69 `HTTP 400` in 2 min). Rule: wait for `timedatectl` to report synchronisation before recording.
* **RSSI/SNR source.** Both interfaces display the RSSI/SNR measured by the gateway(s) and reported in the TTN uplink metadata. The RN2483 cannot measure how its own uplink was received.
* **Uplink loss.** Frame counters were consecutive for every uplink the Pi recorded between 14:20 and 15:50 (fcnt 5–114). The gap fcnt 72–80 is the S6 interval when the Pi software was stopped, and the captured frames 75–80 did reach TTN. The only real radio loss is the S7 outage (fcnt 133–139).
* **Airtime measured by TTN.** In the S6 capture, the TTN metadata reports `consumed_airtime` = 0.051456 s for 7 of the 8 uplinks. This is exactly the 51.456 ms computed with the Semtech formula. The eighth uplink reports 0.056576 s, which is consistent with extra bytes in the frame header (likely a MAC-command answer; not verified).
