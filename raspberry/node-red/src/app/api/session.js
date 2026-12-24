// POST /holter/api/session {action: "start"|"end", patient_id, by}
// Ending a session (or replacing it) closes the alarm episodes still open for that
// patient; alarms that are still active start new episodes at the next uplink.
// outputs: 1 InfluxDB write -> write_fmt, 2 error reply
if (!requireJson(msg)) return [null, reply(msg, 415, { error: 'JSON body required' })];
const b = msg.payload;
if (!validInitials(b.by)) return [null, reply(msg, 400, { error: 'initials (2-4 letters) required' })];
const by = b.by.trim().toUpperCase();
const patients = flow.get('patients') || {};
const current = flow.get('session') || null;
const now = Date.now();
const lines = [];

function closeCurrent() {
    const pid = current ? current.patient_id : 'unassigned';
    lines.push(...episodeEvents(flow.get('lastFlags') || 0, 0, now, pid, 0));
    if (current) {
        lines.push(line('session', { patient_id: pid }, { event: 'end', by }, now));
        lines.push(auditLine('session_end', by, pid, '', now));
    }
}

if (b.action === 'start') {
    if (!patients[b.patient_id]) return [null, reply(msg, 404, { error: 'unknown patient' })];
    if (current && current.patient_id === b.patient_id) return [null, reply(msg, 409, { error: 'session already active' })];
    closeCurrent();
    const t = now + 1;  // keeps start after the previous end
    lines.push(line('session', { patient_id: b.patient_id }, { event: 'start', by }, t));
    lines.push(auditLine('session_start', by, b.patient_id, current ? `replaces ${current.patient_id}` : '', t));
    flow.set('session', { patient_id: b.patient_id, start: t, by });
} else if (b.action === 'end') {
    if (!current) return [null, reply(msg, 409, { error: 'no active session' })];
    closeCurrent();
    flow.set('session', null);
} else {
    return [null, reply(msg, 400, { error: 'action must be start or end' })];
}
flow.set('lastFlags', 0);
Object.assign(msg, writeRequest(lines));
msg.okBody = { session: flow.get('session') || null };
return [msg, null];
