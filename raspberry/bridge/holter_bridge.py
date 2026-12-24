#!/usr/bin/env python3
"""Holter bridge - runs on the Raspberry Pi.

Reads the text protocol sent by The Things Uno over USB (docs/PROTOCOLS.md),
then:
  * stores every ECG sample, beat, status and LoRa event in InfluxDB 1.x,
  * publishes live data on the local Mosquitto broker for Node-RED,
  * forwards local commands (holter/cmd) to the board.

Dependencies (Raspberry Pi OS packages, no pip needed):
    sudo apt install python3-serial python3-paho-mqtt
"""
import argparse
import json
import logging
import queue
import threading
import time
import urllib.parse
import urllib.request

FS = 360
LIVE_PERIOD_S = 0.1  # publish live ECG chunks at 10 Hz
FLUSH_PERIOD_S = 1.0  # write to InfluxDB once per second
MAX_BUFFER = 360 * 120  # keep at most ~2 min of points if InfluxDB is down
RESYNC_S = 0.5  # re-anchor the sample clock if it drifts more than this

log = logging.getLogger("holter-bridge")


# ---------------------------------------------------------------- parsing
def parse_line(line: str):
    """Parse one line from the board. Returns (kind, dict) or None."""
    parts = line.strip().split(",")
    if not parts or not parts[0]:
        return None
    kind, f = parts[0], parts[1:]
    try:
        if kind == "E" and len(f) >= 2:
            return "ecg", {"seq": int(f[0]), "values": [int(v) for v in f[1:]]}
        if kind == "B" and len(f) == 2:
            return "beat", {"bpm": int(f[0]), "rr_ms": int(f[1])}
        if kind == "S" and len(f) == 6:
            flags = int(f[1])
            return "status", {
                "bpm": int(f[0]),
                "flags": flags,
                "alarm_high": bool(flags & 1),
                "alarm_low": bool(flags & 2),
                "signal_lost": bool(flags & 4),
                "irregular": bool(flags & 16),
                "pause": bool(flags & 32),
                "asystole": bool(flags & 64),
                "th_low": int(f[2]),
                "th_high": int(f[3]),
                "joined": f[4] == "1",
                "overflow": int(f[5]),
            }
        if kind == "C" and len(f) == 3:
            return "config", {"th_low": int(f[0]), "th_high": int(f[1]), "source": f[2]}
        if kind == "L" and f:
            return "lora", {"event": f[0], "info": ",".join(f[1:])}
        if kind == "I":
            return "info", {"text": ",".join(f)}
    except ValueError:
        pass
    return None


def esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace('"', '\\"')


class SampleClock:
    """Assigns a timestamp to each sample from the sample counter.

    The board samples at exactly FS; USB delivery is bursty. Timestamps are
    therefore t0 + n/FS, re-anchored when the drift exceeds RESYNC_S or when
    samples were lost (sequence gap).
    """

    def __init__(self) -> None:
        self.t_next = None
        self.seq = None
        self.lost_batches = 0

    def stamp(self, seq: int, n: int, now: float) -> list:
        gap = self.seq is not None and seq != (self.seq + 1) % 256
        if gap:
            self.lost_batches += (seq - self.seq - 1) % 256
        self.seq = seq
        start = now - n / FS
        if self.t_next is None or gap or abs(self.t_next - start) > RESYNC_S:
            self.t_next = start
        ts = [self.t_next + i / FS for i in range(n)]
        self.t_next += n / FS
        return ts


