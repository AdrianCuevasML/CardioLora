// TTN (The Things Stack v3) uplink payload formatter - Holter ECG.
// Console: application adrian-aymen-ceri-holter-ecg > Payload formatters > Uplink >
// Custom Javascript formatter. Format: docs/PROTOCOLS.md (fPort 1, 6 bytes).
function decodeUplink(input) {
  var b = input.bytes;
  if (input.fPort !== 1) {
    return { errors: ["unexpected fPort " + input.fPort] };
  }
  if (b.length !== 6) {
    return { errors: ["expected 6 bytes, got " + b.length] };
  }
  var f = b[3];
  return {
    data: {
      bpm_avg: b[0],
      bpm_min: b[1],
      bpm_max: b[2],
      alarm_high: (f & 0x01) !== 0,
      alarm_low: (f & 0x02) !== 0,
      signal_lost: (f & 0x04) !== 0,
      event: (f & 0x08) !== 0,
      irregular: (f & 0x10) !== 0,
      pause: (f & 0x20) !== 0,
      asystole: (f & 0x40) !== 0,
      th_low: b[4],
      th_high: b[5]
    }
  };
}
