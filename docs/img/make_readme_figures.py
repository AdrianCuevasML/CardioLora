#!/usr/bin/env python3
"""Generate the animated SVG figures of the README (standard library only).

    python docs/img/make_readme_figures.py

hero-ecg.svg   two MIT-BIH fragments of the course dataset, as replayed by the PicoECG-Sim
               (record 100 normal sinus rhythm, record 201 atrial fibrillation), drawn like a
               monitor sweep. Rates and alarms shown are those measured on the hardware
               (docs/acceptance/RESULTS.md, S8).
data-paths.svg the two data paths: every sample over USB, 6-byte summaries over LoRaWAN,
               thresholds back by downlink.
"""
from pathlib import Path

HERE = Path(__file__).resolve().parent
SIGNALS = HERE.parent.parent / "testbench" / "signals" / "mitbih"


def load(name, seconds=6.0, step=3):
    vals = [int(x) for x in (SIGNALS / name).read_text().split() if x.strip()]
    vals = vals[: int(360 * seconds)]
    return vals[::step]


def trace(vals, x0, y0, w, h):
    lo, hi = min(vals), max(vals)
    n = len(vals) - 1
    pts = []
    for i, v in enumerate(vals):
        x = x0 + w * i / n
        y = y0 + h - h * (v - lo) / (hi - lo)
        pts.append(f"{x:.1f},{y:.1f}")
    return "M" + " L".join(pts)


def hero():
    W, H = 960, 300
    nsr = trace(load("NSR-100m-0.csv"), 30, 52, 760, 80)
    afib = trace(load("AFIB-201m-0.csv"), 30, 182, 760, 80)
    grid = []
    for x in range(0, W + 1, 24):
        grid.append(f'<line x1="{x}" y1="0" x2="{x}" y2="{H}"/>')
    for y in range(0, H + 1, 24):
        grid.append(f'<line x1="0" y1="{y}" x2="{W}" y2="{y}"/>')
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img"
 aria-label="Two ECG traces replayed by the simulator: normal sinus rhythm at 78 bpm and atrial fibrillation with the irregular-rhythm alarm">
