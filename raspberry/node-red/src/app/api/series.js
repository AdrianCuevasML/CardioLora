// GET /holter/api/series?patient=P-001&start=ISO&end=ISO -> uplinks of the period (downsampled beyond 6 h)
// outputs: 1 InfluxDB query, 2 error reply
const pid = msg.req.query.patient;
if (pid && !PATIENT_ID.test(pid)) return [null, reply(msg, 400, { error: 'invalid patient' })];
const p = parsePeriod(msg.req.query);
if (p.error) return [null, reply(msg, 400, { error: p.error })];
let where = `time >= ${p.start}ms AND time <= ${p.end}ms`;
if (pid) where += ` AND "patient_id" = ${qstr(pid)}`;
const span = p.end - p.start;
let q;
if (span <= 6 * 3600e3) {
    q = 'SELECT "bpm_avg", "bpm_min", "bpm_max", "rssi", "snr", "flags", "alarm_high", "alarm_low", "signal_lost" ' +
        `FROM "uplink" WHERE ${where}`;
} else {
    const bucket = Math.max(60, Math.ceil(span / 1000 / 400));
    q = 'SELECT mean("bpm_avg") AS bpm_avg, min("bpm_min") AS bpm_min, max("bpm_max") AS bpm_max, ' +
        `mean("rssi") AS rssi, mean("snr") AS snr, count("bpm_avg") AS n FROM "uplink" WHERE ${where} ` +
        `GROUP BY time(${bucket}s) fill(none)`;
}
Object.assign(msg, queryRequest(q));
msg.period = p;
return [msg, null];
