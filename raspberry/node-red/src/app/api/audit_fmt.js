// InfluxDB answer -> audit trail, newest first
if (!(msg.statusCode >= 200 && msg.statusCode < 300)) return reply(msg, 502, { error: 'database unavailable' });
const [rows = []] = rowsOf(msg.payload);
return reply(msg, 200, {
    audit: rows.map(r => ({ time: r.time, action: r.action, by: r.by, patient_id: r.patient_id, detail: r.detail })),
});
