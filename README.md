<div align="center">

# CardioLora: connected Holter ECG over LoRaWAN

**Edge ECG analysis on The Things Uno · local recording on a Raspberry Pi · remote supervision through The Things Network**

M2 SYRIUS, Avignon Université — course *AMS application IoT et edge computing* — Adrian Cuevas, Aymen Keskas — December 2026

<img src="docs/img/hero-ecg.svg" alt="Two MIT-BIH ECG fragments replayed by the simulator: normal sinus rhythm at 78 bpm, atrial fibrillation with the irregular-rhythm alarm" width="100%">

[**Running it**](#running-it) · [Acceptance results](docs/acceptance/RESULTS.md) · [Setup guide](docs/SETUP.md)

</div>

> [!WARNING]
> **Educational prototype - not a medical device, not for diagnosis.** Every signal is simulated or comes from a public research database. No patient data is used.

## At a glance

| | |
|---|---|
| **Signal** | PicoECG-Sim board replaying ECG recordings at 360 Hz through a 3.5 mm jack |
| **Edge** | The Things Uno (ATmega32u4 + RN2483): R-peak detection, heart rate and 6 alarm rules, all on the board |
| **Local path** | every sample over USB to the Raspberry Pi; 7 days in InfluxDB; live dashboard `/ui` |
| **Remote path** | 6-byte summary over LoRaWAN every 60 s and on any alarm change; dashboard tab and physician web app `/holter/app/` |
| **Downlink** | alarm thresholds set remotely, confirmed by the device in its next uplink |
| **Validation** | 26 unit tests · alarm rules evaluated on 1,000 labelled MIT-BIH fragments · 8 acceptance scenarios on the real chain |

## Interfaces

Real screenshots of the acceptance tests on the hardware; click one to open the full page.

<a href="docs/acceptance/screenshots/S8_local_AFIB-201m-0.png"><img src="docs/img/ui-local.png" alt="Local dashboard: live ECG of an atrial-fibrillation fragment, heart-rate gauge, irregular-rhythm alarm, LoRa link and recorded history" width="100%"></a>

<sub><b>Local dashboard</b> <code>/ui</code>: live ECG, raw values, heart rate and alarm, recorded history, LoRa RSSI/SNR. Here an MIT-BIH atrial-fibrillation fragment raises the irregular-rhythm alarm.</sub>

<table>
<tr>
<td width="50%"><a href="docs/acceptance/screenshots/S2_app_overview.png"><img src="docs/img/ui-app-alarm.png" alt="Physician app with a high heart rate alarm at 150 bpm" width="100%"></a><br><sub><b>Physician app</b> <code>/holter/app/</code>: a 150 bpm signal has just raised the high-rate alarm. Built only from TTN uplinks.</sub></td>
<td width="50%"><a href="docs/acceptance/screenshots/S8_app_events_afib_rerun.png"><img src="docs/img/ui-app-journal.png" alt="Alarm journal with start, end, duration and acknowledgement of each episode" width="100%"></a><br><sub><b>Alarm journal</b>: every episode with start, end, duration and rate, acknowledged with initials and a comment.</sub></td>
</tr>
<tr>
<td><a href="docs/acceptance/screenshots/app/review_acceptance_session.png"><img src="docs/img/ui-app-review.png" alt="Review of a period: heart-rate band with shaded alarm episodes" width="100%"></a><br><sub><b>Period review</b>: heart rate with the alarm episodes shaded, data coverage and CSV export.</sub></td>
<td><a href="docs/acceptance/screenshots/app/dark_dialog_thresholds.png"><img src="docs/img/ui-app-thresholds.png" alt="Dialog to change the alarm thresholds, dark theme" width="100%"></a><br><sub><b>Remote thresholds</b> (dark theme): sent by downlink, confirmed by the device echo, limited to TTN's 10 downlinks per day.</sub></td>
</tr>
</table>

## How it works

<img src="docs/img/data-paths.svg" alt="Data paths: every sample over USB to the Raspberry Pi, 6-byte summaries over LoRaWAN through The Things Network, thresholds back by downlink" width="100%">

The design follows one constraint: LoRaWAN carries a few bytes per minute, and TTN's fair-use policy allows about 30 s of airtime per device per day. The raw ECG (about 450 bytes/s) therefore never leaves the patient side:

* **The board analyses the signal.** A simplified Pan–Tompkins detector runs in integer arithmetic, sampled by a Timer1 interrupt at 360 Hz. The alarms are decided next to the signal, so they still reach TTN when the Pi is down (acceptance S6).
* **The local path keeps everything.** Raw samples, beats and a status line every second go to InfluxDB and to the live dashboard.
* **The remote path receives summaries only.** Each uplink is `[bpm_avg, bpm_min, bpm_max, flags, th_low, th_high]` (6 bytes, fPort 1). The thresholds are echoed in every uplink, which is how a remote change is confirmed.

### Alarm rules (on the board)

| Alarm | Rule | Priority |
|---|---|---|
| High / low heart rate | outside the thresholds for 5 s, 3 bpm hysteresis | medium |
| Irregular rhythm | ≥ 8 of the last 15 successive RR differences above 15.6 % of the mean RR | low |
| Pause | one RR interval ≥ 2 s | medium |
| Asystole | signal present but no R peak for 4 s | high |
| Signal lost | flat line (peak-to-peak < 8 ADC counts over 1 s) | technical |

Details and design rationale: [`docs/ALARMS.md`](docs/ALARMS.md). Priorities follow the convention of IEC 60601-1-8.

### An alarm, end to end (measured in acceptance S2)

```mermaid
sequenceDiagram
    autonumber
    participant S as PicoECG-Sim
    participant U as The Things Uno
    participant L as Pi - local /ui
    participant T as The Things Network
    participant A as Physician app
    S->>U: 150 bpm signal starts (t = 0 s)
    Note over U: rate above 120 bpm for 5 s
    U->>L: status line, flag "high" (t = 6 s)
    U->>T: event uplink, flags = high + event (t = 20 s)
    Note over U,T: at most one event uplink every 15 s
    T->>A: uplink over MQTT
    Note over A: episode opened "!! HIGH HEART RATE" (about 25 s)
    A->>A: physician acknowledges, with initials and comment
```

### Changing the thresholds remotely (measured in acceptance S5)

```mermaid
sequenceDiagram
    autonumber
    participant A as Physician app
    participant T as The Things Network
    participant U as The Things Uno
    A->>T: downlink fPort 2 [60, 100] (t = 0 s), status "sent"
    Note over T,U: class A - delivered in the receive window after an uplink
    T->>U: downlink received (t = 1.2 s)
    Note over U: thresholds saved in EEPROM
    U->>T: next uplink echoes 60 / 100 (t = 10 s)
    T->>A: echo matches, status "confirmed", 1 of 10 daily downlinks used
```

## Running it

1. **Wire** the simulator jack to The Things Uno (tip → A0, sleeve → GND) and the Uno to the Raspberry Pi by USB.
2. **TTN**: create an application and an OTAA device (EU868); put its AppKey in `firmware/holter/secrets.h` (copy of `secrets.example.h`).
3. **Flash** `firmware/holter` as an Arduino Leonardo (Arduino IDE or `arduino-cli`).
4. **Raspberry Pi**: install InfluxDB 1.x (tested with 1.8.10), Mosquitto and Node-RED, then enable the service `raspberry/bridge/holter-bridge.service`.
5. **Node-RED**: import [`raspberry/node-red/holter-flows.json`](raspberry/node-red/holter-flows.json), enter the TTN API key in the broker node, deploy.
6. **Play** a signal and open `http://<pi>:1880/ui` and `http://<pi>:1880/holter/app/`.

The full procedure, with a check after each step, is in [`docs/SETUP.md`](docs/SETUP.md). Offline checks need only Python:

```bash
cd testbench
python make_test_ecg.py --set signals     # synthetic ECG at known rates
python detector_sim.py signals            # detected bpm == file bpm; flat file -> signal_lost
python detector_sim.py signals/mitbih     # alarms expected on the MIT-BIH fragments
python sim_drive.py play signals/ecg_072bpm.csv --port COM4   # play a file on the simulator
```

| Documentation | |
|---|---|
| [`docs/PROTOCOLS.md`](docs/PROTOCOLS.md) | serial lines, MQTT topics, InfluxDB measurements, LoRa payloads |
| [`docs/ALARMS.md`](docs/ALARMS.md) | alarm rules v2 and their evaluation |
| [`docs/REMOTE_UI.md`](docs/REMOTE_UI.md) | physician web app and REST API |

## Repository map

```
firmware/holter/        The Things Uno firmware: sampling ISR, detector, alarm rules, RN2483 driver
raspberry/bridge/       USB serial → InfluxDB + MQTT bridge (systemd service on the Pi)
raspberry/node-red/     flows generated from src/ by build_flows.py, physician app (app/), tests (test/)
ttn/                    TTN payload formatters and application identifiers
testbench/              synthetic ECG generator, bit-exact detector replica, dataset evaluation,
                        simulator driver, ready-to-play signals (signals/, signals/mitbih/)
docs/                   protocols, alarms, remote UI, setup, acceptance, evaluation
```

## Results

### Acceptance on the real chain

Simulator → Uno → Raspberry Pi and TTN; firmware v1 for S1, v2 for S2–S8. Full timelines, exported data and screenshots: [`docs/acceptance/RESULTS.md`](docs/acceptance/RESULTS.md).

| # | Scenario | Observed | Result |
|---|---|---|---|
| S1 | 72 bpm | 72 bpm locally and remotely, 0 samples lost | ✅ pass |
| S2 | 150 bpm | local alarm after 6 s, in the app after ≈25 s, acknowledged | ✅ pass |
| S3 | 42 bpm | low alarm locally after 14 s, remotely after 28 s | ✅ pass |
| S4 | simulator stopped | *signal lost* after 2 s, event uplink after 12 s | ✅ pass |
| S5 | thresholds 60/100 by downlink | confirmed by the device 10 s after sending; 120 bpm then raises "high" | ✅ pass |
| S6 | Pi software stopped | the board keeps sending uplinks to TTN every 60 s | ✅ pass |
| S7 | gateway unreachable | not provoked; an outage observed by chance: 7 uplinks lost at TTN, 183,599 of 183,600 samples recorded locally | ✅ observed |
| S8 | 6 MIT-BIH fragments | 5 of 6 identical to the offline replica; ventricular flutter without the expected *pause* | ✅ pass, 1 deviation |

### Alarm rules on 1,000 labelled MIT-BIH fragments

Each 10 s fragment is played in a loop for 60 s through a bit-exact Python replica of the firmware ([`testbench/dataset_eval.py`](testbench/dataset_eval.py)).

| Rhythm class | Fragments | Irregular-rhythm alarm | Any medical alarm |
|---|---:|---:|---:|
| Normal sinus rhythm | 283 | 4 % | 12 % |
| Atrial fibrillation | 135 | 83 % | 86 % |
| Ventricular bigeminy | 55 | 95 % | 100 % |
| Ventricular tachycardia | 10 | 100 % | 100 % |
| 2nd-degree heart block | 10 | 0 % | 100 % (low rate) |

The irregularity parameters were chosen on this same dataset, so these figures are optimistic. Full table: [`docs/evaluation/alarms_v2_summary.txt`](docs/evaluation/alarms_v2_summary.txt).

### Unit tests

```bash
node raspberry/node-red/test/alarms.test.js    # 10 tests: flag decoding, alarm summary, Node-RED function nodes, TTN formatter
node raspberry/node-red/test/app_api.test.js   # 16 tests: physician app REST API, validation, downlink limit
```

The Node-RED function code runs in a sandbox, exactly as Node-RED runs it, so the tested code is the deployed code.

## LoRa budget

| | Value | Source |
|---|---|---|
| Time on air of one uplink (19-byte PHY payload, SF7/125 kHz, CR 4/5) | ≈ 51.5 ms | Semtech SX1276 datasheet §4.1.1.7 |
| One uplink per minute | ≈ 74 s/day | computed |
| TTN fair use | 30 s uplink airtime and 10 downlinks per day | [TTN duty-cycle page](https://www.thethingsnetwork.org/docs/lorawan/duty-cycle/) |
| Compliant period | ≥ 2.5 min (3 min ≈ 25 s/day) | computed |

The 60 s period is a demonstration setting. The airtime follows the Semtech formula and matches the `consumed_airtime` reported by TTN ([`RESULTS.md`](docs/acceptance/RESULTS.md)).

## Limitations

* Simulated single-lead signal in 10 s loops. The beat detector was not validated against beat annotations.
* No authentication on Node-RED or InfluxDB (lab network only); plain HTTP and MQTT.
* The remote interface is hosted on the Pi carried by the patient.
* A 60 s uplink period exceeds TTN fair use outside short demonstrations.

The report also lists what a real medical device would require (EU MDR, IEC 62304, ISO 14971, IEC 62366-1, IEC 60601-2-47, GDPR).

## Data and credits

* ECG fragments: P. Pławiak, *ECG signals (1000 fragments)*, Mendeley Data v3, [doi:10.17632/7dybx7wyfn.3](https://doi.org/10.17632/7dybx7wyfn.3), licence CC BY 4.0. They are taken from the [MIT-BIH Arrhythmia Database](https://physionet.org/content/mitdb/1.0.0/) (Moody & Mark, PhysioNet, ODC-By 1.0).
* QRS detection after J. Pan and W. J. Tompkins, *IEEE Trans. Biomed. Eng.* 32(3), 1985.
* The PicoECG-Sim simulator is course material and is not redistributed here. Its tools are expected in a local, git-ignored `reference/picoecg-sim/` folder.
