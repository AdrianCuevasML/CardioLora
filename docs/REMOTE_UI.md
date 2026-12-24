# Remote interface for the physician

Second version of the remote interface: from a technical dashboard to a tool a physician can use to follow a patient, review what happened and keep key information.

* **v1** (Node-RED dashboard, tab "Holter remote (TTN)", `/ui`): heart rate via TTN, history between two timestamps, LoRa RSSI/SNR, remote thresholds by downlink. Still deployed and unchanged.
* **v2** (web app, **`http://<pi>:1880/holter/app/`**, deployed 2026-12-08): patient records, monitoring sessions, alarm journal with acknowledgement, clinical notes, period review with CSV export, device connectivity, audit trail.

Both use **only data that came through TTN** (plus what the physician types in). Neither reads the local USB data.

> Prototype only: not a certified medical system, and not hosted on certified health-data infrastructure (HDS in France). Section 7 lists the protection measures applied.

## 1. Use cases

| # | The physician wants to… | v2 answer |
|---|---|---|
| U1 | know which patient the holter is on, and why | patient record + active monitoring session, shown in the banner of every screen |
| U2 | see at a glance whether the patient is fine now | alarm banner (worst active alarm, IEC priority marker), heart rate, active alarms |
| U3 | know whether the device is still transmitting | "online / data late / offline" from the age of the last uplink |
| U4 | see every abnormal event and when it happened | alarm journal: type, start, end, duration, bpm at start and end |
| U5 | record that an alarm has been seen and what was done | acknowledgement with initials and a comment |
| U6 | keep clinical information over time | timestamped notes per patient |
| U7 | review a period quickly and keep a copy | period review (summary tiles, charts, episodes) + CSV export |
| U8 | adapt the alarm limits to this patient | thresholds by downlink, with reason, initials and confirmation by the uplink echo |
| U9 | know who did what | audit trail of every action that changes data or the device |

## 2. Technology choice

| Option | Verdict |
|---|---|
| Extend the v1 dashboard (`node-red-dashboard` v1) | rejected: the package is deprecated since June 2024, layouts are rigid (grid of widgets), no tables with actions, no dialogs, no routing |
| Dashboard 2 / uibuilder | rejected for now: new packages to install on the Pi, more moving parts for a prototype |
| **Custom web app served by Node-RED** (`http in` + static HTML/CSS/JS) | **chosen**: nothing to install, full control of accessibility and layout, a small REST API that can be tested |

The front end is plain HTML, CSS and JavaScript (no framework, no build step, no external library or CDN, so it works on a network without Internet). Charts are drawn in SVG by a 130-line module.

## 3. Data model

InfluxDB `holter_remote` for everything time-stamped, one JSON file for the patient records.

| Data | Store | Content |
|---|---|---|
| Patients | `/home/admin/holter-data/patients.json` on the Pi | `patient_id` (pseudonym `P-001`…), year of birth, sex, reason for monitoring, treatment / relevant history, referring physician, created / updated |
| Monitoring sessions | measurement `session`, tag `patient_id` | `event` start / end, `by` |
| Uplinks (v1, extended) | measurement `uplink`, tag `patient_id` | v1 fields + `flags`, `asystole`, `pause`, `irregular` |
| Alarm events | measurement `alarm_event`, tags `patient_id`, `type` | `event` start / end, `prio`, `bpm` |
| Acknowledgements | measurement `ack`, tag `patient_id` | `episode_id`, `by`, `comment` |
| Clinical notes | measurement `note`, tag `patient_id` | `text`, `by` |
| Threshold changes | measurement `threshold_change`, tag `patient_id` | `low`, `high`, `by`, `reason`, `status` sent / confirmed |
| Audit trail | measurement `audit`, tag `action` | `by`, `patient_id`, `detail` |

