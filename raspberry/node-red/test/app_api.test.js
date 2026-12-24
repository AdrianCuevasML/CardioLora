// Unit tests for the physician web app API (src/app): shared helpers and the function-node
// handlers, run in a sandbox the way Node-RED runs them. From the repository root:
//   node raspberry/node-red/test/app_api.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = path.resolve(__dirname, '../src');
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
const PRELUDE = read('alarms.js') + '\n' + read('app/lib.js') + '\n';

let passed = 0;
function test(name, fn) {
    fn();
    passed++;
    console.log(`ok - ${name}`);
}

// helpers of lib.js, evaluated once
const lib = {};
vm.runInNewContext(PRELUDE + 'Object.assign(out, { line, rowsOf, qstr, pairEpisodes, episodeEvents, nextPatientId, ' +
    'validPatient, validThresholds, parsePeriod, connectivity, cleanText, validInitials });', { out: lib, module: undefined });

// handler body with the prelude, in a function scope like a Node-RED function node
function run(file, msg, flowStore = {}) {
    const sandbox = {
        msg, Buffer, Date,
        node: { status() {}, warn() {}, error() {} },
        flow: { get: k => flowStore[k], set: (k, v) => { flowStore[k] = v; } },
    };
    return vm.runInNewContext(`(function () {\n${PRELUDE}${read(file)}\n})()`, sandbox);
}
const jsonReq = (payload, extra = {}) => ({
    payload, req: { headers: { 'content-type': 'application/json' }, params: {}, query: {}, ...extra },
});
const body = m => JSON.parse(m.payload);
// objects built inside the vm have another realm's prototypes: compare plain copies
const plain = v => JSON.parse(JSON.stringify(v));

// ------------------------------------------------------------------ lib.js
test('line protocol escapes tags and strings, marks integers', () => {
    const l = lib.line('note', { patient_id: 'P-001', 'a b': 'x,y' }, { text: 'say "hi"\nok', n: 3, f: 1.5, ok: true },
        1000, ['n']);
    assert.equal(l, 'note,patient_id=P-001,a\\ b=x\\,y text="say \\"hi\\" ok",n=3i,f=1.5,ok=true 1000');
});

test('InfluxQL string literal escapes quotes', () => {
    assert.equal(lib.qstr("P-001' OR 1=1"), "'P-001\\' OR 1=1'");
});

test('rowsOf maps every statement to row objects with tags', () => {
    const rows = lib.rowsOf({ results: [
        { series: [{ name: 'x', tags: { t: 'a' }, columns: ['time', 'v'], values: [[1, 2], [3, 4]] }] }, {}] });
    assert.deepEqual(plain(rows), [[{ t: 'a', time: 1, v: 2 }, { t: 'a', time: 3, v: 4 }], []]);
});

test('flag transitions give one start or end event per alarm type', () => {
    const ev = lib.episodeEvents(0x01, 0x10, 5000, 'P-001', 90);
    assert.equal(ev.length, 2);
    assert.ok(ev.some(l => l.includes('type=alarm_high') && l.includes('event="end"')));
    assert.ok(ev.some(l => l.includes('type=irregular') && l.includes('event="start"') && l.includes('prio=1i')));
    assert.deepEqual(plain(lib.episodeEvents(0x08, 0x00, 0, 'P-001', 0)), [], 'the event bit is not an alarm');
});

test('episodes are paired, acknowledged and listed newest first', () => {
    const events = [
        { time: 10, type: 'pause', event: 'start', prio: 2, bpm: 45 },
        { time: 20, type: 'pause', event: 'end', prio: 2, bpm: 60 },
        { time: 30, type: 'pause', event: 'start', prio: 2, bpm: 44 },
    ];
    const eps = lib.pairEpisodes(events, [{ episode_id: 'pause-10', time: 25, by: 'AC', comment: 'ok' }]);
    assert.equal(eps.length, 2);
    assert.equal(eps[0].end, null);
    assert.deepEqual(plain([eps[1].start, eps[1].end, eps[1].bpm_end, eps[1].ack.by]), [10, 20, 60, 'AC']);
});

