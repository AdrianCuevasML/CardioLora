// "Send to holter" button -> TTN downlink fPort 2 [th_low, th_high]
// outputs: 1 MQTT down/push, 2 status text
const lo = flow.get('reqLow') ?? 50;
const hi = flow.get('reqHigh') ?? 120;
if (!(lo >= 20 && hi <= 250 && lo < hi)) return [null, { payload: 'Invalid: need 20 ≤ low < high ≤ 250' }];
flow.set('pendingTh', { lo, hi, at: Date.now() });
const frm = Buffer.from([lo, hi]).toString('base64');
return [
    { payload: { downlinks: [{ f_port: 2, frm_payload: frm, priority: 'NORMAL' }] } },
    { payload: `${lo} – ${hi} bpm queued; applied after the next uplink, confirmed by the one after` },
];
