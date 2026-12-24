// Minimal SVG time-series charts for the Holter physician app (no external library).
// timeChart(el, opts) draws lines, an optional min-max band, threshold lines and shaded
// alarm periods. Lines are broken where data is missing (gap > opts.gapMs), so a gap in
// the LoRa reception is visible instead of being interpolated.
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const TZ = 'Europe/Paris';
  const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
  const STEPS = [MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY];
  const fmtTime = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  const fmtDay = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' });

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }
  function text(parent, x, y, s, attrs) {
    const t = el('text', Object.assign({ x, y }, attrs || {}), parent);
    t.textContent = s;
    return t;
  }
  // Paris offset at t, so ticks fall on local round hours
  function tzOffset(t) {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric',
      day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(t));
    const g = k => Number(p.find(x => x.type === k).value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(t / 1000) * 1000;
  }
  function niceY(lo, hi) {
    const span = Math.max(1, hi - lo);
    const raw = span / 5;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw);
    return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step };
  }

  function timeChart(container, opts) {
    container.textContent = '';
    const W = Math.max(320, container.clientWidth || 600);
    const H = Math.max(160, container.clientHeight || 260);
    const m = { l: 44, r: 12, t: 22, b: 26 };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' }, container);
    const t0 = opts.start, t1 = opts.end;
    const x = t => m.l + (t - t0) / (t1 - t0) * (W - m.l - m.r);

    const vals = [];
    for (const s of opts.series || []) for (const p of s.points) if (p[1] != null) vals.push(p[1]);
    if (opts.band) for (const p of opts.band) { if (p[1] != null) vals.push(p[1]); if (p[2] != null) vals.push(p[2]); }
    for (const h of opts.hlines || []) vals.push(h.y);
    if (!vals.length) {
      text(svg, W / 2, H / 2, opts.empty || 'No data in this period', { 'text-anchor': 'middle', class: 'nodata' });
      return;
    }
    const ny = niceY(opts.yMin != null ? Math.min(opts.yMin, ...vals) : Math.min(...vals),
      opts.yMax != null ? Math.max(opts.yMax, ...vals) : Math.max(...vals));
    const y = v => H - m.b - (v - ny.lo) / (ny.hi - ny.lo) * (H - m.t - m.b);

    // shaded alarm periods (under everything)
    const shades = el('g', {}, svg);
    for (const s of opts.shades || []) {
      const a = Math.max(t0, s.start), b = Math.min(t1, s.end == null ? t1 : s.end);
      if (b <= a) continue;
      el('rect', { x: x(a), y: m.t, width: Math.max(2, x(b) - x(a)), height: H - m.t - m.b, class: `shade ${s.cls}` }, shades)
        .appendChild(Object.assign(document.createElementNS(NS, 'title'), { textContent: s.label || '' }));
    }

    // grid and axes
    const grid = el('g', { class: 'grid' }, svg);
    const axis = el('g', { class: 'axis' }, svg);
    for (let v = ny.lo; v <= ny.hi + 1e-9; v += ny.step) {
      el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }, grid);
      text(axis, m.l - 6, y(v) + 4, String(Math.round(v * 10) / 10), { 'text-anchor': 'end' });
    }
    const span = t1 - t0;
    const step = STEPS.find(s => span / s <= Math.max(3, Math.floor((W - m.l - m.r) / 90))) || 7 * DAY;
    const off = tzOffset(t0);
    for (let t = Math.ceil((t0 + off) / step) * step - off; t <= t1; t += step) {
      el('line', { x1: x(t), x2: x(t), y1: m.t, y2: H - m.b }, grid);
      const local = new Date(t);
      const lab = step >= DAY || (fmtTime.format(local) === '00:00' && span > HOUR * 12) ? fmtDay.format(local) : fmtTime.format(local);
      text(axis, x(t), H - 8, lab, { 'text-anchor': 'middle' });
    }
    if (opts.yUnit) text(axis, 4, m.t - 8, opts.yUnit, {});

    // min-max band, broken at gaps
    const gapMs = opts.gapMs || Infinity;
    function segments(points) {
      const segs = [];
      let cur = [];
      for (const p of points) {
        if (p[1] == null) continue;
        if (cur.length && p[0] - cur[cur.length - 1][0] > gapMs) { segs.push(cur); cur = []; }
        cur.push(p);
      }
      if (cur.length) segs.push(cur);
      return segs;
    }
    if (opts.band) {
      for (const seg of segments(opts.band.filter(p => p[1] != null && p[2] != null))) {
        const top = seg.map(p => `${x(p[0])},${y(p[2])}`);
        const bot = seg.slice().reverse().map(p => `${x(p[0])},${y(p[1])}`);
        el('polygon', { points: top.concat(bot).join(' '), class: 'band' }, svg);
      }
    }
    // threshold lines
    for (const h of opts.hlines || []) {
      el('line', { x1: m.l, x2: W - m.r, y1: y(h.y), y2: y(h.y), class: 'th' }, svg);
      text(svg, W - m.r - 2, y(h.y) - 4, h.label, { 'text-anchor': 'end', class: 'th-label' });
    }
    // series
    const legend = el('g', { class: 'legend' }, svg);
    let lx = m.l + 4;
    for (const s of opts.series || []) {
      for (const seg of segments(s.points)) {
        if (seg.length === 1) el('circle', { cx: x(seg[0][0]), cy: y(seg[0][1]), r: 2.5, class: `line ${s.cls || ''}` }, svg);
        else el('polyline', { points: seg.map(p => `${x(p[0])},${y(p[1])}`).join(' '), class: `line ${s.cls || ''}` }, svg);
      }
      if (s.label && (opts.series.length > 1 || opts.legend)) {
        el('line', { x1: lx, x2: lx + 14, y1: m.t - 12, y2: m.t - 12, class: `line ${s.cls || ''}` }, legend);
        lx += 18 + text(legend, lx + 18, m.t - 8, s.label).getComputedTextLength() + 14;
      }
    }
  }

  window.HolterCharts = { timeChart };
})();