test('patient IDs increase and validation rejects bad records', () => {
    assert.equal(lib.nextPatientId({}), 'P-001');
    assert.equal(lib.nextPatientId({ 'P-001': {}, 'P-009': {} }), 'P-010');
    assert.deepEqual(plain(lib.validPatient({ birth_year: 1850, sex: 'Q', reason: ' ' })), ['birth_year', 'sex', 'reason']);
    assert.deepEqual(plain(lib.validPatient({ birth_year: 1970, sex: 'F', reason: 'palpitations' })), []);
});

test('thresholds, initials, periods and connectivity', () => {
    assert.equal(lib.validThresholds(50, 120), true);
    assert.equal(lib.validThresholds(120, 50), false);
    assert.equal(lib.validThresholds(10, 120), false);
    assert.equal(lib.validInitials('ac'), true);
    assert.equal(lib.validInitials('A1'), false);
    assert.match(lib.parsePeriod({ start: '2026-01-02', end: '2026-01-01' }).error, /after/);
    assert.match(lib.parsePeriod({ start: '2026-01-01', end: '2026-03-01' }).error, /31 days/);
    assert.equal(lib.connectivity(0, 1000).state, 'never');
    assert.equal(lib.connectivity(1000, 1000 + 100e3).state, 'online');
    assert.equal(lib.connectivity(1000, 1000 + 200e3).state, 'late');
    assert.equal(lib.connectivity(1000, 1000 + 400e3).state, 'offline');
});

// ------------------------------------------------------------------ handlers
test('writes without a JSON content type are refused (no cross-site form posts)', () => {
    const msg = { payload: 'by=AC', req: { headers: { 'content-type': 'application/x-www-form-urlencoded' } } };
    const [db, err] = run('app/api/notes_post.js', msg);
    assert.equal(db, null);
    assert.equal(err.statusCode, 415);
});

test('creating a patient assigns the next ID, audits and saves the file', () => {
    const store = { patients: { 'P-001': { patient_id: 'P-001' } } };
    const [db, err, file] = run('app/api/patients_post.js',
        jsonReq({ birth_year: 1961, sex: 'M', reason: 'syncope', treatment: '', physician: 'Dr X', by: 'ac' }), store);
    assert.equal(err, null);
    assert.equal(db.okBody.patient.patient_id, 'P-002');
    assert.match(db.payload, /^audit,action=patient_create by="AC",patient_id="P-002"/);
    assert.ok(JSON.parse(file.payload)['P-002']);
    assert.ok(store.patients['P-002']);
});

test('invalid patient fields are reported to the client', () => {
    const [, err] = run('app/api/patients_post.js', jsonReq({ birth_year: 3000, sex: 'F', reason: 'x', by: 'AC' }), {});
    assert.equal(err.statusCode, 400);
    assert.deepEqual(body(err).fields, ['birth_year']);
});

test('deleting needs the typed ID and refuses the monitored patient', () => {
    const store = { patients: { 'P-001': { patient_id: 'P-001' } }, session: { patient_id: 'P-001' } };
    const m = (confirm) => jsonReq({ by: 'AC', confirm }, { params: { id: 'P-001' } });
    assert.equal(run('app/api/patients_delete.js', m('P-002'), store)[1].statusCode, 400);
    assert.equal(run('app/api/patients_delete.js', m('P-001'), store)[1].statusCode, 409);
    store.session = null;
    const [db, err, file, audit] = run('app/api/patients_delete.js', m('P-001'), store);
    assert.equal(err, null);
    assert.equal(db.method, 'POST');
    assert.match(decodeURIComponent(db.url), /DELETE FROM \/\.\*\/ WHERE "patient_id" = 'P-001'/);
    assert.deepEqual(plain(JSON.parse(file.payload)), {});
    assert.match(audit.payload, /action=patient_delete/);
});

