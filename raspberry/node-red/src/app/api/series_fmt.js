// InfluxDB answer -> uplink points of the period
if (!(msg.statusCode >= 200 && msg.statusCode < 300)) return reply(msg, 502, { error: 'database unavailable' });
const [rows = []] = rowsOf(msg.payload);
return reply(msg, 200, { start: msg.period.start, end: msg.period.end, uplink_period_s: UPLINK_PERIOD_S, points: rows });