* **One active session per device.** Starting a session assigns the holter to a patient. Every uplink received during the session is tagged with that `patient_id`, so the patient's history survives later sessions on other patients. Uplinks outside a session are tagged `unassigned`.
* **Alarm episodes** are derived from the flags of successive uplinks (`records.js`): a bit that rises writes a `start` event, a bit that falls writes an `end` event. The API pairs them into episodes (`pairEpisodes` in `lib.js`); the episode identifier is `<type>-<start time>`. Ending or changing a session closes the open episodes. The physician never enters episodes by hand.
* **State across restarts.** The active session and the last flags live in the Node-RED flow context and are restored at start-up from the last `session` and `uplink` points (`boot.js`), so a restart neither loses the session nor creates false episodes.
* **Retention.** `holter_remote` keeps the data of each patient until it is deleted explicitly (no 7-day policy, unlike the raw ECG of `holter`).
* The audit trail stores `patient_id` as a field, not a tag, so deleting a patient's data keeps the record of who deleted it.

## 4. Screens

Five views, with a banner always visible on top: active patient, connectivity chip, alarm banner, number of unacknowledged episodes. Screenshots: [`acceptance/screenshots/app/`](acceptance/screenshots/app/).

| View | Content |
|---|---|
| **Overview** | heart rate (avg, min–max of the last uplink, time received), active alarms with priority markers, thresholds active on the device (+ pending change, downlinks used today), LoRa link (RSSI, SNR, SF, frame counter), chart of the last 6 h (mean line, min–max band, thresholds dashed, alarm episodes shaded, gaps in reception left visible) |
| **Events** | alarm journal (newest first, unacknowledged rows marked, filter "unacknowledged only", acknowledge dialog) and clinical notes of the patient |
| **Review** | patient + period (From / To, presets 6 h / 24 h / 7 days), summary tiles (heart-rate mean / min / max, data coverage = uplinks received / expected, episodes per type with time in alarm), heart-rate chart, episode list, RSSI / SNR chart, **Export CSV** (generated in the browser: one line per uplink, then the episode list) |
| **Patients** | list, create / edit dialog, start / end monitoring, delete (the patient ID must be typed to confirm; refused while the patient is monitored) |
| **Audit** | the last 200 actions: time, action, initials, patient, detail |

Alarm presentation follows IEC 60601-1-8 conventions: high priority (asystole) red with `!!!`, medium (rate, pause) yellow with `!!`, low (irregular rhythm) cyan with `!`, technical (signal lost) separate. The marker and the text are always shown, never the colour alone. An unacknowledged high-priority alarm flashes the banner (about 2 Hz) unless the browser asks for reduced motion.

Connectivity uses the uplink period (60 s): **online** up to 150 s (2.5 periods), **data late** up to 300 s, **offline** beyond. When the data is not fresh the heart-rate value is greyed out, so an old value is never read as the current one.

Each action that changes data asks for the user's initials (remembered in the browser) and is written to the audit trail.

## 5. Implementation

```
raspberry/node-red/
├── app/                     front end, embedded in the flow by build_flows.py
│   ├── index.html           structure, dialogs (native <dialog>), no inline script or style
│   ├── app.css              colour tokens, light / dark, IEC alarm colours, responsive layout
│   ├── charts.js            SVG time charts (lines broken at reception gaps, band, shading)
│   └── app.js               routing (#/overview…), polling every 10 s, rendering, CSV export
├── src/app/
│   ├── lib.js               shared helpers: line protocol, queries, validation, episode pairing, replies
│   ├── records.js           uplink -> patient tag + alarm_event / threshold_change points
│   ├── boot.js, boot_fmt.js restore session and flags at start-up
│   ├── patients_load.js     patients.json -> flow context
│   ├── static.js            serves the app files with security headers
│   └── api/*.js             one handler per endpoint (+ *_fmt.js for the InfluxDB answer)
└── test/app_api.test.js     16 unit tests (helpers and handlers run as Node-RED would)
```

