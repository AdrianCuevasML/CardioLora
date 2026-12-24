// InfluxDB answer -> alarm episodes, newest first
if (!(msg.statusCode >= 200 && msg.statusCode < 300)) return reply(msg, 502, { error: 'database unavailable' });
const [events = [], acks = []] = rowsOf(msg.payload);
return reply(msg, 200, { episodes: pairEpisodes(events, acks) });
