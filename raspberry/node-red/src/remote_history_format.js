// InfluxDB rows -> outputs: 1 BPM history chart, 2 link history chart, 3 info text (back to the form)
const rows = Array.isArray(msg.payload) ? msg.payload : [];
const ts = r => new Date(r.time).getTime();
const r1 = v => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
const series = key => rows.filter(r => r[key] !== null && r[key] !== undefined).map(r => ({ x: ts(r), y: r1(r[key]) }));
return [
    { payload: [{ series: ['avg', 'min', 'max'], data: [series('bpm_avg'), series('bpm_min'), series('bpm_max')], labels: [''] }] },
    { payload: [{ series: ['RSSI (dBm)', 'SNR (dB)'], data: [series('rssi'), series('snr')], labels: [''] }] },
    { payload: rows.length ? `${rows.length} points` : 'No uplink in this period.' },
];
