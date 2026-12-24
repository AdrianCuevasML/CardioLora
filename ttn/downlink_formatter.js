// TTN (The Things Stack v3) downlink payload formatter - Holter ECG.
// Console: application adrian-aymen-ceri-holter-ecg > Payload formatters > Downlink >
// Custom Javascript formatter. Lets you schedule {"th_low":60,"th_high":100}
// from the console. The Node-RED server sends raw frm_payload, so it does not
// depend on this formatter.
function encodeDownlink(input) {
  var lo = input.data.th_low;
  var hi = input.data.th_high;
  var errors = [];
  if (typeof lo !== "number" || typeof hi !== "number") errors.push("th_low and th_high must be numbers");
  else if (lo < 20 || hi > 250 || lo >= hi) errors.push("need 20 <= th_low < th_high <= 250");
  if (errors.length) return { errors: errors };
  return { fPort: 2, bytes: [lo & 0xff, hi & 0xff] };
}

function decodeDownlink(input) {
  if (input.fPort !== 2 || input.bytes.length < 2) {
    return { errors: ["unexpected downlink"] };
  }
  return { data: { th_low: input.bytes[0], th_high: input.bytes[1] } };
}
