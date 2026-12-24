# Node-RED flows (Raspberry Pi)

`holter-flows.json` adds two tabs to the existing Node-RED on the Pi:

| Tab | Data source | Storage | Dashboard |
|---|---|---|---|
| **Holter local** | USB bridge → local Mosquitto `holter/*` | InfluxDB `holter` (written by the bridge) | live ECG, raw value, heart rate, alarms, ECG history, LoRa RSSI/SNR, local thresholds |
| **Holter remote (TTN)** | TTN MQTT uplinks | InfluxDB `holter_remote` (written by the flow) | heart rate via TTN, history between two timestamps, RSSI/SNR, thresholds sent by downlink |

Required palettes (already installed on the Pi): `node-red-dashboard`, `node-red-contrib-influxdb`.
The tracked `holter-flows.json` has no TTN credentials. To deploy with them, put the API key in `secrets.local.json` (`{"ttn_api_key": "..."}`, git-ignored) or in env `TTN_API_KEY` and run `python build_flows.py --with-credentials`, which writes the git-ignored `holter-flows.local.json`. Otherwise enter the key in the TTN broker node after import.

## Import

1. Open `http://<pi>:1880` → menu ☰ → **Import** → select `holter-flows.json` → **Import**.
   If Node-RED says some nodes already exist, choose **Replace** (re-import after a change).
2. **Deploy**.
3. Dashboard: `http://<pi>:1880/ui` (tabs "Holter local" and "Holter remote (TTN)").

The old tab "LoRa - Built-in nodes only" (TP LoRa, old TTN application) can be disabled: double-click the tab → *Disabled*.

## Editing

Do not edit `holter-flows.json` by hand: change `src/*.js` / `src/*.html` or `build_flows.py`, then

```bash
python build_flows.py
```

and re-import, or deploy from a PC with `python deploy.py --url http://<pi>:1880` (keeps the other tabs; needs the admin API without login). Function and template code lives in `src/`, the API of the physician web app in `src/app/`, the web app itself in `app/` (served at `/holter/app/`). Tests: `node test/alarms.test.js`, `node test/app_api.test.js`. Full procedure: [`../../docs/SETUP.md`](../../docs/SETUP.md).
