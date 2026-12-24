// Holter Monitor, physician web app (docs/REMOTE_UI.md). Plain JS, no build step.
// Data comes from the Node-RED API under /holter/api; every value from the server is
// inserted with textContent, never as HTML.
(function () {
  'use strict';
  const API = '/holter/api';
  const TZ = 'Europe/Paris';
  const POLL_MS = 10000;
  const $ = sel => document.querySelector(sel);

  const ALARM = {
    signal_lost: { label: 'Signal lost', cls: 'technical', mark: 'TECHNICAL' },
    asystole: { label: 'Asystole', cls: 'high', mark: '!!!' },
    alarm_high: { label: 'High heart rate', cls: 'medium', mark: '!!' },
    alarm_low: { label: 'Low heart rate', cls: 'medium', mark: '!!' },
    pause: { label: 'Pause (RR ≥ 2 s)', cls: 'medium', mark: '!!' },
    irregular: { label: 'Irregular rhythm', cls: 'low', mark: '!' },
  };
  const CONN = {
    online: { label: 'Online', icon: '●' }, late: { label: 'Data late', icon: '◐' },
    offline: { label: 'Offline', icon: '○' }, never: { label: 'No data yet', icon: '○' },
  };

  // ---------------------------------------------------------------- formatting
  const fDateTime = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short',
    hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const fTime = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const fZone = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, timeZoneName: 'short' });
  const zone = t => (fZone.formatToParts(new Date(t)).find(p => p.type === 'timeZoneName') || {}).value || '';
  const dt = t => (t == null ? '—' : fDateTime.format(new Date(t)));
  function ago(s) {
    if (s == null) return '';
    if (s < 90) return `${s} s ago`;
    if (s < 5400) return `${Math.round(s / 60)} min ago`;
    if (s < 172800) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} days ago`;
  }
  function duration(ms) {
    if (ms == null) return '—';
    const s = Math.round(ms / 1000);
    if (s < 120) return `${s} s`;
    if (s < 7200) return `${Math.round(s / 60)} min`;
    return `${(s / 3600).toFixed(1)} h`;
  }
  function node(tag, attrs, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c != null) e.append(c instanceof Node ? c : String(c));
    return e;
  }
  function badge(key) {
    const a = ALARM[key] || { label: key, cls: 'technical', mark: '' };
    return node('span', { class: `badge ${a.cls}` }, `${a.mark} ${a.label}`);
  }

  // ---------------------------------------------------------------- per-viewer conveniences
  function remembered(key, fallback) {
    try { return localStorage.getItem(`holter.${key}`) || fallback; } catch (e) { return fallback; }
  }
  function remember(key, value) {
    try { localStorage.setItem(`holter.${key}`, value); } catch (e) { /* storage unavailable */ }
  }

  // ---------------------------------------------------------------- API
  async function api(method, path, body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(API + path, opts);
    let data = null;
    try { data = await r.json(); } catch (e) { /* not JSON */ }
    if (!r.ok) throw new Error((data && data.error) || `HTTP ${r.status}`);
    return data;
  }
  let toastTimer;
  function toast(text, isError) {
    const t = $('#toast');
    t.textContent = text;
    t.className = 'toast' + (isError ? ' error' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, isError ? 7000 : 3500);
  }

  // ---------------------------------------------------------------- state
  const state = { status: null, patients: [], episodes: [], view: 'overview', lastSeriesKey: '' };
  const currentPid = () => (state.status && state.status.session ? state.status.session.patient_id : 'unassigned');

  // ---------------------------------------------------------------- banner and clock
  function renderClock() {
    const now = Date.now();
    $('#clock').textContent = `${fTime.format(new Date(now))} ${zone(now)}`;
    renderConnectivity();
  }
  function connState() {
    const s = state.status;
    if (!s || !s.last) return { state: 'never', age: null };
    const age = Math.round((Date.now() - s.last.time) / 1000);
    return { state: age <= s.limits.stale_s ? 'online' : age <= s.limits.offline_s ? 'late' : 'offline', age };
  }
  function renderConnectivity() {
    const c = connState();
    const chip = $('#conn');
    chip.className = `chip ${c.state}`;
    chip.textContent = `${CONN[c.state].icon} ${CONN[c.state].label}${c.age != null ? ` · last uplink ${ago(c.age)}` : ''}`;
    const stale = c.state !== 'online';
    $('#ov-bpm').parentElement.classList.toggle('stale', stale);
  }
  function renderBanner() {
    const s = state.status;
    const bp = $('#banner-patient');
    bp.textContent = '';
    if (s.session) {
      const p = s.patient || {};
      bp.append(node('span', {}, `${s.session.patient_id} `),
        node('span', { class: 'muted' }, [p.birth_year ? `born ${p.birth_year}` : '', p.sex || '', p.reason || '']
          .filter(Boolean).join(' · ')),
        node('span', { class: 'muted small' }, `  — monitoring since ${dt(s.session.start)}`));
    } else {
      bp.append(node('span', {}, 'No monitoring session '),
        node('a', { href: '#/patients', class: 'small' }, 'start one from Patients'));
    }
    const ab = $('#alarm-banner');
    const c = connState();
    let cls = 'ok', text = 'No active alarm';
    if (s.last) {
      const a = s.last.alarm;
      if (a.level !== 'normal') { cls = a.level; text = a.text; }
    } else {
      cls = 'stale'; text = 'No data received from the device yet';
    }
    if (c.state === 'offline') { cls = cls === 'ok' ? 'stale' : cls; text = `Device offline: last data ${ago(c.age)}. ${cls === 'stale' ? '' : 'Last known: ' + text}`; }
    ab.className = `alarm-banner ${cls}${s.unacknowledged ? ' unack' : ''}`;
    ab.textContent = text + (s.unacknowledged ? `  ·  ${s.unacknowledged} unacknowledged` : '');
    const n = $('#nav-unack');
    n.hidden = !s.unacknowledged;
    n.textContent = s.unacknowledged || '';
  }

  // ---------------------------------------------------------------- overview
  function renderOverview() {
    const s = state.status;
    const L = s.last;
    $('#ov-bpm').textContent = L ? (L.bpm_avg || '—') : '—';
    $('#ov-bpm-range').textContent = L ? `min ${L.bpm_min} · max ${L.bpm_max} over the last uplink period` : 'No data';
    $('#ov-bpm-time').textContent = L ? `received ${dt(L.time)} ${zone(L.time)}${L.event ? ' (event uplink)' : ''}` : '';
    const list = $('#ov-alarms');
    list.textContent = '';
    if (L && L.alarm.items.length) for (const i of L.alarm.items) list.append(node('li', {}, badge(i.key)));
    else list.append(node('li', {}, node('span', { class: 'badge ok' }, 'None')));
    const link = $('#ov-unack-link');
    link.textContent = s.unacknowledged ? `${s.unacknowledged} episode(s) to acknowledge →` : '';
    $('#ov-th').textContent = L ? `${L.th_low} – ${L.th_high} bpm` : '—';
    const p = s.thresholds.pending;
    $('#ov-th-pending').textContent = p ? `Pending: ${p.lo} – ${p.hi} bpm, sent ${dt(p.at)} by ${p.by || '?'}; waiting for the device echo.` : '';
    $('#ov-th-quota').textContent = `${s.thresholds.downlinks_today} of 10 downlinks used today (TTN fair use)`;
    $('#ov-rssi').textContent = L && L.rssi != null ? `${L.rssi} dBm` : '—';
    $('#ov-snr').textContent = L && L.snr != null ? `${L.snr} dB` : '—';
    $('#ov-sf').textContent = L && L.sf ? `SF${L.sf}` : '—';
    $('#ov-fcnt').textContent = L ? L.f_cnt : '—';
  }

  function shadesFrom(episodes) {
    return episodes.map(e => ({ start: e.start, end: e.end, cls: (ALARM[e.type] || {}).cls || 'technical',
      label: `${(ALARM[e.type] || {}).label || e.type}: ${dt(e.start)} – ${e.end ? dt(e.end) : 'ongoing'}` }));
  }
  function pointsOf(series) {
    // bpm 0 means no beat detected (signal lost / asystole): not plotted as a heart rate
    const pts = series.points.filter(p => p.bpm_avg > 0);
    return {
      line: pts.map(p => [p.time, Math.round(p.bpm_avg)]),
      band: pts.map(p => [p.time, p.bpm_min, p.bpm_max]),
    };
  }
  async function loadOverviewChart(force) {
    const s = state.status;
    const key = `${currentPid()}|${s.last ? s.last.time : 0}`;
    if (!force && key === state.lastSeriesKey) return;
    state.lastSeriesKey = key;
    const end = Date.now(), start = end - 6 * 3600e3;
    const q = new URLSearchParams({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });
    if (s.session) q.set('patient', s.session.patient_id);
    try {
      const [series, ep] = await Promise.all([api('GET', `/series?${q}`), api('GET', `/episodes?patient=${currentPid()}`)]);
      state.episodes = ep.episodes;
      const p = pointsOf(series);
      const L = s.last;
      HolterCharts.timeChart($('#ov-chart'), {
        start, end, yMin: 40, yMax: 130, yUnit: 'bpm', gapMs: 3.5 * 60e3,
        series: [{ points: p.line, label: 'mean' }], band: p.band,
        hlines: L ? [{ y: L.th_low, label: `low ${L.th_low}` }, { y: L.th_high, label: `high ${L.th_high}` }] : [],
        shades: shadesFrom(state.episodes),
      });
    } catch (e) { toast(`Chart: ${e.message}`, true); }
  }

  // ---------------------------------------------------------------- events
  async function loadEvents() {
    const pid = currentPid();
    try {
      const ep = await api('GET', `/episodes?patient=${pid}`);
      state.episodes = ep.episodes;
      renderEvents();
    } catch (e) { toast(`Events: ${e.message}`, true); }
    const notesCard = $('#notes-card');
    notesCard.hidden = pid === 'unassigned';
    if (pid !== 'unassigned') {
      try {
        const n = await api('GET', `/notes?patient=${pid}`);
        const ul = $('#notes-list');
        ul.textContent = '';
        for (const x of n.notes) {
          ul.append(node('li', {}, node('div', { class: 'meta' }, `${dt(x.time)} · ${x.by}`), node('div', {}, x.text)));
        }
        if (!n.notes.length) ul.append(node('li', { class: 'muted' }, 'No note yet.'));
      } catch (e) { toast(`Notes: ${e.message}`, true); }
    }
  }
  function renderEvents() {
    const only = $('#ev-unack-only').checked;
    const rows = state.episodes.filter(e => !only || !e.ack);
    const tb = $('#ev-table tbody');
    tb.textContent = '';
    for (const e of rows) {
      const ackCell = e.ack
        ? node('td', {}, `${e.ack.by}, ${dt(e.ack.time)}`, e.ack.comment ? node('div', { class: 'muted small' }, e.ack.comment) : null)
        : node('td', {}, node('button', { class: 'btn small primary', type: 'button', onclick: () => openAck(e) }, 'Acknowledge…'));
      tb.append(node('tr', { class: e.ack ? '' : 'unack' },
        node('td', {}, badge(e.type)),
        node('td', {}, dt(e.start)),
        node('td', {}, e.end ? dt(e.end) : node('strong', {}, 'ongoing')),
        node('td', {}, duration((e.end || Date.now()) - e.start)),
        node('td', {}, `${e.bpm_start ?? '—'} → ${e.end ? e.bpm_end ?? '—' : '…'}`),
        ackCell));
    }
    $('#ev-empty').hidden = rows.length > 0;
  }

  // ---------------------------------------------------------------- dialogs
  function setupDialog(id) {
    const d = $(id);
    d.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => d.close()));
    return d;
  }
  function showError(sel, msg) {
    const e = $(sel);
    e.textContent = msg || '';
    e.hidden = !msg;
  }
  function fillInitials(sel) {
    $(sel).value = remembered('initials', '');
  }
  function takeInitials(sel) {
    const v = $(sel).value.trim().toUpperCase();
    remember('initials', v);
    return v;
  }

  let ackTarget = null;
  function openAck(e) {
    ackTarget = e;
    $('#ack-what').textContent = `${(ALARM[e.type] || {}).label || e.type}, started ${dt(e.start)}` +
      (e.end ? `, ended ${dt(e.end)}` : ' (still active)');
    $('#ack-comment').value = '';
    fillInitials('#ack-by');
    showError('#ack-error');
    $('#dlg-ack').showModal();
  }
  async function submitAck(ev) {
    ev.preventDefault();
    try {
      await api('POST', '/ack', { episode_id: ackTarget.id, patient_id: currentPid(), by: takeInitials('#ack-by'),
        comment: $('#ack-comment').value });
      $('#dlg-ack').close();
      toast('Alarm acknowledged');
      await refreshStatus();
      await loadEvents();
    } catch (e) { showError('#ack-error', e.message); }
  }

  function openThresholds() {
    const L = state.status.last;
    $('#th-low').value = L ? L.th_low : 50;
    $('#th-high').value = L ? L.th_high : 120;
    $('#th-reason').value = '';
    fillInitials('#th-by');
    showError('#th-error');
    updateThConfirm();
    $('#dlg-th').showModal();
  }
  function updateThConfirm() {
    const L = state.status && state.status.last;
    const lo = Number($('#th-low').value), hi = Number($('#th-high').value);
    const now = L ? `${L.th_low} – ${L.th_high}` : 'unknown';
    const valid = lo >= 20 && hi <= 250 && lo < hi;
    $('#th-confirm').textContent = valid ? `Current ${now} bpm  →  new ${lo} – ${hi} bpm` : 'Need 20 ≤ low < high ≤ 250';
    $('#th-submit').disabled = !valid;
  }
  async function submitThresholds(ev) {
    ev.preventDefault();
    try {
      await api('POST', '/thresholds', { low: Number($('#th-low').value), high: Number($('#th-high').value),
        reason: $('#th-reason').value, by: takeInitials('#th-by') });
      $('#dlg-th').close();
      toast('Thresholds sent; waiting for the device to confirm');
      await refreshStatus();
    } catch (e) { showError('#th-error', e.message); }
  }

  // generic confirmation, optionally asking to type a value
  let confirmAction = null;
  function confirmDialog(title, text, expected, action) {
    $('#dlg-confirm-title').textContent = title;
    $('#cf-text').textContent = text;
    $('#cf-type-label').hidden = !expected;
    $('#cf-expected').textContent = expected || '';
    $('#cf-type').value = '';
    $('#cf-type').required = !!expected;
    fillInitials('#cf-by');
    showError('#cf-error');
    confirmAction = action;
    $('#dlg-confirm').showModal();
  }
  async function submitConfirm(ev) {
    ev.preventDefault();
    const expected = $('#cf-expected').textContent;
    if (expected && $('#cf-type').value.trim() !== expected) return showError('#cf-error', `Type ${expected} to confirm`);
    try {
      await confirmAction(takeInitials('#cf-by'), $('#cf-type').value.trim());
      $('#dlg-confirm').close();
    } catch (e) { showError('#cf-error', e.message); }
  }

  // ---------------------------------------------------------------- patients
  let editing = null;
  async function loadPatients() {
    try {
      const r = await api('GET', '/patients');
      state.patients = r.patients;
      renderPatients(r.session);
      fillPatientSelect();
    } catch (e) { toast(`Patients: ${e.message}`, true); }
  }
  function renderPatients(session) {
    const tb = $('#pt-table tbody');
    tb.textContent = '';
    for (const p of state.patients) {
      const active = session && session.patient_id === p.patient_id;
      const actions = node('td', {},
        node('button', { class: 'btn small', type: 'button', onclick: () => openPatient(p) }, 'Edit'), ' ',
        active
          ? node('button', { class: 'btn small', type: 'button', onclick: () => confirmDialog('End monitoring',
            `End the monitoring session of ${p.patient_id}? Open alarm episodes are closed.`, null,
            async by => { await api('POST', '/session', { action: 'end', by }); toast('Session ended'); await refreshAll(); }) }, 'End monitoring')
          : node('button', { class: 'btn small primary', type: 'button', onclick: () => confirmDialog('Start monitoring',
            `Assign the holter to ${p.patient_id}?` + (session ? ` This ends the session of ${session.patient_id}.` : ''), null,
            async by => { await api('POST', '/session', { action: 'start', patient_id: p.patient_id, by }); toast(`Monitoring ${p.patient_id}`); await refreshAll(); }) }, 'Start monitoring'),
        ' ',
        active ? null : node('button', { class: 'btn small danger', type: 'button', onclick: () => confirmDialog('Delete patient',
          `Delete ${p.patient_id} and all of their recorded data (uplinks, alarms, notes)? This cannot be undone.`, p.patient_id,
          async by => { await api('DELETE', `/patients/${p.patient_id}`, { by, confirm: p.patient_id }); toast(`${p.patient_id} deleted`); await refreshAll(); }) }, 'Delete'));
      tb.append(node('tr', {},
        node('th', { scope: 'row' }, p.patient_id),
        node('td', {}, p.birth_year), node('td', {}, p.sex),
        node('td', {}, p.reason, p.treatment ? node('div', { class: 'muted small' }, p.treatment) : null),
        node('td', {}, p.physician || '—'),
        node('td', {}, active ? node('span', { class: 'badge ok' }, `active since ${dt(session.start)}`) : '—'),
        actions));
    }
    $('#pt-empty').hidden = state.patients.length > 0;
  }
  function openPatient(p) {
    editing = p || null;
    $('#dlg-patient-title').textContent = p ? `Patient ${p.patient_id}` : 'New patient';
    $('#pt-year').value = p ? p.birth_year : '';
    $('#pt-year').max = new Date().getFullYear();
    $('#pt-sex').value = p ? p.sex : '';
    $('#pt-reason').value = p ? p.reason : '';
    $('#pt-treatment').value = p ? p.treatment || '' : '';
    $('#pt-physician').value = p ? p.physician || '' : '';
    fillInitials('#pt-by');
    showError('#pt-error');
    $('#dlg-patient').showModal();
  }
  async function submitPatient(ev) {
    ev.preventDefault();
    const body = {
      birth_year: Number($('#pt-year').value), sex: $('#pt-sex').value, reason: $('#pt-reason').value,
      treatment: $('#pt-treatment').value, physician: $('#pt-physician').value, by: takeInitials('#pt-by'),
    };
    if (editing) body.patient_id = editing.patient_id;
    try {
      const r = await api('POST', '/patients', body);
      $('#dlg-patient').close();
      toast(`${r.patient.patient_id} saved`);
      await refreshAll();
    } catch (e) { showError('#pt-error', e.message); }
  }

  // ---------------------------------------------------------------- review
  function toLocalInput(t) {
    const d = new Date(t - new Date(t).getTimezoneOffset() * 60e3);
    return d.toISOString().slice(0, 16);
  }
  function fillPatientSelect() {
    const sel = $('#rv-patient');
    const keep = sel.value || (state.status && state.status.session ? state.status.session.patient_id : '');
    sel.textContent = '';
    sel.append(node('option', { value: '' }, 'All data (any patient)'));
    for (const p of state.patients) sel.append(node('option', { value: p.patient_id }, `${p.patient_id} · ${p.reason}`));
    sel.value = state.patients.some(p => p.patient_id === keep) ? keep : '';
  }
  function setPreset(hours) {
    const end = Date.now();
    $('#rv-start').value = toLocalInput(end - hours * 3600e3);
    $('#rv-end').value = toLocalInput(end);
  }
  let reviewData = null;
  async function loadReview(ev) {
    if (ev) ev.preventDefault();
    showError('#rv-error');
    const pid = $('#rv-patient').value;
    const start = new Date($('#rv-start').value).getTime();
    const end = new Date($('#rv-end').value).getTime();
    const q = new URLSearchParams({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });
    if (pid) q.set('patient', pid);
    try {
      const [series, ep] = await Promise.all([api('GET', `/series?${q}`),
        pid ? api('GET', `/episodes?patient=${pid}`) : Promise.resolve({ episodes: [] })]);
      const episodes = ep.episodes.filter(e => e.start <= end && (e.end == null || e.end >= start));
      reviewData = { pid, start, end, series, episodes };
      renderReview();
    } catch (e) { showError('#rv-error', e.message); }
  }
  function summarize(d) {
    const pts = d.series.points;
    const beats = pts.filter(p => p.bpm_avg > 0);
    const received = pts.reduce((n, p) => n + (p.n != null ? p.n : 1), 0);
    const expected = Math.max(1, Math.floor((d.end - d.start) / (d.series.uplink_period_s * 1000)));
    const byType = {};
    for (const e of d.episodes) {
      const a = Math.max(d.start, e.start), b = Math.min(d.end, e.end == null ? Date.now() : e.end);
      const t = byType[e.type] || (byType[e.type] = { count: 0, ms: 0, unack: 0 });
      t.count++; t.ms += Math.max(0, b - a); if (!e.ack) t.unack++;
    }
    return {
      mean: beats.length ? Math.round(beats.reduce((s, p) => s + p.bpm_avg, 0) / beats.length) : null,
      min: beats.length ? Math.min(...beats.map(p => p.bpm_min)) : null,
      max: beats.length ? Math.max(...beats.map(p => p.bpm_max)) : null,
      coverage: Math.min(100, Math.round(100 * received / expected)), received, expected, byType,
    };
  }
  function renderReview() {
    const d = reviewData;
    const s = summarize(d);
    const tiles = $('#rv-tiles');
    tiles.textContent = '';
    const tile = (title, value, sub) => node('article', { class: 'card' }, node('h2', {}, title),
      node('div', { class: 'tile-value' }, value), sub ? node('p', { class: 'muted small' }, sub) : null);
    tiles.append(
      tile('Heart rate', s.mean != null ? `${s.mean} bpm` : '—', s.mean != null ? `min ${s.min} · max ${s.max}` : 'no beat detected'),
      tile('Data coverage', `${s.coverage} %`, `${s.received} of ${s.expected} expected uplinks`),
      tile('Alarm episodes', String(d.episodes.length),
        d.pid ? Object.entries(s.byType).map(([k, v]) => `${(ALARM[k] || {}).label || k}: ${v.count} (${duration(v.ms)})`).join(' · ') || 'none'
          : 'select a patient to see episodes'));
    const p = pointsOf(d.series);
    const gapMs = Math.max(3.5 * 60e3, (d.end - d.start) / 150);
    HolterCharts.timeChart($('#rv-chart-bpm'), { start: d.start, end: d.end, yMin: 40, yMax: 130, yUnit: 'bpm', gapMs,
      series: [{ points: p.line, label: 'mean' }], band: p.band, shades: shadesFrom(d.episodes) });
    HolterCharts.timeChart($('#rv-chart-link'), { start: d.start, end: d.end, yUnit: 'dBm / dB', gapMs, legend: true,
      series: [{ points: d.series.points.map(x => [x.time, x.rssi]), label: 'RSSI (dBm)' },
        { points: d.series.points.map(x => [x.time, x.snr]), label: 'SNR (dB)', cls: 'snr' }] });
    const ul = $('#rv-episodes');
    ul.textContent = '';
    for (const e of d.episodes) {
      ul.append(node('li', {}, badge(e.type), ` ${dt(e.start)} – ${e.end ? dt(e.end) : 'ongoing'} (${duration((e.end || Date.now()) - e.start)})`,
        e.ack ? node('span', { class: 'muted small' }, `  acknowledged by ${e.ack.by}${e.ack.comment ? ': ' + e.ack.comment : ''}`)
          : node('strong', { class: 'small' }, '  not acknowledged')));
    }
    if (!d.episodes.length) ul.append(node('li', { class: 'muted' }, d.pid ? 'No episode in this period.' : 'Select a patient to list episodes.'));
    $('#rv-csv').disabled = false;
  }
  function csvCell(v) {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function exportCsv() {
    const d = reviewData;
    if (!d) return;
    const rows = [['# Holter Monitor export'], ['# patient', d.pid || 'all'], ['# period_utc', new Date(d.start).toISOString(), new Date(d.end).toISOString()],
      [], ['time_utc', 'time_paris', 'bpm_avg', 'bpm_min', 'bpm_max', 'flags', 'rssi_dbm', 'snr_db']];
    for (const p of d.series.points) {
      rows.push([new Date(p.time).toISOString(), dt(p.time), p.bpm_avg != null ? Math.round(p.bpm_avg) : '', p.bpm_min, p.bpm_max,
        p.flags ?? '', p.rssi != null ? Math.round(p.rssi * 10) / 10 : '', p.snr != null ? Math.round(p.snr * 10) / 10 : '']);
    }
    rows.push([], ['episode_type', 'start_utc', 'end_utc', 'bpm_start', 'bpm_end', 'acknowledged_by', 'ack_comment']);
    for (const e of d.episodes) {
      rows.push([e.type, new Date(e.start).toISOString(), e.end ? new Date(e.end).toISOString() : '', e.bpm_start, e.bpm_end,
        e.ack ? e.ack.by : '', e.ack ? e.ack.comment : '']);
    }
    const blob = new Blob([rows.map(r => r.map(csvCell).join(',')).join('\n') + '\n'], { type: 'text/csv' });
    const a = node('a', { href: URL.createObjectURL(blob), download: `holter_${d.pid || 'all'}_${new Date(d.start).toISOString().slice(0, 10)}.csv` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------------------------------------------------------------- audit
  const ACTIONS = {
    patient_create: 'Patient created', patient_update: 'Patient updated', patient_delete: 'Patient deleted',
    session_start: 'Monitoring started', session_end: 'Monitoring ended', alarm_ack: 'Alarm acknowledged',
    note_add: 'Note added', thresholds_sent: 'Thresholds sent',
  };
  async function loadAudit() {
    try {
      const r = await api('GET', '/audit');
      const tb = $('#au-table tbody');
      tb.textContent = '';
      for (const a of r.audit) {
        tb.append(node('tr', {}, node('td', {}, dt(a.time)), node('td', {}, ACTIONS[a.action] || a.action),
          node('td', {}, a.by), node('td', {}, a.patient_id || '—'), node('td', {}, a.detail || '')));
      }
    } catch (e) { toast(`Audit: ${e.message}`, true); }
  }

  // ---------------------------------------------------------------- routing and refresh
  async function refreshStatus() {
    try {
      state.status = await api('GET', '/status');
      renderBanner();
      renderConnectivity();
      if (state.view === 'overview') { renderOverview(); loadOverviewChart(false); }
    } catch (e) {
      $('#conn').className = 'chip offline';
      $('#conn').textContent = `○ Server unreachable (${e.message})`;
    }
  }
  async function refreshAll() {
    await refreshStatus();
    await loadPatients();
    route(true);
  }
  function route(reload) {
    const view = (location.hash.match(/^#\/(\w+)/) || [])[1] || 'overview';
    const known = ['overview', 'events', 'review', 'patients', 'audit'];
    state.view = known.includes(view) ? view : 'overview';
    document.querySelectorAll('[data-view]').forEach(v => { v.hidden = v.dataset.view !== state.view; });
    document.querySelectorAll('[data-nav]').forEach(a => {
      if (a.dataset.nav === state.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (!state.status) return;
    if (state.view === 'overview') { renderOverview(); loadOverviewChart(true); }
    if (state.view === 'events') loadEvents();
    if (state.view === 'patients') loadPatients();
    if (state.view === 'audit') loadAudit();
    if (state.view === 'review' && reload !== true && !reviewData) loadReview();
  }

  function init() {
    setupDialog('#dlg-th'); setupDialog('#dlg-ack'); setupDialog('#dlg-patient'); setupDialog('#dlg-confirm');
    $('#btn-th').addEventListener('click', openThresholds);
    $('#th-low').addEventListener('input', updateThConfirm);
    $('#th-high').addEventListener('input', updateThConfirm);
    $('#th-form').addEventListener('submit', submitThresholds);
    $('#ack-form').addEventListener('submit', submitAck);
    $('#pt-form').addEventListener('submit', submitPatient);
    $('#cf-form').addEventListener('submit', submitConfirm);
    $('#btn-new-patient').addEventListener('click', () => openPatient(null));
    $('#ev-unack-only').addEventListener('change', renderEvents);
    $('#note-by').value = remembered('initials', '');
    $('#note-form').addEventListener('submit', async ev => {
      ev.preventDefault();
      try {
        await api('POST', '/notes', { patient_id: currentPid(), by: takeInitials('#note-by'), text: $('#note-text').value });
        $('#note-text').value = '';
        toast('Note added');
        loadEvents();
      } catch (e) { toast(e.message, true); }
    });
    $('#rv-form').addEventListener('submit', loadReview);
    document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => { setPreset(Number(b.dataset.preset)); loadReview(); }));
    $('#rv-csv').addEventListener('click', exportCsv);
    setPreset(24);
    window.addEventListener('hashchange', () => route(false));
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (state.view === 'overview') loadOverviewChart(true); if (state.view === 'review' && reviewData) renderReview(); }, 200);
    });
    renderClock();
    setInterval(renderClock, 1000);
    refreshAll();
    setInterval(refreshStatus, POLL_MS);
  }
  document.addEventListener('DOMContentLoaded', init);
})();