<style>
  .bg {{ fill: #0b1220; }}
  .grid line {{ stroke: #13301f; stroke-width: 1; }}
  .ecg {{ fill: none; stroke-width: 2.2; stroke-linejoin: round; stroke-linecap: round;
          stroke-dasharray: 1000; stroke-dashoffset: 1000; animation: sweep 6s linear infinite; }}
  .nsr {{ stroke: #3ef08a; filter: drop-shadow(0 0 3px #3ef08a); }}
  .afib {{ stroke: #ffb547; filter: drop-shadow(0 0 3px #ffb547); animation-delay: .4s; }}
  @keyframes sweep {{ 0% {{ stroke-dashoffset: 1000; opacity: 1; }} 88% {{ stroke-dashoffset: 0; opacity: 1; }}
                      100% {{ stroke-dashoffset: 0; opacity: 0; }} }}
  text {{ font-family: -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif; }}
  .lbl {{ fill: #8fa3b8; font-size: 13px; }}
  .big {{ font-size: 34px; font-weight: 700; }}
  .unit {{ fill: #8fa3b8; font-size: 13px; }}
  .heart {{ animation: beat .77s ease-in-out infinite; transform-origin: 856px 92px; }}
  @keyframes beat {{ 0%,100% {{ transform: scale(1); }} 15% {{ transform: scale(1.25); }} 30% {{ transform: scale(1); }} }}
  .alarm {{ animation: blink 1.2s steps(2, start) infinite; }}
  @keyframes blink {{ to {{ visibility: hidden; }} }}
</style>
<rect class="bg" width="{W}" height="{H}" rx="14"/>
<g class="grid">{''.join(grid)}</g>
<text class="lbl" x="30" y="34">MIT-BIH record 100 · normal sinus rhythm</text>
<path class="ecg nsr" pathLength="1000" d="{nsr}"/>
<text class="lbl" x="30" y="164">MIT-BIH record 201 · atrial fibrillation</text>
<path class="ecg afib" pathLength="1000" d="{afib}"/>
<g>
  <path class="heart" fill="#3ef08a" d="M856 104 l-13 -13 a7.5 7.5 0 0 1 13 -9 a7.5 7.5 0 0 1 13 9 z"/>
  <text class="big" x="818" y="146" fill="#3ef08a">78</text><text class="unit" x="866" y="146">bpm</text>
  <text class="lbl" x="818" y="166" font-size="11">no alarm</text>
  <text class="big" x="818" y="232" fill="#ffb547">84</text><text class="unit" x="866" y="232">bpm</text>
  <text class="alarm" x="818" y="254" fill="#ffb547" font-size="12" font-weight="700">! IRREGULAR</text>
</g>
<text class="lbl" x="30" y="286" font-size="11">Fragments of the course dataset (Pławiak, CC BY 4.0) replayed at 360 Hz; rates and alarm measured on the board.</text>
</svg>
"""


def data_paths():
    return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 380" width="960" height="380" role="img"
 aria-label="Data paths: every sample over USB to the Raspberry Pi, 6-byte summaries over LoRaWAN through The Things Network, thresholds back by downlink">
<style>
  text { font-family: -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif; }
  .box { fill: #ffffff; stroke: #94a3b8; stroke-width: 1.5; }
  .edge { fill: #eef6ff; stroke: #0369a1; stroke-width: 2; }
  .pi { fill: #f8fafc; stroke: #64748b; stroke-width: 1.5; stroke-dasharray: 6 4; }
  .ttn { fill: #fff7ed; stroke: #c2410c; stroke-width: 1.5; }
  .t { font-size: 15px; font-weight: 700; fill: #1f2937; }
  .s { font-size: 12px; fill: #475569; }
  .usb { fill: none; stroke: #16a34a; stroke-width: 3; }
  .lora { fill: none; stroke: #ea580c; stroke-width: 3; }
  .down { fill: none; stroke: #2563eb; stroke-width: 2; stroke-dasharray: 7 5; }
  .tag { font-size: 12px; font-weight: 700; }
</style>
<rect width="960" height="380" rx="14" fill="#ffffff"/>

<rect class="box" x="20" y="140" width="150" height="80" rx="10"/>
<text class="t" x="95" y="172" text-anchor="middle">PicoECG-Sim</text>
<text class="s" x="95" y="192" text-anchor="middle">CSV replay, 360 Hz</text>
<text class="s" x="95" y="208" text-anchor="middle">analog 0–3 V</text>

<rect class="edge" x="230" y="115" width="190" height="130" rx="10"/>
<text class="t" x="325" y="142" text-anchor="middle">The Things Uno</text>
<text class="s" x="325" y="164" text-anchor="middle">sampling 360 Hz</text>
<text class="s" x="325" y="182" text-anchor="middle">R-peak detection</text>
<text class="s" x="325" y="200" text-anchor="middle">heart rate + alarm rules</text>
<text class="s" x="325" y="226" text-anchor="middle" font-weight="700" fill="#0369a1">edge analysis</text>

<rect class="pi" x="600" y="20" width="340" height="340" rx="12"/>
<text class="t" x="770" y="46" text-anchor="middle">Raspberry Pi 2</text>
<rect class="box" x="625" y="62" width="290" height="96" rx="10"/>
<text class="t" x="770" y="88" text-anchor="middle">Local interface  /ui</text>
<text class="s" x="770" y="110" text-anchor="middle">bridge → InfluxDB (7 days) + MQTT</text>
<text class="s" x="770" y="128" text-anchor="middle">live ECG · raw values · history · RSSI/SNR</text>
<rect class="box" x="625" y="236" width="290" height="104" rx="10"/>
<text class="t" x="770" y="262" text-anchor="middle">Remote interface</text>
<text class="s" x="770" y="284" text-anchor="middle">dashboard tab + physician app /holter/app/</text>
<text class="s" x="770" y="302" text-anchor="middle">heart rate · history · RSSI/SNR</text>
<text class="s" x="770" y="320" text-anchor="middle">alarm journal · remote thresholds</text>

<rect class="ttn" x="410" y="300" width="150" height="60" rx="10"/>
<text class="t" x="485" y="326" text-anchor="middle">The Things</text>
<text class="t" x="485" y="344" text-anchor="middle">Network</text>

<path id="pSim" class="usb" d="M170 180 L230 180"/>
<path id="pUsb" class="usb" d="M420 150 C 500 150, 540 110, 625 110"/>
<path id="pLora" class="lora" d="M370 245 C 370 290, 380 318, 410 318"/>
<path id="pMqtt" class="lora" d="M560 318 C 590 312, 600 300, 625 296"/>
<path id="pDown1" class="down" d="M625 326 C 600 340, 585 345, 560 345"/>
<path id="pDown2" class="down" d="M410 345 C 330 345, 280 320, 280 245"/>

<text class="tag" x="450" y="104" fill="#16a34a">USB · every sample</text>
<text class="tag" x="388" y="266" fill="#ea580c">LoRaWAN uplink · 6 bytes</text>
<text class="s" x="388" y="282">every 60 s + on alarm change</text>
<text class="tag" x="40" y="312" fill="#2563eb">downlink [low, high]</text>
<text class="s" x="40" y="328">applied after an uplink (class A),</text>
<text class="s" x="40" y="344">echoed in the next one</text>

<g fill="#16a34a">
  <circle r="3"><animateMotion dur="0.6s" repeatCount="indefinite"><mpath href="#pSim"/></animateMotion></circle>
  <circle r="3"><animateMotion dur="0.6s" begin="0.3s" repeatCount="indefinite"><mpath href="#pSim"/></animateMotion></circle>
  <circle r="3.5"><animateMotion dur="1.2s" repeatCount="indefinite"><mpath href="#pUsb"/></animateMotion></circle>
  <circle r="3.5"><animateMotion dur="1.2s" begin="0.2s" repeatCount="indefinite"><mpath href="#pUsb"/></animateMotion></circle>
  <circle r="3.5"><animateMotion dur="1.2s" begin="0.4s" repeatCount="indefinite"><mpath href="#pUsb"/></animateMotion></circle>
  <circle r="3.5"><animateMotion dur="1.2s" begin="0.6s" repeatCount="indefinite"><mpath href="#pUsb"/></animateMotion></circle>
  <circle r="3.5"><animateMotion dur="1.2s" begin="0.8s" repeatCount="indefinite"><mpath href="#pUsb"/></animateMotion></circle>
  <circle r="3.5"><animateMotion dur="1.2s" begin="1.0s" repeatCount="indefinite"><mpath href="#pUsb"/></animateMotion></circle>
</g>
<g>
  <rect x="-9" y="-6" width="18" height="12" rx="3" fill="#ea580c">
    <animateMotion dur="6s" keyTimes="0;0.35;1" keyPoints="0;1;1" calcMode="linear" repeatCount="indefinite"><mpath href="#pLora"/></animateMotion>
    <animate attributeName="opacity" dur="6s" values="1;1;0;0" keyTimes="0;0.35;0.36;1" repeatCount="indefinite"/>
  </rect>
  <rect x="-9" y="-6" width="18" height="12" rx="3" fill="#ea580c">
    <animateMotion dur="6s" keyTimes="0;0.35;0.55;1" keyPoints="0;0;1;1" calcMode="linear" repeatCount="indefinite"><mpath href="#pMqtt"/></animateMotion>
    <animate attributeName="opacity" dur="6s" values="0;0;1;1;0;0" keyTimes="0;0.35;0.36;0.55;0.56;1" repeatCount="indefinite"/>
  </rect>
  <circle r="5" fill="#2563eb">
    <animateMotion dur="6s" keyTimes="0;0.6;0.75;1" keyPoints="0;0;1;1" calcMode="linear" repeatCount="indefinite"><mpath href="#pDown1"/></animateMotion>
    <animate attributeName="opacity" dur="6s" values="0;1;1;0;0" keyTimes="0;0.6;0.75;0.76;1" repeatCount="indefinite"/>
  </circle>
  <circle r="5" fill="#2563eb">
    <animateMotion dur="6s" keyTimes="0;0.78;0.98;1" keyPoints="0;0;1;1" calcMode="linear" repeatCount="indefinite"><mpath href="#pDown2"/></animateMotion>
    <animate attributeName="opacity" dur="6s" values="0;0;1;1;0" keyTimes="0;0.77;0.78;0.98;1" repeatCount="indefinite"/>
  </circle>
</g>
</svg>
"""


if __name__ == "__main__":
    (HERE / "hero-ecg.svg").write_text(hero(), encoding="utf-8")
    (HERE / "data-paths.svg").write_text(data_paths(), encoding="utf-8")
    print("written:", HERE / "hero-ecg.svg", HERE / "data-paths.svg")
