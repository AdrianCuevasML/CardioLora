// {start, end} from the history form -> InfluxQL queries on database "holter"
// raw samples up to 60 s, min/max envelope (~1500 buckets) beyond; max 24 h
const s = new Date(msg.payload.start).getTime();
const e = new Date(msg.payload.end).getTime();
if (!(e > s)) return [null, { payload: 'End must be after start.' }];
const span = e - s;
if (span > 24 * 3600e3) return [null, { payload: 'Maximum period: 24 h.' }];

const where = `time >= ${s}ms AND time <= ${e}ms`;
const range = { start: s, end: e };
let ecg;
if (span <= 60e3) {
    ecg = { topic: 'ecg', mode: 'raw', range, query: `SELECT "adc" FROM "ecg" WHERE ${where}` };
} else {
    const bucket = Math.max(3, Math.ceil(span / 1500));
    ecg = { topic: 'ecg', mode: 'env', range,
        query: `SELECT min("adc") AS lo, max("adc") AS hi FROM "ecg" WHERE ${where} GROUP BY time(${bucket}ms) fill(none)` };
}
const bb = Math.max(1, Math.ceil(span / 1000 / 300));
const bpm = { topic: 'bpm', range,
    query: `SELECT mean("bpm") AS bpm FROM "beat" WHERE ${where} GROUP BY time(${bb}s) fill(none)` };
return [[ecg, bpm], null];
