// TTN uplink -> LoRa link quality
// outputs: 1 RSSI text, 2 SNR text, 3 details text, 4 chart (RSSI and SNR series)
const up = msg.payload && msg.payload.uplink_message;
if (!up) return null;
const meta = up.rx_metadata || [];
const best = meta.reduce((b, m) => (!b || (m.rssi ?? -999) > (b.rssi ?? -999) ? m : b), null) || {};
const lora = (up.settings && up.settings.data_rate && up.settings.data_rate.lora) || {};
const rssi = best.rssi ?? best.channel_rssi;
const snr = best.snr;
const gw = best.gateway_ids ? best.gateway_ids.gateway_id : '?';
const when = new Date(msg.payload.received_at || Date.now()).toLocaleTimeString();
node.status({ fill: 'green', shape: 'dot', text: `RSSI ${rssi} dBm, SNR ${snr} dB` });
return [
    { payload: `${rssi} dBm` },
    { payload: `${snr} dB` },
    { payload: `SF${lora.spreading_factor ?? '?'}, ${meta.length} gateway(s), best ${gw}, fcnt ${up.f_cnt ?? 0}, at ${when}` },
    [{ topic: 'RSSI (dBm)', payload: rssi }, { topic: 'SNR (dB)', payload: snr }],
];
