// At start-up: query the last uplink and the last session event, so a Node-RED
// restart keeps the active session and the alarm-episode state (boot_fmt.js).
Object.assign(msg, queryRequest([
    'SELECT * FROM "uplink" ORDER BY time DESC LIMIT 1',
    'SELECT * FROM "session" ORDER BY time DESC LIMIT 1',
].join('; ')));
return msg;
