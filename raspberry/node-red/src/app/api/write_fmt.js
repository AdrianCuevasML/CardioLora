// Generic reply after an InfluxDB write or DELETE: 2xx -> 200 with msg.okBody
if (msg.statusCode >= 200 && msg.statusCode < 300) return reply(msg, 200, msg.okBody || { ok: true });
node.warn(`InfluxDB write failed: ${msg.statusCode} ${String(msg.payload).slice(0, 200)}`);
return reply(msg, 502, { error: 'database write failed' });
