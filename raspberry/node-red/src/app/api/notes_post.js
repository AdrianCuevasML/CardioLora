// POST /holter/api/notes {patient_id, by, text}
// outputs: 1 InfluxDB write -> write_fmt, 2 error reply
if (!requireJson(msg)) return [null, reply(msg, 415, { error: 'JSON body required' })];
const b = msg.payload;
if (!validInitials(b.by)) return [null, reply(msg, 400, { error: 'initials (2-4 letters) required' })];
if (!(flow.get('patients') || {})[b.patient_id]) return [null, reply(msg, 404, { error: 'unknown patient' })];
const text = cleanText(b.text, 1000);
if (!text) return [null, reply(msg, 400, { error: 'empty note' })];
const now = Date.now();
const by = b.by.trim().toUpperCase();
Object.assign(msg, writeRequest([
    line('note', { patient_id: b.patient_id }, { by, text }, now),
    auditLine('note_add', by, b.patient_id, '', now),
]));
msg.okBody = { note: { time: now, by, text } };
return [msg, null];