test('starting a session closes the open episodes of the previous patient', () => {
    const store = { patients: { 'P-001': {}, 'P-002': {} }, session: { patient_id: 'P-001', start: 1 }, lastFlags: 0x01 };
    const [db, err] = run('app/api/session.js', jsonReq({ action: 'start', patient_id: 'P-002', by: 'AC' }), store);
    assert.equal(err, null);
    const lines = db.payload.split('\n');
    assert.ok(lines.some(l => l.startsWith('alarm_event,patient_id=P-001,type=alarm_high') && l.includes('"end"')));
    assert.ok(lines.some(l => l.startsWith('session,patient_id=P-001') && l.includes('"end"')));
    assert.ok(lines.some(l => l.startsWith('session,patient_id=P-002') && l.includes('"start"')));
    assert.equal(store.session.patient_id, 'P-002');
    assert.equal(store.lastFlags, 0);
});

test('threshold change sends a downlink, records it and enforces the daily quota', () => {
    const store = {};
    const [db, err, down] = run('app/api/thresholds.js', jsonReq({ low: 55, high: 110, by: 'AC', reason: 'test' }), store);
    assert.equal(err, null);
    assert.deepEqual([...Buffer.from(down.payload.downlinks[0].frm_payload, 'base64')], [55, 110]);
    assert.equal(down.payload.downlinks[0].f_port, 2);
    assert.match(db.payload, /threshold_change,patient_id=unassigned low=55i,high=110i/);
    assert.deepEqual(plain([store.pendingTh.lo, store.pendingTh.hi]), [55, 110]);
    store.downlinkDay.count = 10;
    assert.equal(run('app/api/thresholds.js', jsonReq({ low: 55, high: 110, by: 'AC', reason: 'x' }), store)[1].statusCode, 429);
    assert.equal(run('app/api/thresholds.js', jsonReq({ low: 120, high: 110, by: 'AC', reason: 'x' }), {})[1].statusCode, 400);
});

test('records node tags the uplink with the patient and opens episodes', () => {
    const store = { session: { patient_id: 'P-003' }, lastFlags: 0 };
    const [point, write] = run('app/records.js', {
        payload: { time: new Date('2026-12-08T10:00:00Z'), bpm_avg: 41 }, flags: 0x02 | 0x08,
        thConfirmed: { lo: 45, hi: 120, by: 'AC' },
    }, store);
    assert.deepEqual(plain(point.payload[1]), { patient_id: 'P-003' });
    const lines = write.payload.split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^alarm_event,patient_id=P-003,type=alarm_low event="start",prio=2i,bpm=41i 1796724000000$/);
    assert.match(lines[1], /status="confirmed"/);
    assert.equal(store.lastFlags, 0x0a);
    // same flags again: nothing to write
    assert.equal(run('app/records.js', { payload: { time: new Date(), bpm_avg: 41 }, flags: 0x0a }, store)[1], null);
});

test('status reply builds the overview from the four statements', () => {
    const t = Date.now() - 30e3;
    const resp = { results: [
        { series: [{ name: 'uplink', columns: ['time', 'bpm_avg', 'bpm_min', 'bpm_max', 'flags', 'th_low', 'th_high', 'patient_id'],
            values: [[t, 150, 148, 152, 0x09, 50, 120, 'P-001']] }] },
        { series: [{ name: 'alarm_event', tags: {}, columns: ['time', 'type', 'event', 'prio', 'bpm'],
            values: [[t, 'alarm_high', 'start', 2, 150]] }] },
        {}, {},
    ] };
    const store = { session: { patient_id: 'P-001', start: 1 }, patients: { 'P-001': { patient_id: 'P-001' } } };
    const out = run('app/api/status_fmt.js', { statusCode: 200, payload: resp }, store);
    const s = body(out);
    assert.equal(out.statusCode, 200);
    assert.equal(s.last.alarm.level, 'medium');
    assert.equal(s.connectivity.state, 'online');
    assert.equal(s.unacknowledged, 1);
    assert.equal(s.open_episodes[0].type, 'alarm_high');
    assert.equal(s.patient.patient_id, 'P-001');
});

test('database errors become 502 replies', () => {
    const out = run('app/api/write_fmt.js', { statusCode: 'ECONNREFUSED', payload: 'Error' });
    assert.equal(out.statusCode, 502);
    assert.equal(out.headers['Cache-Control'], 'no-store');
});

console.log(`\n${passed} tests passed`);
