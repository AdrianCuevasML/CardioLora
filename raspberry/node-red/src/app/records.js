// Uplink point (from remote_uplink.js output 1) -> patient-tagged InfluxDB point + alarm episodes.
// msg.payload: uplink fields, msg.flags: flags byte, msg.thConfirmed: {lo, hi, by} when the
// uplink echoed a requested threshold change.
// outputs: 1 InfluxDB out (fields + tags), 2 InfluxDB write of alarm_event / threshold_change lines
const s = flow.get('session');
const pid = s ? s.patient_id : 'unassigned';
const t = new Date(msg.payload.time).getTime();
const prev = flow.get('lastFlags') || 0;
const lines = episodeEvents(prev, msg.flags, t, pid, msg.payload.bpm_avg);
if (msg.thConfirmed) {
    const c = msg.thConfirmed;
    lines.push(line('threshold_change', { patient_id: pid },
        { low: c.lo, high: c.hi, by: c.by || '', reason: '', status: 'confirmed' }, t, ['low', 'high']));
}
flow.set('lastFlags', msg.flags);
const point = { payload: [msg.payload, { patient_id: pid }] };
return [point, lines.length ? writeRequest(lines) : null];
