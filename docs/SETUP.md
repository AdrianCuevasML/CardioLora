# Setup: from the bare components to a working system

Step-by-step procedure to bring the connected Holter to a working state, starting from the hardware connections. Each step ends with a check; do not go to the next step before the check passes.

Values used below: `<pi>` is the address of the Raspberry Pi and `admin` its user, TTN application `adrian-aymen-ceri-holter-ecg`, device `adrian-aymen-holter-uno` (all identifiers: [`../ttn/TTN_APP.md`](../ttn/TTN_APP.md)).

## 0. Where to see what

| What | Where |
|---|---|
| Physician web app (remote interface v2: patients, alarms, notes, review, audit) | `http://<pi>:1880/holter/app/` |
| Local dashboard: live ECG, raw values, heart rate, alarms, ECG history, LoRa RSSI/SNR, local thresholds | `http://<pi>:1880/ui` → tab **Holter local** |
| Remote dashboard v1: heart rate via TTN, history, RSSI/SNR, downlink thresholds | `http://<pi>:1880/ui` → tab **Holter remote (TTN)** |
| Node-RED editor (flows, debug sidebar, node status) | `http://<pi>:1880` |
| TTN: device status, raw uplinks and downlinks (*Live data*) | <https://eu1.cloud.thethings.network/console> → Applications → `adrian-aymen-ceri-holter-ecg` → End devices → `adrian-aymen-holter-uno` → **Live data** |
| Bridge log (serial port, InfluxDB, MQTT) | on the Pi: `journalctl -u holter-bridge -f` |
| Raw serial lines from the board | on the Pi: `mosquitto_sub -t 'holter/#' -v` (bridge running) |
| Stored data | on the Pi: `influx -database holter` (local) and `influx -database holter_remote` (via TTN) |
| Simulator | course GUI on the PC, or `testbench/sim_drive.py` |

