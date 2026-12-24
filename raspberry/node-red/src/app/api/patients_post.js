// POST /holter/api/patients {patient_id?, birth_year, sex, reason, treatment, physician, by}
// Creates a record when patient_id is absent, updates it otherwise.
// outputs: 1 audit write -> write_fmt, 2 error reply, 3 patients.json file write
if (!requireJson(msg)) return [null, reply(msg, 415, { error: 'JSON body required' }), null];
const b = msg.payload;
if (!validInitials(b.by)) return [null, reply(msg, 400, { error: 'initials (2-4 letters) required' }), null];
const errors = validPatient(b);
if (errors.length) return [null, reply(msg, 400, { error: 'invalid fields', fields: errors }), null];
const patients = Object.assign({}, flow.get('patients') || {});
let id = b.patient_id;
const creating = !id;
if (creating) id = nextPatientId(patients);
else if (!PATIENT_ID.test(id) || !patients[id]) return [null, reply(msg, 404, { error: 'unknown patient' }), null];
const now = Date.now();
patients[id] = {
    patient_id: id,
    birth_year: Number(b.birth_year),
    sex: b.sex,
    reason: cleanText(b.reason, 200),
    treatment: cleanText(b.treatment, 300),
    physician: cleanText(b.physician, 80),
    created: creating ? now : patients[id].created,
    updated: now,
};
flow.set('patients', patients);
const by = b.by.trim().toUpperCase();
Object.assign(msg, writeRequest([auditLine(creating ? 'patient_create' : 'patient_update', by, id, '', now)]));
msg.okBody = { patient: patients[id] };
return [msg, null, { payload: JSON.stringify(patients, null, 2) }];
