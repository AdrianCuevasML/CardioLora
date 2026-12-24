// InfluxDB answer -> status JSON for the overview screen
if (!(msg.statusCode >= 200 && msg.statusCode < 300)) return reply(msg, 502, { error: 'database unavailable' });
const [up = [], events = [], acks = [], thc = []] = rowsOf(msg.payload);
const now = Date.now();
const session = flow.get('session') || null;
const patients = flow.get('patients') || {};
let last = null;
if (up[0]) {
    const u = up[0];
    // uplinks stored before firmware v2 have no "flags" field
    const flags = typeof u.flags === 'number' ? u.flags
        : (u.alarm_high ? 1 : 0) | (u.alarm_low ? 2 : 0) | (u.signal_lost ? 4 : 0);
    last = {
        time: u.time, bpm_avg: u.bpm_avg, bpm_min: u.bpm_min, bpm_max: u.bpm_max, flags,
        alarm: alarmSummary(decodeFlags(flags), u.th_low, u.th_high), event: !!u.event,
        th_low: u.th_low, th_high: u.th_high, rssi: u.rssi, snr: u.snr, sf: u.sf, f_cnt: u.f_cnt,
        patient_id: u.patient_id || null,
    };
}
const episodes = pairEpisodes(events, acks);
return reply(msg, 200, {
    now,
    session,
    patient: session ? patients[session.patient_id] || null : null,
    last,
    connectivity: connectivity(last && last.time, now),
    open_episodes: episodes.filter(e => e.end === null),
    unacknowledged: episodes.filter(e => !e.ack).length,
    thresholds: {
        pending: flow.get('pendingTh') || null,
        last_change: thc[0] || null,
        downlinks_today: (flow.get('downlinkDay') || {}).count || 0,
    },
    limits: { uplink_period_s: UPLINK_PERIOD_S, stale_s: STALE_S, offline_s: OFFLINE_S },
});
