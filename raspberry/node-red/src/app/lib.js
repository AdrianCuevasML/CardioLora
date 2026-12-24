// Shared helpers for the physician web app API (docs/REMOTE_UI.md).
// build_flows.py prepends this file (after src/alarms.js) to every API function
// node. Pure functions only, unit-tested by test/app_lib.test.js.

const INFLUX = 'http://127.0.0.1:8086';
const DB = 'holter_remote';
const UPLINK_PERIOD_S = 60;
const STALE_S = 150;      // 2.5 x uplink period: data shown as late
const OFFLINE_S = 300;    // 5 x uplink period: device offline
const PATIENT_ID = /^P-\d{3,6}$/;
const INITIALS = /^[A-Za-z]{2,4}$/;

// ---- InfluxDB line protocol --------------------------------------------------
function escTag(v) {
    return String(v).replace(/[,= \\]/g, m => '\\' + m);
}
function escStr(v) {
    return '"' + String(v).replace(/[\\"]/g, m => '\\' + m).replace(/\r?\n/g, ' ') + '"';
}
// fields: numbers become floats unless listed in ints; strings are quoted; booleans as true/false
function line(measurement, tags, fields, timeMs, ints = []) {
    const t = Object.entries(tags || {})
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `,${escTag(k)}=${escTag(v)}`).join('');
    const f = Object.entries(fields)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => {
            if (typeof v === 'number') return `${escTag(k)}=${ints.includes(k) ? Math.round(v) + 'i' : v}`;
            if (typeof v === 'boolean') return `${escTag(k)}=${v}`;
            return `${escTag(k)}=${escStr(v)}`;
        }).join(',');
    return `${escTag(measurement)}${t} ${f} ${Math.round(timeMs)}`;
}
function writeRequest(lines) {
    return {
        url: `${INFLUX}/write?db=${DB}&precision=ms`, method: 'POST',
        headers: { 'Content-Type': 'text/plain' }, payload: lines.join('\n'),
    };
}
function queryRequest(q) {
    return { url: `${INFLUX}/query?db=${DB}&epoch=ms&q=${encodeURIComponent(q)}`, method: 'GET', payload: '' };
}
// InfluxQL string literal
function qstr(v) {
    return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}
// /query JSON -> array (one per statement) of row objects
function rowsOf(resp) {
    const results = (resp && resp.results) || [];
    return results.map(r => {
        const out = [];
        for (const s of r.series || []) {
            for (const v of s.values) {
                const row = Object.assign({}, s.tags || {});
                s.columns.forEach((c, i) => { row[c] = v[i]; });
                out.push(row);
            }
        }
        return out;
    });
}

// ---- validation --------------------------------------------------------------
function cleanText(v, max) {
    if (v === undefined || v === null) return '';
    return String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
function validInitials(v) {
    return typeof v === 'string' && INITIALS.test(v.trim());
}
function validPatient(p) {
    const errors = [];
    const year = Number(p.birth_year);
    if (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear()) errors.push('birth_year');
    if (!['F', 'M', 'X'].includes(p.sex)) errors.push('sex');
    if (!cleanText(p.reason, 200)) errors.push('reason');
    return errors;
}
function nextPatientId(patients) {
    const n = Object.keys(patients).map(id => Number(id.slice(2))).filter(Number.isInteger);
    return 'P-' + String((n.length ? Math.max(...n) : 0) + 1).padStart(3, '0');
}
function validThresholds(low, high) {
    return Number.isInteger(low) && Number.isInteger(high) && low >= 20 && high <= 250 && low < high;
}
function parsePeriod(q, maxDays = 31) {
    const end = q.end ? Date.parse(q.end) : Date.now();
    const start = q.start ? Date.parse(q.start) : end - 6 * 3600e3;
    if (!(end > start)) return { error: 'end must be after start' };
    if (end - start > maxDays * 86400e3) return { error: `maximum period: ${maxDays} days` };
    return { start, end };
}

// ---- domain ------------------------------------------------------------------
function connectivity(lastMs, nowMs) {
    if (!lastMs) return { state: 'never', age_s: null };
    const age = Math.round((nowMs - lastMs) / 1000);
    return { state: age <= STALE_S ? 'online' : age <= OFFLINE_S ? 'late' : 'offline', age_s: age };
}

// Flag transitions between two uplinks -> alarm_event lines (one episode per alarm type).
// alarm keys and priorities come from src/alarms.js (ALARM_DEFS).
function episodeEvents(prevFlags, flags, timeMs, patientId, bpm) {
    const out = [];
    for (const a of ALARM_DEFS) {
        const was = (prevFlags & a.bit) !== 0;
        const is = (flags & a.bit) !== 0;
        if (was === is) continue;
        out.push(line('alarm_event', { patient_id: patientId, type: a.key },
            { event: is ? 'start' : 'end', prio: a.prio, bpm }, timeMs, ['prio', 'bpm']));
    }
    return out;
}

// alarm_event rows (sorted by time) + ack rows -> episodes, newest first
function pairEpisodes(events, acks) {
    const open = {};
    const episodes = [];
    for (const e of events) {
        if (e.event === 'start') {
            const ep = { id: `${e.type}-${e.time}`, type: e.type, prio: e.prio, start: e.time, end: null,
                bpm_start: e.bpm, bpm_end: null, ack: null };
            if (open[e.type]) open[e.type].end = e.time;  // missing end: close at the next start
            open[e.type] = ep;
            episodes.push(ep);
        } else if (open[e.type]) {
            open[e.type].end = e.time;
            open[e.type].bpm_end = e.bpm;
            open[e.type] = null;
        }
    }
    const byId = Object.fromEntries(episodes.map(ep => [ep.id, ep]));
    for (const a of acks) {
        if (byId[a.episode_id]) byId[a.episode_id].ack = { time: a.time, by: a.by, comment: a.comment };
    }
    return episodes.reverse();
}

// Response helpers: http-request nodes leave their own headers and status on msg,
// so every reply sets both explicitly.
const API_HEADERS = {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
};
function reply(msg, status, body) {
    msg.statusCode = status;
    msg.headers = Object.assign({}, API_HEADERS);
    msg.payload = JSON.stringify(body);
    return msg;
}
// Writes from the browser must be JSON: a cross-site HTML form cannot send it without CORS.
function requireJson(msg) {
    const ct = (msg.req && msg.req.headers && msg.req.headers['content-type']) || '';
    return ct.startsWith('application/json') && msg.payload && typeof msg.payload === 'object';
}
function auditLine(action, by, patientId, detail, timeMs) {
    return line('audit', { action }, { by: by || '', patient_id: patientId || '', detail: cleanText(detail, 300) },
        timeMs);
}
