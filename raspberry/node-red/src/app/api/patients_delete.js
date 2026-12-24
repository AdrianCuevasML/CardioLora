// DELETE /holter/api/patients/:id {by, confirm: <id>}
// Removes the record and every InfluxDB point tagged with the patient (right to erasure).
// outputs: 1 InfluxDB DELETE -> write_fmt, 2 error reply, 3 patients.json file write, 4 audit write
if (!requireJson(msg)) return [null, reply(msg, 415, { error: 'JSON body required' }), null, null];
const id = msg.req.params.id;
const b = msg.payload;
const patients = Object.assign({}, flow.get('patients') || {});
if (!PATIENT_ID.test(id || '') || !patients[id]) return [null, reply(msg, 404, { error: 'unknown patient' }), null, null];
if (!validInitials(b.by)) return [null, reply(msg, 400, { error: 'initials (2-4 letters) required' }), null, null];
if (b.confirm !== id) return [null, reply(msg, 400, { error: 'type the patient ID to confirm' }), null, null];
const s = flow.get('session');
if (s && s.patient_id === id) return [null, reply(msg, 409, { error: 'end the monitoring session first' }), null, null];
delete patients[id];
flow.set('patients', patients);
const q = `DELETE FROM /.*/ WHERE "patient_id" = ${qstr(id)}`;
msg.url = `${INFLUX}/query?db=${DB}&q=${encodeURIComponent(q)}`;
msg.method = 'POST';
msg.payload = '';
msg.okBody = { deleted: id };
const by = b.by.trim().toUpperCase();
const audit = writeRequest([auditLine('patient_delete', by, id, 'record and data deleted', Date.now())]);
return [msg, null, { payload: JSON.stringify(patients, null, 2) }, audit];
