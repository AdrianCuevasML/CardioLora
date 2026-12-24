# Protocols

## 1. Analog link: PicoECG-Sim → The Things Uno

| Simulator jack | The Things Uno |
|---|---|
| Tip (`Vout_Sim`, 0–3.0 V) | A0 |
| Sleeve (GND) | GND |

Sampling: 360 Hz (Timer1), 10-bit ADC, 5 V reference → the signal spans ADC 0–614.
`mV = adc * 5000 / 1023`.

## 2. USB serial: The Things Uno ↔ Raspberry Pi

`/dev/ttyACM0`, text lines terminated by `\n` (the baud rate is ignored by USB CDC; the bridge opens it at 115200).

### Board → Pi

| Line | Rate | Meaning |
|---|---|---|
| `E,<seq>,<v1>,…,<v9>` | 40/s | 9 consecutive ADC samples (25 ms). `seq` counts batches 0–255; a gap means lost samples. |
| `B,<bpm>,<rr_ms>` | each beat | Heart rate (mean of the last 8 RR intervals) and last RR interval |
| `S,<bpm>,<flags>,<th_low>,<th_high>,<joined>,<overflow>` | 1/s | Status. `bpm` = 0 when the signal is lost. `overflow` = samples dropped in the board buffer. |
| `C,<th_low>,<th_high>,<LOCAL\|LORA>` | on change | New thresholds applied and saved in EEPROM |
| `L,<event>[,<info>]` | on event | LoRa modem: `JOINING`, `JOINED`, `JOIN_FAIL`, `TX,<hex>`, `TX_OK`, `TX_FAIL,<reason>`, `RX,<port> <hex>`, `REJOIN`, `ERR,<step>:<reason>` |
| `I,<text>` | on request | Info, e.g. `I,deveui=0004A30B001E7D95` |

`flags`: bit0 high alarm, bit1 low alarm, bit2 signal lost (v1: flat line or no beat for 3 s; v2: flat line only), bit4 irregular rhythm, bit5 pause, bit6 asystole (bits 4–6 from firmware v2, see `ALARMS.md`).

### Pi → Board

| Line | Effect |
|---|---|
| `T,<low>,<high>` | Set thresholds (20 ≤ low < high ≤ 250), answered by `C,...` |
| `U` | Send a LoRa uplink as soon as the minimum gap allows |
| `?` | Print `I,deveui=…,fs=360,period_s=60` |

## 3. Local MQTT (Mosquitto on the Pi)

Published by `holter_bridge.py`, consumed by the local Node-RED flow.

| Topic | Payload (JSON) | Retained |
|---|---|---|
| `holter/ecg` | `{"t": <ms of first sample>, "fs": 360, "v": [adc, …]}` every 100 ms | no |
| `holter/beat` | `{"t", "bpm", "rr_ms"}` | no |
| `holter/status` | `{"t", "bpm", "flags", "alarm_high", "alarm_low", "signal_lost", "irregular", "pause", "asystole", "th_low", "th_high", "joined", "overflow", "lost_batches"}` | yes |
| `holter/config` | `{"t", "th_low", "th_high", "source"}` | yes |
| `holter/lora` | `{"t", "event", "info"}` | yes |
| `holter/info` | `{"t", "text"}` | yes |
| `holter/cmd` (→ bridge) | `{"cmd":"thresholds","low":60,"high":100}`, `{"cmd":"uplink"}`, `{"cmd":"info"}` | no |

## 4. InfluxDB (Pi, database `holter`, 7-day retention)

| Measurement | Fields |
|---|---|
| `ecg` | `adc` (int), one point per sample (timestamp = sample clock) |
| `beat` | `bpm`, `rr_ms` |
| `status` | `bpm`, `flags`, `th_low`, `th_high`, `joined`, `overflow` |
| `config` | `th_low`, `th_high`, `source` |
| `lora` | `event`, `info` |

## 5. LoRaWAN (TTN)

* Application `adrian-aymen-ceri-holter-ecg`, device `adrian-aymen-holter-uno`, OTAA, EU868, class A, ADR on, starts at DR5 (SF7). Keys: [`../ttn/TTN_APP.md`](../ttn/TTN_APP.md).
* Periodic uplink every 60 s, plus an event uplink (min 15 s gap) when the flags or thresholds change.

### Uplink — fPort 1, 6 bytes

| Byte | Field |
|---|---|
| 0 | `bpm_avg` over the period |
| 1 | `bpm_min` |
| 2 | `bpm_max` |
| 3 | flags: bit0 `alarm_high`, bit1 `alarm_low`, bit2 `signal_lost`, bit3 `event` (sent because of a change), bit4 `irregular`, bit5 `pause` (latched until reported), bit6 `asystole`, bit7 reserved |
| 4 | `th_low` currently active |
| 5 | `th_high` currently active |

Decoded by `ttn/uplink_formatter.js` and, independently of the TTN console, by the remote Node-RED tab (`raspberry/node-red/src/remote_uplink.js`). Alarm rules: [`ALARMS.md`](ALARMS.md).

### Downlink — fPort 2, 2 bytes

`[th_low, th_high]`, applied after the next uplink (class A) and echoed in bytes 4–5 of the following uplink.

MQTT publish to `v3/adrian-aymen-ceri-holter-ecg@ttn/devices/adrian-aymen-holter-uno/down/push`:
```json
{"downlinks":[{"f_port":2,"frm_payload":"PGQ=","priority":"NORMAL"}]}
```
(`PGQ=` = base64 of `[60, 100]`.)
