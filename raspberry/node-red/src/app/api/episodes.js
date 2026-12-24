// GET /holter/api/episodes?patient=P-001 -> alarm events + acknowledgements (episodes_fmt.js pairs them)
// outputs: 1 InfluxDB query, 2 error reply
const pid = msg.req.query.patient || 'unassigned';
if (pid !== 'unassigned' && !PATIENT_ID.test(pid)) return [null, reply(msg, 400, { error: 'invalid patient' })];
const q = [
    `SELECT * FROM "alarm_event" WHERE "patient_id" = ${qstr(pid)}`,
    `SELECT * FROM "ack" WHERE "patient_id" = ${qstr(pid)}`,
].join('; ');
Object.assign(msg, queryRequest(q));
return [msg, null];
