// TTN uplink (fPort 1) -> remote dashboard + InfluxDB
// outputs: 1 uplink point for src/app/records.js (patient tag, alarm episodes), 2 gauge, 3 BPM chart, 4 alarm text, 5 device thresholds text, 6 last uplink text
// The 6 raw bytes (docs/PROTOCOLS.md) are decoded here, so the dashboard does not depend on the
// formatter configured in the TTN console. decodeFlags / alarmSummary come from src/alarms.js.
const up = msg.payload && msg.payload.uplink_message;
if (!up || up.f_port !== 1) return null;
const b = Buffer.from(up.frm_payload || '', 'base64');
if (b.length !== 6) { node.warn(`Unexpected uplink of ${b.length} bytes`); return null; }
const d = { bpm_avg: b[0], bpm_min: b[1], bpm_max: b[2], ...decodeFlags(b[3]), th_low: b[4], th_high: b[5] };
const meta = up.rx_metadata || [];
const best = meta.reduce((b, m) => (!b || (m.rssi ?? -999) > (b.rssi ?? -999) ? m : b), null) || {};
const lora = (up.settings && up.settings.data_rate && up.settings.data_rate.lora) || {};
const t = new Date(msg.payload.received_at || Date.now());

const point = {
    bpm_avg: d.bpm_avg, bpm_min: d.bpm_min, bpm_max: d.bpm_max,
    alarm_high: d.alarm_high ? 1 : 0, alarm_low: d.alarm_low ? 1 : 0,
    signal_lost: d.signal_lost ? 1 : 0, event: d.event ? 1 : 0,
    asystole: d.asystole ? 1 : 0, pause: d.pause ? 1 : 0, irregular: d.irregular ? 1 : 0, flags: b[3],
    th_low: d.th_low, th_high: d.th_high,
    rssi: best.rssi ?? best.channel_rssi, snr: best.snr,
    sf: lora.spreading_factor, f_cnt: up.f_cnt ?? 0,
    time: t,
};
for (const k of Object.keys(point)) if (point[k] === undefined || point[k] === null) delete point[k];

const alarm = alarmSummary(d, d.th_low, d.th_high);

// remote threshold change: confirmed when the uplink echoes the requested values
let th = `${d.th_low} – ${d.th_high} bpm`;
let thConfirmed = null;
const pending = flow.get('pendingTh');
if (pending) {
    if (pending.lo === d.th_low && pending.hi === d.th_high) {
        th += ' (change confirmed)';
        thConfirmed = pending;
        flow.set('pendingTh', null);
    }
    else th += ` (requested ${pending.lo} – ${pending.hi}, pending)`;
}
node.status({ fill: alarm.level === 'normal' ? 'green' : 'red', shape: 'dot', text: `${d.bpm_avg} bpm ${alarm.text}` });
return [
    { payload: point, flags: b[3], thConfirmed },
    { payload: d.bpm_avg },
    [{ topic: 'avg', payload: d.bpm_avg }, { topic: 'min', payload: d.bpm_min }, { topic: 'max', payload: d.bpm_max }],
    { payload: alarm.text + (d.event ? ' (event uplink)' : '') },
    { payload: th },
    { payload: `${t.toLocaleString()} (fcnt ${up.f_cnt ?? 0})` },
];
