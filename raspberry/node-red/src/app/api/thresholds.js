// POST /holter/api/thresholds {low, high, by, reason} -> TTN downlink fPort 2 [low, high]
// TTN fair use allows 10 downlinks per day; the API refuses the 11th.
// outputs: 1 InfluxDB write -> write_fmt, 2 error reply, 3 MQTT down/push
if (!requireJson(msg)) return [null, reply(msg, 415, { error: 'JSON body required' }), null];
const b = msg.payload;
const low = Number(b.low);
const high = Number(b.high);
if (!validInitials(b.by)) return [null, reply(msg, 400, { error: 'initials (2-4 letters) required' }), null];
if (!validThresholds(low, high)) return [null, reply(msg, 400, { error: 'need 20 <= low < high <= 250' }), null];
const reason = cleanText(b.reason, 200);
if (!reason) return [null, reply(msg, 400, { error: 'reason required' }), null];
const today = new Date().toISOString().slice(0, 10);
const day = flow.get('downlinkDay') || {};
const count = day.date === today ? day.count : 0;
if (count >= 10) return [null, reply(msg, 429, { error: 'TTN fair use: 10 downlinks already sent today' }), null];
flow.set('downlinkDay', { date: today, count: count + 1 });
const now = Date.now();
const by = b.by.trim().toUpperCase();
const s = flow.get('session');
const pid = s ? s.patient_id : 'unassigned';
flow.set('pendingTh', { lo: low, hi: high, at: now, by });
Object.assign(msg, writeRequest([
    line('threshold_change', { patient_id: pid }, { low, high, by, reason, status: 'sent' }, now, ['low', 'high']),
    auditLine('thresholds_sent', by, pid, `${low}-${high} bpm: ${reason}`, now),
]));
msg.okBody = { pending: { lo: low, hi: high, at: now, by } };
const frm = Buffer.from([low, high]).toString('base64');
const down = { payload: { downlinks: [{ f_port: 2, frm_payload: frm, priority: 'NORMAL' }] } };
return [msg, null, down];