The app lives on the same Node-RED tab as the v1 remote flow, because it shares its flow context (active session, last flags, pending threshold change, downlink counter). Each endpoint is a chain `http in → handler → http request (InfluxDB) → formatter → http response`; handlers have a second output for error replies, so validation errors never reach the database.

| Endpoint | Purpose |
|---|---|
| `GET /holter/api/status` | everything the banner and the overview need, in one InfluxDB request |
| `GET /holter/api/series?patient&start&end` | uplinks of a period (raw up to 6 h, averaged in ≥ 60 s buckets beyond, at most 31 days) |
| `GET /holter/api/episodes?patient` | alarm episodes with their acknowledgements |
| `POST /holter/api/ack` | acknowledge an episode |
| `GET`, `POST /holter/api/notes` | clinical notes |
| `GET`, `POST /holter/api/patients`, `DELETE /holter/api/patients/:id` | patient records (delete also removes every point tagged with the patient) |
| `POST /holter/api/session` | start / end monitoring |
| `POST /holter/api/thresholds` | downlink fPort 2 `[low, high]`, refused beyond 10 per day (TTN fair use) |
| `GET /holter/api/audit` | audit trail |

## 6. Code-design choices

* **Shared logic, one source.** Alarm keys, priorities and labels come from `src/alarms.js`, used by the local tab, the remote tab and the API, so the three never disagree.
* **Pure helpers, tested outside Node-RED.** `build_flows.py` prepends `alarms.js` and `lib.js` to each API function node. The tests run the same code in a sandbox with fake `msg` / `flow` objects (`node raspberry/node-red/test/app_api.test.js`).
* **Validation on the server**, not only in the forms: initials, patient fields, thresholds, periods, identifiers (regular expressions), text lengths, control characters removed. InfluxQL strings and line-protocol values are escaped.
* **Output encoding.** The front end inserts server data with `textContent` only, never as HTML.
* **Generated flow.** The JSON imported into Node-RED is built from the sources (`python build_flows.py`), so the code is reviewed and versioned as normal files.

## 7. Protection of health data

| Measure | How |
|---|---|
| Pseudonymisation | patients are identified by `patient_id`; the record holds no name, address or social-security number (the form says so). The mapping to the real identity stays with the physician, outside the system |
| Minimisation | year of birth instead of date of birth; only the fields of section 3 |
| Cross-site requests | write endpoints accept only `application/json` bodies, which a page from another site cannot send without CORS |
| Browser hardening | Content-Security-Policy (`default-src 'self'`, no inline script), `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `Cache-Control: no-store` on API answers |
| Traceability | audit trail with initials for every change; deletions keep their audit entry |
| Deletion | "delete patient" removes the record and all `holter_remote` points tagged with its `patient_id` (right to erasure) |
| Access control | **to do**: Node-RED `httpNodeAuth` (login for `/ui`, `/holter/app` and `/holter/api`) and `adminAuth` (editor) are still disabled; the initials identify the user but do not authenticate them |
| Transport | lab network only, plain HTTP; TLS for TTN MQTT (port 8883) is available and should replace 1883 |

## 8. Out of scope

* Several holters at once: the screens show one device.
* Raw ECG in the remote interface: the raw ECG never goes over LoRa (fair-use limits); the physician sees the summary and the events. The full ECG stays in the local recording.
* Clinical diagnosis: the system reports events detected by heuristic rules (see [`ALARMS.md`](ALARMS.md)); interpretation remains the physician's.

## 9. Hosting

The remote interface currently runs on the Raspberry Pi worn with the patient (the holter). For a physician-facing system it belongs on a separate machine. Nothing in v2 depends on the Pi: the flow reads TTN over the Internet and has its own database. The same flow can be imported into another Node-RED with an InfluxDB (and the patients file). This is the recommended deployment, and it would keep the remote interface available when the holter is off (acceptance scenario S6).
