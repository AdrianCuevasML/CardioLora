// {start, end} -> InfluxQL on database "holter_remote" (max 31 days)
const s = new Date(msg.payload.start).getTime();
const e = new Date(msg.payload.end).getTime();
if (!(e > s)) return [null, { payload: 'End must be after start.' }];
const span = e - s;
if (span > 31 * 86400e3) return [null, { payload: 'Maximum period: 31 days.' }];
const where = `time >= ${s}ms AND time <= ${e}ms`;
let query;
if (span <= 6 * 3600e3) {
    query = `SELECT "bpm_avg", "bpm_min", "bpm_max", "rssi", "snr" FROM "uplink" WHERE ${where}`;
} else {
    const b = Math.max(60, Math.ceil(span / 1000 / 300));
    query = `SELECT mean("bpm_avg") AS bpm_avg, min("bpm_min") AS bpm_min, max("bpm_max") AS bpm_max, ` +
        `mean("rssi") AS rssi, mean("snr") AS snr FROM "uplink" WHERE ${where} GROUP BY time(${b}s) fill(none)`;
}
return [{ query }, null];
