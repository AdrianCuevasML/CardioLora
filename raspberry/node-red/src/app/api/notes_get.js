// GET /holter/api/notes?patient=P-001
// outputs: 1 InfluxDB query, 2 error reply
const pid = msg.req.query.patient;
if (!PATIENT_ID.test(pid || '')) return [null, reply(msg, 400, { error: 'invalid patient' })];
Object.assign(msg, queryRequest(`SELECT * FROM "note" WHERE "patient_id" = ${qstr(pid)} ORDER BY time DESC LIMIT 200`));
return [msg, null];