# ------------------------------------------------------------------ bridge
class Bridge:
    def __init__(self, args) -> None:
        self.args = args
        self.points = []
        self.lock = threading.Lock()
        self.clock = SampleClock()
        self.live = []
        self.live_t0 = None
        self.last_live = 0.0
        self.cmd_queue = queue.Queue()
        self.mqtt = None

    # ---- InfluxDB (HTTP API, standard library only)
    def influx_post(self, path: str, params: dict, body: bytes) -> None:
        url = f"{self.args.influx}/{path}?{urllib.parse.urlencode(params)}"
        req = urllib.request.Request(url, data=body, method="POST")
        with urllib.request.urlopen(req, timeout=5):
            pass

    def influx_query(self, q: str) -> None:
        self.influx_post("query", {"q": q}, b"")

    def setup_db(self) -> None:
        db = self.args.db
        while True:
            try:
                self.influx_query(f'CREATE DATABASE "{db}"')
                self.influx_query(
                    f'CREATE RETENTION POLICY "week" ON "{db}" DURATION 7d REPLICATION 1 DEFAULT'
                )
                log.info("InfluxDB ready (database %s, 7 day retention)", db)
                return
            except OSError as e:
                log.warning("InfluxDB not reachable (%s), retrying in 5 s", e)
                time.sleep(5)

    def add_point(self, line: str) -> None:
        with self.lock:
            self.points.append(line)
            if len(self.points) > MAX_BUFFER:
                del self.points[: len(self.points) - MAX_BUFFER]

    def flush_loop(self) -> None:
        while True:
            time.sleep(FLUSH_PERIOD_S)
            with self.lock:
                batch, self.points = self.points, []
            if not batch:
                continue
            try:
                self.influx_post("write", {"db": self.args.db, "precision": "ms"},
                                 "\n".join(batch).encode())
            except OSError as e:
                log.warning("InfluxDB write failed (%s); keeping %d points", e, len(batch))
                with self.lock:
                    self.points = (batch + self.points)[-MAX_BUFFER:]

    # ---- MQTT
    def setup_mqtt(self) -> None:
        import paho.mqtt.client as mqtt

        try:  # paho-mqtt >= 2.0 (Raspbian 13: 2.1)
            client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="holter-bridge")
        except AttributeError:  # paho-mqtt 1.x
            client = mqtt.Client(client_id="holter-bridge")

        def on_connect(c, userdata, flags, rc, properties=None):  # v1 and v2 signatures
            log.info("MQTT connected (rc=%s)", rc)
            c.subscribe("holter/cmd")

        def on_message(c, userdata, msg):
            try:
                cmd = json.loads(msg.payload)
            except ValueError:
                log.warning("bad command: %r", msg.payload)
                return
            if cmd.get("cmd") == "thresholds":
                self.cmd_queue.put(f"T,{int(cmd['low'])},{int(cmd['high'])}\n")
            elif cmd.get("cmd") == "uplink":
                self.cmd_queue.put("U\n")
            elif cmd.get("cmd") == "info":
                self.cmd_queue.put("?\n")

        client.on_connect = on_connect
        client.on_message = on_message
        client.connect_async(self.args.mqtt, 1883)
        client.loop_start()
        self.mqtt = client

    def publish(self, topic: str, payload: dict, retain: bool = False) -> None:
        if self.mqtt:
            self.mqtt.publish(topic, json.dumps(payload), qos=0, retain=retain)

    # ---- line handling
    def handle(self, kind: str, d: dict, now: float) -> None:
        ms = int(now * 1000)
        if kind == "ecg":
            ts = self.clock.stamp(d["seq"], len(d["values"]), now)
            for t, v in zip(ts, d["values"]):
                self.add_point(f"ecg adc={v}i {int(t * 1000)}")
            if self.live_t0 is None:
                self.live_t0 = ts[0]
            self.live.extend(d["values"])
            if now - self.last_live >= LIVE_PERIOD_S:
                self.publish("holter/ecg", {"t": int(self.live_t0 * 1000), "fs": FS, "v": self.live})
                self.live, self.live_t0, self.last_live = [], None, now
        elif kind == "beat":
            self.add_point(f"beat bpm={d['bpm']}i,rr_ms={d['rr_ms']}i {ms}")
            self.publish("holter/beat", {"t": ms, **d})
        elif kind == "status":
            d["lost_batches"] = self.clock.lost_batches
            self.add_point(
                "status bpm={bpm}i,flags={flags}i,th_low={th_low}i,th_high={th_high}i,"
                "joined={j},overflow={overflow}i {ms}".format(j=str(d["joined"]).lower(), ms=ms, **d)
            )
            self.publish("holter/status", {"t": ms, **d}, retain=True)
        elif kind == "config":
            self.add_point(f'config th_low={d["th_low"]}i,th_high={d["th_high"]}i,source="{esc(d["source"])}" {ms}')
            self.publish("holter/config", {"t": ms, **d}, retain=True)
        elif kind == "lora":
            self.add_point(f'lora event="{esc(d["event"])}",info="{esc(d["info"])}" {ms}')
            self.publish("holter/lora", {"t": ms, **d}, retain=True)
            log.info("LoRa %s %s", d["event"], d["info"])
        elif kind == "info":
            self.publish("holter/info", {"t": ms, **d}, retain=True)
            log.info("board: %s", d["text"])

    def serial_loop(self) -> None:
        import serial

        while True:
            try:
                with serial.Serial(self.args.port, 115200, timeout=1) as ser:
                    log.info("serial port %s open", self.args.port)
                    ser.reset_input_buffer()
                    ser.write(b"?\n")
                    while True:
                        while not self.cmd_queue.empty():
                            ser.write(self.cmd_queue.get().encode())
                        raw = ser.readline()
                        if not raw:
                            continue
                        parsed = parse_line(raw.decode("ascii", errors="replace"))
                        if parsed:
                            self.handle(*parsed, time.time())
            except serial.SerialException as e:
                log.warning("serial error (%s), retrying in 3 s", e)
                self.clock = SampleClock()
                time.sleep(3)

    def run(self) -> None:
        self.setup_db()
        self.setup_mqtt()
        threading.Thread(target=self.flush_loop, daemon=True).start()
        self.serial_loop()


def main() -> None:
    ap = argparse.ArgumentParser(description="Holter USB -> InfluxDB/MQTT bridge")
    ap.add_argument("--port", default="/dev/ttyACM0")
    ap.add_argument("--influx", default="http://localhost:8086")
    ap.add_argument("--db", default="holter")
    ap.add_argument("--mqtt", default="localhost")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")
    Bridge(args).run()


if __name__ == "__main__":
    main()
