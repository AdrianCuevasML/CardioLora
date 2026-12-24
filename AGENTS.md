# AGENTS.md

CardioLora: a connected Holter ECG prototype (M2 SYRIUS, Avignon Université). The Things Uno samples and analyses the ECG, streams every sample to a Raspberry Pi over USB, and sends 6-byte summaries and alarms over LoRaWAN / The Things Network (TTN). A simulator replaces the electrodes. Educational prototype, not a medical device.

## Commands

Run from the repository root. No hardware is needed.

```bash
node raspberry/node-red/test/alarms.test.js        # 10 tests: flags, alarm summary, Node-RED nodes, TTN formatter
node raspberry/node-red/test/app_api.test.js       # 16 tests: REST API of the physician app
python testbench/detector_sim.py testbench/signals # detected bpm == bpm in the file name; flat file -> signal_lost
python raspberry/node-red/build_flows.py           # regenerate holter-flows.json from the sources
arduino-cli compile --fqbn arduino:avr:leonardo firmware/holter   # needs firmware/holter/secrets.h
```

## Before committing

1. Run both Node test suites and `detector_sim.py`.
2. If anything changed in `raspberry/node-red/src/`, `app/` or `build_flows.py`, regenerate `holter-flows.json` and commit it with the sources.
3. Check that no key, password or lab address is in the diff.

## Where things are

| Path | Content |
|---|---|
| `firmware/holter/` | Arduino sketch: sampling, beat detection, alarms, LoRaWAN |
| `raspberry/bridge/` | USB serial → InfluxDB + MQTT (Python, systemd service) |
| `raspberry/node-red/` | flow sources (`src/`), physician web app (`app/`), generator, deployment, tests |
| `ttn/` | payload formatters, application and device identifiers |
| `testbench/` | detector replica, signal generator, dataset evaluation, simulator driver |

Read the document that matches the task:

| Task | Document |
|---|---|
| Change a serial, MQTT, InfluxDB or LoRa format | `docs/PROTOCOLS.md` |
| Change an alarm rule | `docs/ALARMS.md` |
| Change the physician app or its API | `docs/REMOTE_UI.md` |
| Install, flash, deploy, troubleshoot | `docs/SETUP.md` |
| Check what was measured on the hardware | `docs/acceptance/RESULTS.md` |

## Rules

* **Firmware and replica change together.** `testbench/detector_sim.py` is a bit-exact copy of the detector and alarm rules of `holter.ino`. Change both, or the offline evaluation no longer describes the board.
* **Never edit `holter-flows.json` by hand.** It is generated.
* **Never block the main loop of the firmware.** Sampling runs at 360 Hz and the ring buffer holds 64 samples (about 178 ms). The TheThingsNetwork library blocks for 2–3 s per transmission, so the RN2483 is driven by a non-blocking state machine.
* **Integer arithmetic only** in the detector: the ATmega32u4 has 2.5 KB of RAM and no floating-point unit.
* **Respect the LoRa budget:** 30 s of uplink airtime and 10 downlinks per device per day (TTN fair use). The raw ECG never goes over LoRa.
* **A format change** updates the firmware, the bridge, the flows, the TTN formatter and `docs/PROTOCOLS.md` in the same commit.
* **On a shared Node-RED**, keep the tabs that do not belong to this project; `deploy.py` does it by default.

## Secrets

The repository is public. These files are git-ignored and must stay so:

* `firmware/holter/secrets.h`: LoRaWAN AppKey (template: `secrets.example.h`);
* `raspberry/node-red/secrets.local.json`: TTN API key, or environment variable `TTN_API_KEY`;
* `*.local.md`, `*.local.json`: local notes and flow files with credentials.

## Conventions

* Code, comments and documentation in English.
* Commit messages: imperative, one topic per commit; the body explains why when it is not obvious.
* No new dependency without a reason: the bridge uses the Python standard library, `pyserial` and `paho-mqtt`; the tests use plain Node.js.
* Results come from measurements. Mark anything not measured or not verified as such.
