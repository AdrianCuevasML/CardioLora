// POST /holter/api/ack {episode_id, patient_id, by, comment}
// outputs: 1 InfluxDB write -> write_fmt, 2 error reply
if (!requireJson(msg)) return [null, reply(msg, 415, { error: 'JSON body required' })];
const b = msg.payload;
if (!validInitials(b.by)) return [null, reply(msg, 400, { error: 'initials (2-4 letters) required' })];
if (!/^[a-z_]+-\d+$/.test(b.episode_id || '')) return [null, reply(msg, 400, { error: 'invalid episode' })];
const pid = b.patient_id === 'unassigned' || PATIENT_ID.test(b.patient_id || '') ? b.patient_id : null;
if (!pid) return [null, reply(msg, 400, { error: 'invalid patient' })];
const now = Date.now();
const by = b.by.trim().toUpperCase();
const comment = cleanText(b.comment, 300);
Object.assign(msg, writeRequest([
    line('ack', { patient_id: pid }, { episode_id: b.episode_id, by, comment }, now),
    auditLine('alarm_ack', by, pid, `${b.episode_id}${comment ? ': ' + comment : ''}`, now),
]));
msg.okBody = { ack: { episode_id: b.episode_id, by, comment, time: now } };
return [msg, null];
