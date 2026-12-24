// Shared alarm decoding and presentation (docs/ALARMS.md, docs/PROTOCOLS.md).
// build_flows.py prepends this file to every function node that shows alarms,
// so the local and remote tabs always agree. Tested with: node test/alarms.test.js
//
// Priorities follow IEC 60601-1-8 conventions: "!!!" high, "!!" medium, "!" low
// (advisory); technical alarms are listed separately. The marker is always
// shown with the text, so the alarm never depends on colour alone.

const ALARM_DEFS = [
    // bit, key, priority (3 high .. 1 low, 0 technical), label
    { bit: 0x04, key: 'signal_lost', prio: 0, label: 'SIGNAL LOST (flat line, check electrodes)' },
    { bit: 0x40, key: 'asystole', prio: 3, label: 'ASYSTOLE (no QRS for 4 s)' },
    { bit: 0x01, key: 'alarm_high', prio: 2, label: 'HIGH HEART RATE' },
    { bit: 0x02, key: 'alarm_low', prio: 2, label: 'LOW HEART RATE' },
    { bit: 0x20, key: 'pause', prio: 2, label: 'PAUSE (RR >= 2 s)' },
    { bit: 0x10, key: 'irregular', prio: 1, label: 'IRREGULAR RHYTHM' },
];
const PRIO_MARK = { 3: '!!!', 2: '!!', 1: '!', 0: 'TECHNICAL' };

// flags byte -> { signal_lost, asystole, alarm_high, alarm_low, pause, irregular, event }
function decodeFlags(flags) {
    const out = { event: (flags & 0x08) !== 0 };
    for (const a of ALARM_DEFS) out[a.key] = (flags & a.bit) !== 0;
    return out;
}

// decoded flags + thresholds -> { level, text, items }
// level: 'technical' | 'high' | 'medium' | 'low' | 'normal' (worst active alarm)
function alarmSummary(d, thLow, thHigh) {
    const items = ALARM_DEFS.filter(a => d[a.key]).map(a => {
        let label = a.label;
        if (a.key === 'alarm_high') label += ` (> ${thHigh} bpm)`;
        if (a.key === 'alarm_low') label += ` (< ${thLow} bpm)`;
        return { key: a.key, prio: a.prio, text: `${PRIO_MARK[a.prio]} ${label}` };
    });
    if (!items.length) return { level: 'normal', text: 'Normal', items };
    // technical first (nothing else can be judged while the signal is lost), then by priority
    items.sort((x, y) => (x.prio === 0 ? -1 : y.prio === 0 ? 1 : y.prio - x.prio));
    const top = items[0].prio;
    const level = top === 0 ? 'technical' : top === 3 ? 'high' : top === 2 ? 'medium' : 'low';
    return { level, text: items.map(i => i.text).join(' · '), items };
}

if (typeof module !== 'undefined') module.exports = { ALARM_DEFS, decodeFlags, alarmSummary };
