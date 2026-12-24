// GET /holter/api/status -> one InfluxDB query with four statements (status_fmt.js formats it)
// outputs: 1 InfluxDB query, 2 error reply
const s = flow.get('session') || null;
const pid = s ? s.patient_id : 'unassigned';
const q = [
    'SELECT * FROM "uplink" ORDER BY time DESC LIMIT 1',
    `SELECT * FROM "alarm_event" WHERE "patient_id" = ${qstr(pid)} AND time > now() - 30d`,
    `SELECT * FROM "ack" WHERE "patient_id" = ${qstr(pid)} AND time > now() - 30d`,
    'SELECT * FROM "threshold_change" ORDER BY time DESC LIMIT 1',
].join('; ');
Object.assign(msg, queryRequest(q));
return [msg, null];
