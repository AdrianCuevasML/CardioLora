// holter/status (1 Hz from the bridge) -> dashboard widgets
// outputs: 1 gauge bpm, 2 alarm text, 3 thresholds text, 4 LoRa join text, 5 data-quality text
// decodeFlags / alarmSummary come from src/alarms.js (prepended by build_flows.py)
const s = msg.payload;
if (!s || typeof s.bpm !== 'number') return null;
const alarm = alarmSummary(decodeFlags(s.flags || 0), s.th_low, s.th_high);
node.status({ fill: alarm.level === 'normal' ? 'green' : 'red', shape: 'dot', text: `${s.bpm} bpm ${alarm.text}` });
return [
    { payload: s.bpm },
    { payload: alarm.text },
    { payload: `${s.th_low} – ${s.th_high} bpm` },
    { payload: s.joined ? 'Joined TTN' : 'Not joined' },
    { payload: `${s.overflow} dropped on board, ${s.lost_batches} batches lost on USB` },
];
