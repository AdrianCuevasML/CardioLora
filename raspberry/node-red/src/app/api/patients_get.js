// GET /holter/api/patients
const patients = flow.get('patients') || {};
const list = Object.values(patients).sort((a, b) => a.patient_id.localeCompare(b.patient_id));
return reply(msg, 200, { patients: list, session: flow.get('session') || null });