Open the pages from a PC on the lab network, not from the Pi desktop (Chromium uses most of the Pi's RAM).

## 1. Hardware connections

```
PC ──USB── PicoECG-Sim ──3.5 mm jack── The Things Uno ──USB── Raspberry Pi 2 ──Ethernet── lab network
                         tip → A0                     LoRa EU868 ))) TTN gateway
                         sleeve → GND
```

1. **Simulator → PC.** Plug the PicoECG-Sim (Raspberry Pi Pico + DAC) into the PC by USB. It appears as a serial port (`COMx` on Windows, `/dev/ttyACMx` on Linux).
2. **Simulator → Uno.** Connect the jack output of the simulator: **tip to A0**, **sleeve to GND** of The Things Uno. The output spans 0–3.0 V, inside the 0–5 V range of the ADC.
3. **Uno → Pi.** Plug The Things Uno into a USB port of the Raspberry Pi. It powers the board and carries the serial link (`/dev/ttyACM0`).
4. **LoRa antenna.** Check that the antenna is screwed on the RN2483 connector before powering the board. A TTN gateway must be in range.
5. **Pi → network.** Ethernet cable to the lab network, then power the Pi. The services start by themselves at boot (step 3).

Check: on the Pi, `ls /dev/ttyACM*` shows `/dev/ttyACM0`.

## 2. Access to the Raspberry Pi

From the PC (PowerShell or a terminal):

```bash
ssh admin@<pi>
```

The password is not stored in the repository. Commands with `sudo` ask for it.

## 3. Services on the Pi

All server software runs on the Pi and is enabled at boot:

| Service | Role | Check |
|---|---|---|
| `influxdb` | InfluxDB 1.8, databases `holter` and `holter_remote` | `systemctl is-active influxdb` |
| `mosquitto` | local MQTT broker (localhost only), topics `holter/*` | `systemctl is-active mosquitto` |
| `nodered` | Node-RED 5 with `node-red-dashboard`, `node-red-contrib-influxdb` | `systemctl is-active nodered` |
| `holter-bridge` | USB serial → InfluxDB + MQTT | `systemctl is-active holter-bridge` |

```bash
systemctl is-active influxdb mosquitto nodered holter-bridge   # expected: active x4
```

If one is not active: `sudo systemctl restart <service>` and read its log with `journalctl -u <service> -n 50`.

### First installation only

Skip this section on the existing Pi. On a new Pi, InfluxDB 1.8, Mosquitto and Node-RED must be installed first (versions in section 11), then:

```bash
sudo apt install python3-serial python3-paho-mqtt                # bridge dependencies
# copy the repository to ~/holter (scp or git clone), then:
sudo cp ~/holter/raspberry/bridge/holter-bridge.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now holter-bridge
cd ~/.node-red && npm install node-red-dashboard node-red-contrib-influxdb && sudo systemctl restart nodered
sudo timedatectl set-ntp true                                    # a wrong clock breaks HTTPS and TTN timestamps
```

## 4. Firmware of The Things Uno

The board keeps its firmware; this step is needed only for a new board or a firmware change. Flashing is done on the Pi with `arduino-cli` (`~/.local/bin/arduino-cli`, core `arduino:avr`).

1. Copy the sketch to the Pi (from the PC, in the repository folder):
   ```bash
   scp -r firmware/holter admin@<pi>:~/holter-fw/vX/
   ```
2. On the Pi, compile:
   ```bash
   ~/.local/bin/arduino-cli compile --fqbn arduino:avr:leonardo --output-dir ~/holter-fw/vX/build ~/holter-fw/vX/holter
   ```
3. Free the serial port (the bridge holds it), flash, restart the bridge:
   ```bash
   sudo systemctl stop holter-bridge
   ~/.local/bin/arduino-cli upload -v --fqbn arduino:avr:leonardo -p /dev/ttyACM0 --input-dir ~/holter-fw/vX/build
   sudo systemctl start holter-bridge
   ```

Check: `avrdude` prints `NNNNN bytes of flash written` with the size given by the compiler, and the bridge log shows `board: hweui=...,deveui=70B3D57ED0079E65,fs=360,period_s=60`.

Builds kept on the Pi: `~/holter-fw/v1/build` (rate alarms only) and `~/holter-fw/v2/build` (rhythm alarms v2, current). Rolling back = step 3 with the v1 folder.

## 5. TTN

The application and the device already exist (identifiers: [`../ttn/TTN_APP.md`](../ttn/TTN_APP.md)). Before compiling, copy `firmware/holter/secrets.example.h` to `secrets.h` (git-ignored) and put the AppKey from the TTN console in it. The keys are then in the firmware, so the board joins by itself (OTAA) about 10–60 s after a reset.

* Optional: paste [`../ttn/uplink_formatter.js`](../ttn/uplink_formatter.js) in the console (application → *Payload formatters* → *Uplink* → *Custom Javascript formatter*). The Node-RED flow decodes the raw bytes itself, so the system works without it; the formatter only makes the *Live data* page readable.

Check: TTN console → device → **Live data** shows a join, then one uplink per minute on fPort 1 (6 bytes, e.g. `48 48 48 00 32 78` = 72/72/72 bpm, no flag, thresholds 50/120).

## 6. Node-RED flows and web app

The flows are generated from the sources and deployed from a PC with the repository:

```bash
cd raspberry/node-red
node test/alarms.test.js && node test/app_api.test.js   # unit tests
python build_flows.py                                   # -> holter-flows.json
python deploy.py --url http://<pi>:1880 --dry           # what will change
python deploy.py --url http://<pi>:1880                 # deploy (keeps the other tabs)
```

`deploy.py` uses the Node-RED admin API, which works only while the editor has no login. Once `adminAuth` is enabled, import `holter-flows.json` from the editor instead: menu ☰ → *Import* → select the file → *Replace* → *Deploy*.

Patient records are kept in `/home/admin/holter-data/patients.json` (created by the web app).

Check:
* `http://<pi>:1880/holter/app/` opens; the banner chip says **Online** within one minute.
* In the editor, the node "restore state" of the tab *Holter remote (TTN)* shows a green status (`session …, flags …`).

## 7. Simulator (PC)

The PC only drives the simulator. The PicoECG-Sim tools are course material and are not part of this repository: place a copy in `reference/picoecg-sim/` (git-ignored). Without them, `testbench/sim_drive.py` plays the same CSV files from the command line.

Once, in the repository folder:

```bash
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r reference\picoecg-sim\tools\requirements-gui.txt
```

(on Windows with Smart App Control, call `python -m pip` as above, never `pip.exe`).

Each time:

```bash
.venv\Scripts\python.exe reference\picoecg-sim\tools\app-gui-simulateur.py
```

1. **Port**: choose the Pico's port (↺ to refresh), then **⚡ Connecter**.
2. **📂 Ouvrir CSV**: pick a signal from `testbench/signals/` (e.g. `ecg_072bpm.csv`).
3. **Envoyer données**, then **Lancer simulation**. **Suspendre simulation** stops the output (flat line).

## 8. End-to-end check

With `ecg_072bpm.csv` playing:

| Where | Expected |
|---|---|
| Local dashboard (`/ui`, Holter local) | live ECG trace, heart rate 72 bpm, alarm "Normal", "Data quality" without lost samples |
| TTN *Live data* | one uplink per minute, `48 48 48 …` |
| Remote dashboard (`/ui`, Holter remote) | 72 bpm, RSSI / SNR of the last uplink |
| Web app (`/holter/app/`) | 72 bpm, "No active alarm", chip **Online · last uplink … s ago** |

The system is then in its working state. Acceptance scenarios: [`acceptance/RESULTS.md`](acceptance/RESULTS.md).

## 9. Troubleshooting

| Symptom | Likely cause | Action |
|---|---|---|
| No `/dev/ttyACM0` | USB cable or board | replug the Uno; `dmesg | tail` |
| `arduino-cli upload`: port busy | bridge still running | `sudo systemctl stop holter-bridge` |
| Heart rate 0 and "SIGNAL LOST" | simulator stopped or jack unplugged | check the jack (tip A0, sleeve GND) and that the simulation is running |
| No uplink in TTN | not joined, gateway out of range, antenna | modem events: `mosquitto_sub -t holter/lora -v` on the Pi (join, TX_OK / errors); move closer to the gateway |
| Web app chip "Data late" / "Offline" | no uplink for > 150 s / > 300 s | check TTN *Live data* first, then the TTN MQTT node status in the editor |
| InfluxDB writes rejected (HTTP 400) after boot | Pi clock wrong | `timedatectl`; wait for NTP sync |
| `certificate is not yet valid` | Pi clock wrong | same as above |
| Dashboards slow | Chromium open on the Pi | close it, use a PC |

## 10. Backups and restore

| What | Where | Restore |
|---|---|---|
| Deployed flows | `~/.node-red/flows.json` (+ `flows_cred.json`); snapshots in `~/backups/` on the Pi | copy back to `~/.node-red/`, `sudo systemctl restart nodered` |
| Patient records | `/home/admin/holter-data/patients.json` | copy back, restart Node-RED |
| InfluxDB | `influxd backup -portable ~/backups/influx-<date>` | `influxd restore -portable <dir>` |
| Firmware builds | `~/holter-fw/v1`, `~/holter-fw/v2` | step 4 |

Snapshot before any change on the Pi:

```bash
TS=$(date +%F-%H%M)
cp ~/.node-red/flows.json ~/backups/flows-$TS.json
tar czf ~/backups/holter-data-$TS.tgz -C ~ holter-data
```

## 11. Raspberry Pi notes

* Tested versions: Raspbian 13 (armv7l) on a Raspberry Pi 2, InfluxDB 1.8.10, Mosquitto 2.0.21, Node-RED 5.0.7, paho-mqtt 2.1.
* InfluxDB settings that reduce SD-card wear: `tsi1` index, HTTP and query logs off, `_internal` monitor store off.
* Mosquitto listens on localhost only. Node-RED and InfluxDB have no authentication by default: keep the Pi on a trusted network, or enable `adminAuth` / `httpNodeAuth` and bind InfluxDB to `127.0.0.1`.
* The remote tab decodes the raw `frm_payload` itself, so it does not depend on the formatter set in the TTN console.
* Chromium on the Pi desktop uses about 650 MB of the 920 MB of RAM: open the dashboards from another computer.
