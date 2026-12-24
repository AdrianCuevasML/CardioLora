// Unit tests for the alarm logic shared by the dashboards, the function nodes that
// use it, and the TTN uplink formatter. Run from the repository root:
//   node raspberry/node-red/test/alarms.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../../..');
const SRC = path.join(ROOT, 'raspberry/node-red/src');
const { decodeFlags, alarmSummary } = require(path.join(SRC, 'alarms.js'));

let passed = 0;
function test(name, fn) {
    fn();
    passed++;
    console.log(`ok - ${name}`);
}

// Runs a function-node body the way Node-RED does (msg, node, flow, context in scope).
function runFunctionNode(file, msg, flowStore = {}) {
    const code = fs.readFileSync(path.join(SRC, 'alarms.js'), 'utf8') + '\n' +
        fs.readFileSync(path.join(SRC, file), 'utf8');
    const sandbox = {
        msg, Buffer, Date,
        node: { status() {}, warn() {} },
        flow: { get: k => flowStore[k], set: (k, v) => { flowStore[k] = v; } },
        context: { get() {}, set() {} },
    };
    return vm.runInNewContext(`(function () {\n${code}\n})()`, sandbox);
}

test('flags byte decodes every alarm bit', () => {
    assert.deepEqual(decodeFlags(0x7f), {
        event: true, signal_lost: true, asystole: true, alarm_high: true,
        alarm_low: true, pause: true, irregular: true,
    });
    assert.equal(Object.values(decodeFlags(0)).some(Boolean), false);
});

test('no flag means Normal', () => {
    const s = alarmSummary(decodeFlags(0), 50, 120);
    assert.equal(s.level, 'normal');
    assert.equal(s.text, 'Normal');
});

test('rate alarms carry the threshold and the medium marker', () => {
    assert.equal(alarmSummary(decodeFlags(0x01), 50, 120).text, '!! HIGH HEART RATE (> 120 bpm)');
    assert.equal(alarmSummary(decodeFlags(0x02), 60, 100).text, '!! LOW HEART RATE (< 60 bpm)');
});

test('asystole is high priority and listed before medium and low alarms', () => {
    const s = alarmSummary(decodeFlags(0x40 | 0x10 | 0x20), 50, 120);
    assert.equal(s.level, 'high');
    assert.match(s.items[0].text, /^!!! ASYSTOLE/);
    assert.deepEqual(s.items.map(i => i.prio), [3, 2, 1]);
});

test('irregular rhythm alone is a low-priority advisory', () => {
    const s = alarmSummary(decodeFlags(0x10), 50, 120);
    assert.equal(s.level, 'low');
    assert.equal(s.text, '! IRREGULAR RHYTHM');
});

test('signal lost is technical and shown first', () => {
    const s = alarmSummary(decodeFlags(0x04 | 0x01), 50, 120);
    assert.equal(s.level, 'technical');
    assert.match(s.items[0].text, /^TECHNICAL SIGNAL LOST/);
});

test('local status node shows the alarm text from the bridge flags', () => {
    const out = runFunctionNode('local_status.js', {
        payload: { bpm: 84, flags: 0x10, th_low: 50, th_high: 120, joined: true, overflow: 0, lost_batches: 0 },
    });
    assert.equal(out[0].payload, 84);
    assert.equal(out[1].payload, '! IRREGULAR RHYTHM');
});

test('remote uplink node decodes the raw bytes and stores the new alarm fields', () => {
    const bytes = [88, 70, 131, 0x10 | 0x08, 50, 120];
    const out = runFunctionNode('remote_uplink.js', {
        payload: {
            received_at: '2026-12-08T16:00:00Z',
            uplink_message: {
                f_port: 1, f_cnt: 7, frm_payload: Buffer.from(bytes).toString('base64'),
                rx_metadata: [{ rssi: -60, snr: 9.5 }],
                settings: { data_rate: { lora: { spreading_factor: 7 } } },
            },
        },
    });
    const point = out[0].payload;
    assert.equal(point.bpm_avg, 88);
    assert.equal(point.irregular, 1);
    assert.equal(point.asystole, 0);
    assert.equal(point.event, 1);
    assert.equal(point.flags, 0x18);
    assert.equal(point.rssi, -60);
    assert.equal(out[3].payload, '! IRREGULAR RHYTHM (event uplink)');
});

test('remote uplink node ignores other ports and malformed payloads', () => {
    assert.equal(runFunctionNode('remote_uplink.js', { payload: { uplink_message: { f_port: 2 } } }), null);
    assert.equal(runFunctionNode('remote_uplink.js', {
        payload: { uplink_message: { f_port: 1, frm_payload: Buffer.from([1, 2]).toString('base64') } },
    }), null);
});

test('TTN uplink formatter decodes the new flags', () => {
    const sandbox = {};
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'ttn/uplink_formatter.js'), 'utf8'), sandbox);
    const r = sandbox.decodeUplink({ fPort: 1, bytes: [40, 0, 0, 0x40 | 0x20, 50, 120] });
    assert.equal(r.data.asystole, true);
    assert.equal(r.data.pause, true);
    assert.equal(r.data.irregular, false);
    assert.equal(r.data.signal_lost, false);
});

console.log(`\n${passed} tests passed`);
