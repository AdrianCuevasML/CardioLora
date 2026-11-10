# Connected Holter ECG — AMS IoT project (M2 SYRIUS, Avignon)

Prototype of a connected Holter: it records an ECG locally and reports heart-rate events over LoRaWAN (The Things Network). The heart is emulated by the **PicoECG-Sim** board.

* Plan and status: [`docs/PLAN.md`](docs/PLAN.md)
* Serial / MQTT / LoRa formats: [`docs/PROTOCOLS.md`](docs/PROTOCOLS.md)

## Repository layout

```
firmware/holter/      The Things Uno firmware (sampling, beat detection, LoRa)
ttn/                  TTN uplink/downlink payload formatters
raspberry/bridge/     USB serial -> InfluxDB + MQTT bridge (runs on the Pi)
testbench/            Test-signal generator, offline detector replica, ready CSVs
docs/                 Plan, protocols, reference Node-RED flow from the TP LoRa
reference/            Professor's PicoECG-Sim repo (no .git) and legacy simulator
```

## Quick checks

Generate test signals and check the detection algorithm offline:

```bash
cd testbench
python make_test_ecg.py --set signals
python detector_sim.py signals
```

Inspect the Raspberry Pi (read-only):

```bash
uname -m; cat /proc/device-tree/model; echo
which influx influxd mosquitto; node-red --version | head -3
ls ~/.node-red/node_modules | grep node-red; ls -l /dev/ttyACM*; groups
```

## Secrets

Copy `firmware/holter/secrets.example.h` to `secrets.h` and fill in the AppEUI / AppKey from the TTN console. `secrets.h` is git-ignored. The TTN API key lives only in the Node-RED credentials.
