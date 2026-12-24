// Restore flow state from InfluxDB (see boot.js)
if (!(msg.statusCode >= 200 && msg.statusCode < 300)) {
    node.status({ fill: 'red', shape: 'ring', text: `InfluxDB ${msg.statusCode}` });
    return null;
}
const [up = [], ses = []] = rowsOf(msg.payload);
const u = up[0];
const flags = !u ? 0 : typeof u.flags === 'number' ? u.flags
    : (u.alarm_high ? 1 : 0) | (u.alarm_low ? 2 : 0) | (u.signal_lost ? 4 : 0);
flow.set('lastFlags', flags);
const e = ses[0];
const session = e && e.event === 'start' ? { patient_id: e.patient_id, start: e.time, by: e.by } : null;
flow.set('session', session);
node.status({ fill: 'green', shape: 'dot', text: `session ${session ? session.patient_id : 'none'}, flags ${flags}` });
return null;
