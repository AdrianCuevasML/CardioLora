// InfluxDB answer -> clinical notes, newest first
if (!(msg.statusCode >= 200 && msg.statusCode < 300)) return reply(msg, 502, { error: 'database unavailable' });
const [notes = []] = rowsOf(msg.payload);
return reply(msg, 200, { notes: notes.map(n => ({ time: n.time, by: n.by, text: n.text })) });
