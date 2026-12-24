// GET /holter/api/audit -> last 200 actions
// outputs: 1 InfluxDB query, 2 error reply (unused)
Object.assign(msg, queryRequest('SELECT * FROM "audit" ORDER BY time DESC LIMIT 200'));
return [msg, null];
