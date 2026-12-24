// patients.json (file-in node, or its catch node when the file does not exist yet) -> flow.patients
let patients = {};
if (typeof msg.payload === 'string' && !msg.error) {
    try {
        patients = JSON.parse(msg.payload);
    } catch (e) {
        node.error(`patients.json unreadable: ${e.message}`);
        node.status({ fill: 'red', shape: 'ring', text: 'patients.json unreadable' });
        return null;
    }
}
flow.set('patients', patients);
node.status({ fill: 'green', shape: 'dot', text: `${Object.keys(patients).length} patient(s)` });
return null;
