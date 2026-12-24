// InfluxDB rows -> outputs: 1 ECG plot (template), 2 BPM history chart
const rows = Array.isArray(msg.payload) ? msg.payload : [];
const ts = r => new Date(r.time).getTime();
if (msg.topic === 'ecg') {
    const out = { mode: msg.mode, start: msg.range.start, end: msg.range.end, t: rows.map(ts) };
    if (msg.mode === 'raw') out.v = rows.map(r => r.adc);
    else { out.lo = rows.map(r => r.lo); out.hi = rows.map(r => r.hi); }
    return [{ payload: out }, null];
}
const data = rows.map(r => ({ x: ts(r), y: Math.round(r.bpm * 10) / 10 }));
return [null, { payload: [{ series: ['bpm'], data: [data], labels: [''] }] }];
