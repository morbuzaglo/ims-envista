import * as C from './lib/core.js';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const PROXY = (window.IMS_CONFIG || {}).proxy;
const PALETTE = ['#1c6fd1', '#d9534f', '#2a9d5c', '#8e5bd0', '#c98a00', '#0f9fb5', '#b5446e', '#6b7a8c', '#4c8a2b', '#d2691e', '#3949ab', '#7b5e3b'];
const POINT_VARS = ['TD', 'RH', 'WS', 'WD', 'WSmax'];
const UNIT = { degC: '°C', 'm/sec': 'm/s', deg: '°', '%': '%', mm: 'mm', 'W/m^2': 'W/m²' };
const S = { stations: [], by: {}, mode: 'stations', sel: new Set(), point: null, vars: new Set(['TD', 'RH', 'WS', 'WD']), cache: new Map(), result: null, hoverT: null, charts: [], page: 0, q: '', contrib: [] };
const toast = (m, ms = 4500) => { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', ms); };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const unitOf = (name, st) => { const m = (st && st.monitors || []).find(x => x.name === name); const u = m && m.units; return UNIT[u] || u || ''; };
const anyUnit = name => { for (const st of S.stations) { const u = unitOf(name, st); if (u) return u; } return ''; };
const isMobile = () => matchMedia('(max-width:900px)').matches;

/* ---------------- stations ---------------- */
async function loadStations() {
  try {
    let j; try { j = JSON.parse(sessionStorage.getItem('ims.stations') || 'null'); } catch (_) { }
    if (!j || Date.now() - j.t > 3600e3) {
      const r = await fetch(PROXY + '/api/stations'); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
      j = { t: Date.now(), d: await r.json() }; try { sessionStorage.setItem('ims.stations', JSON.stringify(j)); } catch (_) { }
    }
    S.stations = j.d.filter(s => s.location && s.location.latitude != null).map(s => ({ id: s.stationId, name: s.name, lat: s.location.latitude, lon: s.location.longitude, active: !!s.active, timebase: s.timebase, monitors: s.monitors || [], region: s.regionId }));
    S.by = Object.fromEntries(S.stations.map(s => [s.id, s]));
    $('#net').textContent = `${S.stations.length} stations`;
  } catch (e) { $('#net').textContent = 'could not load stations: ' + e.message; toast('Could not load the station list (' + e.message + ').'); }
}

/* ---------------- time controls ---------------- */
function setRange(a, b) { $('#tFrom').value = C.toLocalInput(a); $('#tTo').value = C.toLocalInput(b); updateTzNote(); }
function range() { return [C.parseLocalInput($('#tFrom').value), C.parseLocalInput($('#tTo').value)]; }
function updateTzNote() {
  const [a, b] = range(); if (isNaN(a) || isNaN(b)) return;
  $('#tzNote').textContent = `Israel time · ${C.offsetLabel(a)}${C.offsetLabel(a) !== C.offsetLabel(b) ? ' → ' + C.offsetLabel(b) + ' (clock change inside range)' : ''}`;
}
function preset(p) {
  const now = Math.floor(Date.now() / 600000) * 600000, DAY = 86400000;
  if (p === '24h') setRange(now - DAY, now);
  else if (p === 'today') { const d = C.ilDate(now).split('-').map(Number); setRange(C.ilToEpoch(d[0], d[1], d[2]), now); }
  else if (p === 'yday') { const y = C.addDays(C.ilDate(now), -1).split('-').map(Number), t = C.ilDate(now).split('-').map(Number); setRange(C.ilToEpoch(...y), C.ilToEpoch(...t) - 600000); }
  else if (p === 'night') {
    let d = C.ilDate(now); if (C.ilParts(now).h < 5) d = C.addDays(d, -1);
    const e = d.split('-').map(Number), s = C.addDays(d, -1).split('-').map(Number);
    setRange(C.ilToEpoch(s[0], s[1], s[2], 20), C.ilToEpoch(e[0], e[1], e[2], 5));
  }
  clearResult();
}
function fillIntervals() {
  $('#interval').innerHTML = C.INTERVALS.map(i => `<option value="${i.id}">${i.label}</option>`).join('');
  $('#intervalHint').textContent = 'Coarser intervals: temperature, humidity, wind speed = mean · rain = sum · gust/max = maximum · min = minimum · wind direction = vector mean. IMS stamps close an interval; a bucket counts only if it lies fully inside the range and ≥ half its samples are valid.';
}

/* ---------------- variables ---------------- */
function availableVars() {
  if (S.mode === 'point') return POINT_VARS;
  const set = new Set(); for (const id of S.sel) for (const m of S.by[id].monitors) if (m.active !== false && m.name !== 'Time') set.add(m.name);
  const known = Object.keys(C.VARS).filter(k => set.has(k)), other = [...set].filter(k => !C.VARS[k]).sort();
  return set.size ? [...known, ...other] : ['TD', 'RH', 'WS', 'WD', 'WSmax', 'Rain'];
}
function renderVars() {
  const av = availableVars(); if (S.mode === 'point') { for (const v of [...S.vars]) if (!POINT_VARS.includes(v)) S.vars.delete(v); }
  $('#vars').innerHTML = av.map(v => `<label class="${S.vars.has(v) ? 'on' : 'off'}" title="${esc(v)}"><input type="checkbox" value="${v}" hidden>${esc(C.labelOf(v))} <small>${v}</small></label>`).join('');
  $$('#vars label').forEach(l => l.onclick = e => {
    e.preventDefault(); const v = l.querySelector('input').value;
    if (S.vars.has(v)) S.vars.delete(v); else S.vars.add(v);
    if (S.mode === 'point' && v === 'WD' && S.vars.has('WD')) S.vars.add('WS');
    if (S.mode === 'point' && v === 'WS' && !S.vars.has('WS')) S.vars.delete('WD');
    renderVars(); if (S.mode === 'point') refreshContrib();
  });
  $('#varHint').textContent = S.mode === 'point' ? 'Wind direction needs wind speed (vector components). Gust is interpolated separately from sustained wind.' : 'Variables a selected station does not measure are shown in Coverage as not configured.';
}

/* ---------------- map ---------------- */
let map, pointMarker, labelMarkers = [];
function initMap() {
  map = new maplibregl.Map({ container: 'map', center: [35.0, 31.45], zoom: 7, attributionControl: { compact: true },
    style: { version: 8, sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' } }, layers: [{ id: 'osm', type: 'raster', source: 'osm' }] } });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  map.on('load', () => {
    map.addSource('st', { type: 'geojson', data: stGeo() });
    map.addSource('links', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'links', type: 'line', source: 'links', paint: { 'line-color': '#e8731a', 'line-width': 2, 'line-dasharray': [2, 1.5] } });
    map.addLayer({ id: 'st', type: 'circle', source: 'st', paint: {
      'circle-radius': ['case', ['==', ['get', 'role'], 'sel'], 8, ['==', ['get', 'role'], 'contrib'], 9, ['==', ['get', 't10'], 1], 5, 3.5],
      'circle-color': ['case', ['==', ['get', 'role'], 'sel'], '#e8731a', ['==', ['get', 'role'], 'contrib'], '#e8731a', ['==', ['get', 'active'], 0], '#9aa5b1', ['==', ['get', 't10'], 1], '#1c4e80', '#6fa3d6'],
      'circle-stroke-color': '#fff', 'circle-stroke-width': 1.2, 'circle-opacity': ['case', ['==', ['get', 'active'], 0], .55, .95] } });
    map.on('click', e => {
      const f = map.queryRenderedFeatures(e.point, { layers: ['st'] })[0];
      if (f && (S.mode === 'stations' || selMode() === 'manual')) return toggleSel(f.properties.id);
      if (S.mode === 'point') setPoint(e.lngLat.lat, e.lngLat.lng);
    });
    map.on('mouseenter', 'st', () => map.getCanvas().style.cursor = 'pointer'); map.on('mouseleave', 'st', () => map.getCanvas().style.cursor = '');
    const pop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });
    map.on('mousemove', 'st', e => { const p = e.features[0].properties; pop.setLngLat(e.lngLat).setHTML(`<b>${esc(p.name)}</b> · ${p.id}<br>${p.active ? 'active' : 'inactive'} · ${p.tb}-min`).addTo(map); });
    map.on('mouseleave', 'st', () => pop.remove());
    drawMap();
  });
}
const stGeo = () => ({ type: 'FeatureCollection', features: S.stations.map(s => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
  properties: { id: s.id, name: s.name, active: s.active ? 1 : 0, t10: s.timebase === 10 && !/_1m$/i.test(s.name) ? 1 : 0, tb: s.timebase,
    role: S.mode === 'point' ? (S.contrib.some(c => c.id === s.id) ? 'contrib' : '') : (S.sel.has(s.id) ? 'sel' : '') } })) });
function drawMap() {
  if (!map || !map.getSource('st')) return;
  map.getSource('st').setData(stGeo());
  labelMarkers.forEach(m => m.remove()); labelMarkers = [];
  const links = [];
  if (S.mode === 'point' && S.point) {
    if (!pointMarker) pointMarker = new maplibregl.Marker({ color: '#c23a31' });
    pointMarker.setLngLat([S.point.lon, S.point.lat]).addTo(map);
    for (const c of S.contrib) {
      const st = S.by[c.id]; links.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[S.point.lon, S.point.lat], [st.lon, st.lat]] }, properties: {} });
      const el = document.createElement('div'); el.className = 'mk'; el.textContent = `${st.name} · ${c.dist.toFixed(1)} km · w ${(c.w * 100).toFixed(1)}%`;
      labelMarkers.push(new maplibregl.Marker({ element: el, offset: [0, -16] }).setLngLat([st.lon, st.lat]).addTo(map));
    }
  } else if (pointMarker) pointMarker.remove();
  map.getSource('links').setData({ type: 'FeatureCollection', features: links });
  $('#mapNote').textContent = S.mode === 'point' ? (S.point ? `${S.contrib.length} contributing station(s)` : 'Click the map to place a point') : `${S.sel.size} station(s) selected`;
}
function fitTo(pts) { if (!pts.length || !map) return; const b = new maplibregl.LngLatBounds(); pts.forEach(p => b.extend(p)); map.fitBounds(b, { padding: 70, maxZoom: 11, duration: 500 }); }

/* ---------------- station list / selection ---------------- */
const selMode = () => (document.querySelector('input[name=sm]:checked') || {}).value;
function renderList() {
  const q = $('#q').value.trim().toLowerCase(), act = $('#fActive').checked, only10 = $('#f10').checked;
  const rows = S.stations.filter(s => (!act || s.active) && (!only10 || (s.timebase === 10 && !/_1m$/i.test(s.name))) && (!q || s.name.toLowerCase().includes(q) || String(s.id) === q || String(s.id).startsWith(q)))
    .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 300);
  const chosen = S.mode === 'point' && selMode() !== 'manual' ? new Set(S.contrib.map(c => c.id)) : S.sel;
  $('#stList').innerHTML = rows.map(s => `<li data-id="${s.id}" class="${chosen.has(s.id) ? 'sel' : ''}"><span class="id">${s.id}</span><span class="nm">${esc(s.name)}</span><span class="tag ${s.active ? 'on' : 'off'}">${s.active ? 'active' : 'inactive'}</span><span class="tag">${s.timebase}m</span></li>`).join('') || '<li class="muted">No match</li>';
  $$('#stList li[data-id]').forEach(li => li.onclick = () => { if (S.mode === 'stations' || selMode() === 'manual') toggleSel(+li.dataset.id); else toast('Switch to “Manual” to choose stations yourself.'); });
  $('#selCount').textContent = S.mode === 'point' ? (selMode() === 'manual' ? `${S.sel.size} chosen` : `${S.contrib.length} auto-picked`) : `${S.sel.size} selected`;
}
function toggleSel(id) {
  id = +id; if (S.sel.has(id)) S.sel.delete(id); else S.sel.add(id);
  clearResult(); renderList(); if (S.mode === 'stations') { renderVars(); renderDetails(); drawMap(); } else refreshContrib();
}
function renderDetails() { /* selected-station facts live in the Coverage tab after loading; before loading show a hint */ }

/* ---------------- point mode ---------------- */
function setPoint(lat, lon) { S.point = { lat: +lat.toFixed(6), lon: +lon.toFixed(6) }; $('#coord').value = `${S.point.lat}, ${S.point.lon}`; clearResult(); refreshContrib(); }
function parseCoord(s) { const m = /(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/.exec(s); if (!m) return null; let a = +m[1], b = +m[2]; if (a > 60 && b < 60) [a, b] = [b, a]; return Math.abs(a) <= 90 && Math.abs(b) <= 180 ? { lat: a, lon: b } : null; }
function refreshContrib() {
  if (S.mode !== 'point') return;
  const need = [...new Set([...S.vars, ...(S.vars.has('WD') ? ['WS'] : [])])].filter(v => POINT_VARS.includes(v));
  let list = [];
  if (S.point) {
    const mode = selMode(), withD = s => ({ id: s.id, name: s.name, dist: C.distKm(S.point.lat, S.point.lon, s.lat, s.lon) });
    if (mode === 'manual') list = [...S.sel].map(id => withD(S.by[id])).sort((a, b) => a.dist - b.dist);
    else {
      const el = S.stations.filter(s => C.eligible(s, need)).map(withD).sort((a, b) => a.dist - b.dist);
      list = mode === 'auto' ? el.filter(c => c.dist <= 40).slice(0, 3) : el.slice(0, Math.max(1, +$('#nCount').value || 3));
    }
    const w = C.idwWeights(list.map(c => c.dist), +$('#power').value || 2); list.forEach((c, i) => c.w = w[i]);
  }
  S.contrib = list; renderList(); drawMap();
  if (S.point && list.length && !map._fitted) { fitTo([[S.point.lon, S.point.lat], ...list.map(c => [S.by[c.id].lon, S.by[c.id].lat])]); }
  if (S.point && !list.length && selMode() !== 'manual') toast('No eligible station within the limit for the selected variables.');
}

/* ---------------- fetching ---------------- */
async function fetchChunk(id, ch, log) {
  const key = `${id}|${ch.from}|${ch.to}`; if (S.cache.has(key)) { log.push({ id, ...ch, ok: true, attempts: 0, note: 'cached', status: 200 }); return S.cache.get(key); }
  const t0 = performance.now();
  try {
    const r = await fetch(`${PROXY}/api/data/${id}?from=${ch.from}&to=${ch.to}`);
    const att = +r.headers.get('X-Attempts') || 1;
    if (!r.ok) { const j = await r.json().catch(() => ({})); log.push({ id, ...ch, ok: false, attempts: att, status: r.status, error: j.error || ('HTTP ' + r.status), ms: Math.round(performance.now() - t0) }); return null; }
    let j; try { j = await r.json(); } catch (_) { log.push({ id, ...ch, ok: false, attempts: att, status: r.status, error: 'IMS returned an unreadable response', ms: Math.round(performance.now() - t0) }); return null; }
    const obs = C.parseData(j); S.cache.set(key, obs);
    log.push({ id, ...ch, ok: true, attempts: att, status: 200, empty: r.headers.get('X-Ims-Empty') === '1', ms: Math.round(performance.now() - t0) }); return obs;
  } catch (e) { log.push({ id, ...ch, ok: false, attempts: 0, status: 0, error: 'network error (' + e.message + ')', ms: Math.round(performance.now() - t0) }); return null; }
}
async function fetchAll(ids, chunks, progress) {
  const log = [], tasks = ids.flatMap(id => chunks.map(ch => ({ id, ch }))), out = Object.fromEntries(ids.map(id => [id, {}])); let done = 0, i = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < tasks.length) { const k = tasks[i++]; const obs = await fetchChunk(k.id, k.ch, log); if (obs) C.mergeObs(out[k.id], obs); progress(++done, tasks.length); }
  }));
  return { obs: out, log };
}

/* ---------------- run ---------------- */
function clearResult() { S.result = null; $('#exCsv').disabled = $('#exXlsx').disabled = true; $('#empty').style.display = ''; $$('.tab').forEach(t => t.innerHTML = ''); destroyCharts(); }
const fmtV = (v, d) => v === null || v === undefined ? '' : Number(v.toFixed ? v.toFixed(d) : v);
async function run() {
  const [start, end] = range(); const m = +$('#interval').value;
  if (isNaN(start) || isNaN(end) || end < start) return toast('Check the time range (the end must not be before the start).');
  if ((end - start) / 86400000 > 93) return toast('Please keep the range under about 3 months.');
  const vars = [...S.vars]; if (!vars.length) return toast('Select at least one variable.');
  let ids, need = vars;
  if (S.mode === 'stations') { if (!S.sel.size) return toast('Select at least one station (list or map).'); ids = [...S.sel]; }
  else {
    if (!S.point) return toast('Enter coordinates or click the map first.');
    refreshContrib(); if (!S.contrib.length) return toast('No contributing stations: pick Manual or loosen the selection.');
    if (S.contrib.length < Math.max(1, +$('#minSt').value || 1)) toast(`Only ${S.contrib.length} station(s) selected but the minimum is ${$('#minSt').value}: every estimate will be empty.`);
    ids = S.contrib.map(c => c.id); need = [...new Set([...vars, ...(vars.includes('WD') ? ['WS'] : [])])];
  }
  $('#run').disabled = true; $('#progress').hidden = false; clearResult();
  if (end > Date.now()) toast('The range reaches into the future: IMS has no data after now, so those times will show as missing.', 7000);
  const chunks = C.planChunks(start, end);
  try {
    const got = await fetchAll(ids, chunks, (d, n) => { $('#barfill').style.width = (100 * d / n) + '%'; $('#progTxt').textContent = `Downloading ${d}/${n} requests…`; });
    const ctx = { start, end, m, vars, need, ids, chunks, got, when: new Date() };
    S.result = S.mode === 'stations' ? buildStations(ctx) : buildPoint(ctx);
    S.page = 0; S.q = ''; renderResult();
    const failed = got.log.filter(x => !x.ok).length; $('#progTxt').textContent = failed ? `Done with ${failed} failed request(s) — see Coverage.` : 'Done.';
    if (failed) toast(`${failed} request(s) failed. See the Coverage tab.`);
  } catch (e) { console.error(e); toast('Something went wrong: ' + e.message); }
  $('#run').disabled = false;
}

/* ---------------- station observations ---------------- */
function buildStations(x) {
  const { start, end, m, vars, ids, got } = x, series = {}, cov = {}, rows = [];
  for (const id of ids) {
    const st = S.by[id], obs = got.obs[id], tb = st.timebase;
    const cfg = st.monitors.filter(q => q.active !== false).map(q => q.name);
    series[id] = C.aggregate(obs, vars, tb, m, start, end);
    cov[id] = C.coverage(obs, cfg, tb, start, end);
  }
  const key = new Map();
  for (const id of ids) for (const name of vars) for (const it of series[id][name] || []) { const k = it.t + '|' + id; let r = key.get(k); if (!r) key.set(k, r = { t: it.t, id, vals: {} }); r.vals[name] = it; }
  for (const r of [...key.values()].sort((a, b) => a.t - b.t || a.id - b.id)) {
    const st = S.by[r.id], row = { 'Time (Israel)': C.ilString(r.t), 'Time (UTC)': new Date(r.t).toISOString().slice(0, 16) + 'Z', 'Station ID': r.id, Station: st.name };
    for (const name of vars) { const it = r.vals[name], u = unitOf(name, st); const dec = C.decOf(name); row[`${name} (${u || '-'})`] = it ? fmtV(it.v, dec) : ''; row[`${name} IMS status`] = it ? (it.v === null ? it.note : it.s) : ''; if (m) row[`${name} samples`] = it ? `${it.n}/${it.exp}` : ''; }
    rows.push(row);
  }
  const t0 = rows.length ? Object.keys(rows[0]) : [];
  return { kind: 'stations', x, series, cov, table: { cols: t0, rows }, method: methodLines(x, 'Station observations') };
}

/* ---------------- coordinate estimate ---------------- */
function buildPoint(x) {
  const { start, end, m, vars, need, ids, got } = x, power = +$('#power').value || 2, minSt = +$('#minSt').value || 1, calm = +$('#calm').value;
  const contrib = S.contrib.map(c => ({ ...c })), agg = {}, cov = {}, series = {}, times = new Set();
  for (const id of ids) {
    const st = S.by[id]; agg[id] = C.aggregate(got.obs[id], need, st.timebase, m, start, end); cov[id] = C.coverage(got.obs[id], st.monitors.filter(q => q.active !== false).map(q => q.name), st.timebase, start, end);
    series[id] = {}; for (const n of need) { const mp = new Map(); for (const it of agg[id][n] || []) { mp.set(it.t, { v: it.v, s: it.s, ok: it.v !== null, n: it.n, exp: it.exp }); times.add(it.t); } series[id][n] = mp; }
  }
  const T = [...times].sort((a, b) => a - b), est = C.estimate(contrib, series, T, need, { power, minStations: minSt, calm });
  const cols = ['Time (Israel)', 'Time (UTC)'], rows = [], contribRows = [], notesCount = {};
  const order = need.filter(v => vars.includes(v) || v === 'WS');
  for (const n of order) { const u = anyUnit(n); cols.push(`${n} (${u || '-'}) [interpolated]`, `${n} stations used`); if (n !== 'WD') cols.push(`${n} spread`); else cols.push('WD vector speed (m/s)', 'WD direction consistency'); }
  cols.push('IMS status of inputs', 'Notes');
  for (const r of est) {
    const row = { 'Time (Israel)': C.ilString(r.t), 'Time (UTC)': new Date(r.t).toISOString().slice(0, 16) + 'Z' }, statuses = new Set(), notes = [];
    for (const n of order) {
      const e = r.vars[n], u = anyUnit(n); if (!e) continue;
      row[`${n} (${u || '-'}) [interpolated]`] = fmtV(e.v, C.decOf(n)); row[`${n} stations used`] = `${e.n}/${e.total}`;
      if (n !== 'WD') row[`${n} spread`] = e.spread === undefined ? '' : fmtV(e.spread, 2); else { row['WD vector speed (m/s)'] = e.vecSpeed === undefined ? '' : fmtV(e.vecSpeed, 2); row['WD direction consistency'] = e.consistency == null ? '' : fmtV(e.consistency, 2); }
      if (e.notes) { notes.push(`${n}: ${e.notes}`); notesCount[e.v === null ? 'empty' : 'partial'] = (notesCount[e.v === null ? 'empty' : 'partial'] || 0) + 1; }
      for (const u2 of e.used) { String(u2.s).split('/').forEach(s => statuses.add(s)); contribRows.push({ 'Time (Israel)': row['Time (Israel)'], Variable: n, 'Station ID': u2.id, Station: u2.name, 'Distance (km)': fmtV(u2.dist, 2), [n === 'WD' ? 'Direction from (°)' : `Value (${anyUnit(n) || '-'})`]: fmtV(u2.v, 2), 'Wind speed used (m/s)': n === 'WD' ? fmtV(u2.sp, 2) : '', 'IMS status': u2.s, 'Weight (effective)': fmtV(u2.w, 4) }); }
    }
    row['IMS status of inputs'] = [...statuses].sort().join(',') || ''; row.Notes = notes.join(' | ');
    rows.push(row);
  }
  const wNom = C.idwWeights(contrib.map(c => c.dist), power); contrib.forEach((c, i) => c.w = wNom[i]);
  return { kind: 'point', x, series, agg, cov, est, contrib, T, order, power, minSt, calm, table: { cols, rows }, contribRows, method: methodLines(x, 'Coordinate estimate', { power, minSt, calm, contrib }) };
}

function methodLines(x, kind, p) {
  const L = [['App', `IMS Data Explorer v${C.VERSION}`], ['View', kind], ['Generated', x.when.toISOString()], ['Time zone', 'Israel local time (Asia/Jerusalem); UTC column also given. IMS stamps are end-of-interval.'],
    ['Range (Israel)', `${C.ilString(x.start)} to ${C.ilString(x.end)} inclusive (${C.offsetLabel(x.start)} → ${C.offsetLabel(x.end)})`],
    ['API requests', x.chunks.map(c => `from=${c.from} to=${c.to} (exclusive)`).join('; ')], ['Interval', C.INTERVALS.find(i => i.id === x.m).label],
    ['Aggregation', [...new Set(x.need || x.vars)].map(v => `${v}: ${C.AGG_TEXT[C.aggOf(v)]}`).join('; ')],
    ['Coarse-bucket rule', 'a bucket is produced only if fully inside the range and at least half of its samples are valid; otherwise empty'],
    ['Gusts', 'WSmax is the maximum wind speed (gust) and is never mixed into sustained wind speed (WS)'], ['Data source', 'Israel Meteorological Service (IMS) Envista API, via a read-only proxy']];
  if (p) L.push(['Interpolation', `inverse-distance weighting, power ${p.power}; weights renormalised over the stations that reported at each time; a station within 50 m of the point gets weight 1`],
    ['Wind', `speed: scalar IDW of WS. Direction: IDW of vector components u=-WS·sin(dir), v=-WS·cos(dir) (dir = meteorological direction the wind comes FROM), resultant dir=atan2(-u,-v). Calm threshold ${p.calm} m/s: if the vector mean is below it the direction is left empty; a calm station without direction counts as zero wind.`],
    ['Minimum stations', String(p.minSt)], ['Elevation correction', 'NOT applied (station elevations are not provided by the API)'],
    ['Point', `${S.point.lat}, ${S.point.lon}`], ['Contributors', p.contrib.map(c => `${c.name} (${c.id}) ${c.dist.toFixed(2)} km, nominal weight ${(c.w * 100).toFixed(1)}%`).join('; ')]);
  return L;
}

/* ---------------- rendering ---------------- */
function renderResult() {
  $('#empty').style.display = 'none'; $('#exCsv').disabled = $('#exXlsx').disabled = !S.result.table.rows.length;
  renderCharts(); renderTable(); renderCoverage(); renderMethod();
  if (!S.result.table.rows.length) toast('No data in this range. See Coverage for why.');
}
function destroyCharts() { S.charts.forEach(c => c.destroy()); S.charts = []; }
const vline = { id: 'vline', afterDraw(ch) { if (S.hoverT == null) return; const x = ch.scales.x.getPixelForValue(S.hoverT); if (x < ch.chartArea.left || x > ch.chartArea.right) return; const c = ch.ctx; c.save(); c.strokeStyle = '#888'; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(x, ch.chartArea.top); c.lineTo(x, ch.chartArea.bottom); c.stroke(); c.restore(); } };
function nice(range) { const steps = [10, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080].map(x => x * 60000); return steps.find(s => range / s <= 9) || steps.at(-1); }
function tickFmt(v, range) { const t = C.ilString(v); return range > 2 * 86400000 ? t.slice(5, 10) + (t.slice(11) === '00:00' ? '' : ' ' + t.slice(11)) : (t.slice(11) === '00:00' ? t.slice(5, 10) : t.slice(11)); }
function renderCharts() {
  const R = S.result, el = $('#tab-charts'); destroyCharts(); el.innerHTML = '';
  const { start, end } = R.x, vars = R.kind === 'point' ? R.order : R.x.vars;
  if (!R.table.rows.length) { el.innerHTML = '<p class="muted">No data to chart.</p>'; return; }
  vars.forEach(name => {
    const box = document.createElement('div'); box.className = 'chartBox';
    box.innerHTML = `<h3>${esc(C.labelOf(name))} <small class="muted">${name} (${anyUnit(name) || '-'})${R.kind === 'point' ? ' · thick line = interpolated estimate, thin = measured at contributors' : ''}</small></h3><canvas></canvas>`; el.append(box);
    const datasets = [], isDir = name === 'WD' || name === 'WDmax';
    const ids = R.kind === 'point' ? R.contrib.map(c => c.id) : R.x.ids;
    ids.forEach((id, i) => {
      const items = R.kind === 'point' ? [...(R.series[id][name] || new Map())].map(([t, o]) => ({ t, v: o.v })) : (R.series[id][name] || []);
      datasets.push({ label: S.by[id].name + (R.kind === 'point' ? ' (measured)' : ''), data: items.map(it => ({ x: it.t, y: it.v })), borderColor: PALETTE[i % 12], backgroundColor: PALETTE[i % 12], borderWidth: R.kind === 'point' ? 1.2 : 1.8, pointRadius: isDir ? 2.5 : (items.length > 400 ? 0 : 2), showLine: !isDir, spanGaps: false, borderDash: R.kind === 'point' ? [4, 2] : [] });
    });
    if (R.kind === 'point') datasets.push({ label: 'Interpolated estimate', data: R.est.map(r => ({ x: r.t, y: r.vars[name] && r.vars[name].v !== null ? C.round(r.vars[name].v, C.decOf(name)) : null })), borderColor: '#e8731a', backgroundColor: '#e8731a', borderWidth: 3, pointRadius: isDir ? 3.5 : 0, showLine: !isDir, spanGaps: false, order: -1 });
    const ch = new Chart(box.querySelector('canvas'), { type: 'line', data: { datasets }, plugins: [vline], options: {
      animation: false, responsive: true, maintainAspectRatio: false, parsing: false, interaction: { mode: 'nearest', axis: 'x', intersect: false },
      plugins: { legend: { display: ids.length < 9, labels: { boxWidth: 10, font: { size: 11 } } }, tooltip: { callbacks: { title: i => C.ilString(i[0].parsed.x) + ' Israel', label: c => `${c.dataset.label}: ${c.parsed.y === null ? '–' : c.parsed.y}` } } },
      scales: { x: { type: 'linear', min: start, max: end, ticks: { maxRotation: 0, callback: v => tickFmt(v, end - start), font: { size: 11 } }, afterBuildTicks: sc => { const st = nice(end - start), a = Math.ceil(sc.min / st) * st, t = []; for (let v = a; v <= sc.max; v += st) t.push({ value: v }); sc.ticks = t; } },
        y: isDir ? { min: 0, max: 360, ticks: { stepSize: 90 } } : { grace: '5%' } },
      onHover: (e, _a, c) => { const t = c.scales.x.getValueForPixel(e.x); if (t !== undefined) syncHover(t, c); } } });
    box.querySelector('canvas').addEventListener('mouseleave', () => { S.hoverT = null; S.charts.forEach(c => { c.setActiveElements([]); c.tooltip.setActiveElements([], { x: 0, y: 0 }); c.update('none'); }); });
    S.charts.push(ch);
  });
}
function nearestIdx(data, t) { let lo = 0, hi = data.length - 1; if (hi < 0) return -1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (data[mid].x < t) lo = mid; else hi = mid; } return Math.abs(data[lo].x - t) <= Math.abs(data[hi].x - t) ? lo : hi; }
function syncHover(t, src) {
  S.hoverT = t;
  for (const c of S.charts) {
    const act = []; c.data.datasets.forEach((d, di) => { const i = nearestIdx(d.data, t); if (i >= 0 && d.data[i].y !== null) act.push({ datasetIndex: di, index: i }); });
    c.setActiveElements(act); if (act.length) c.tooltip.setActiveElements(act, { x: c.scales.x.getPixelForValue(t), y: c.chartArea.top + 10 }); else c.tooltip.setActiveElements([], { x: 0, y: 0 }); c.update('none');
  }
}
function renderTable() {
  const R = S.result, { cols, rows } = R.table, el = $('#tab-table'), q = S.q.toLowerCase();
  const view = q ? rows.filter(r => cols.some(c => String(r[c] ?? '').toLowerCase().includes(q))) : rows, per = 100, pages = Math.max(1, Math.ceil(view.length / per)); S.page = Math.min(S.page, pages - 1);
  const slice = view.slice(S.page * per, S.page * per + per);
  el.innerHTML = `<div class="tools"><input type="search" id="tq" placeholder="Search the table…" value="${esc(S.q)}"><span class="muted">${view.length} of ${rows.length} rows</span><span class="pager"><button id="pp">‹</button> page ${S.page + 1}/${pages} <button id="pn">›</button></span></div>
  <div style="overflow:auto"><table id="dataTable"><thead><tr>${cols.map((c, i) => `<th class="${i < (R.kind === 'stations' ? 4 : 2) ? 'l' : ''}">${esc(c)}</th>`).join('')}</tr></thead><tbody>${slice.map(r => `<tr class="${r.Notes ? 'warn' : ''}">${cols.map((c, i) => `<td class="${r[c] === '' || r[c] === undefined ? 'null' : ''} ${i < (R.kind === 'stations' ? 4 : 2) || c === 'Notes' ? 'l' : ''}">${esc(r[c] === '' || r[c] === undefined ? '–' : r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  $('#tq').oninput = e => { S.q = e.target.value; S.page = 0; renderTable(); const i = $('#tq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
  $('#pp').onclick = () => { S.page = Math.max(0, S.page - 1); renderTable(); }; $('#pn').onclick = () => { S.page = Math.min(pages - 1, S.page + 1); renderTable(); };
}
function renderCoverage() {
  const R = S.result, el = $('#tab-coverage'), ids = R.kind === 'point' ? R.contrib.map(c => c.id) : R.x.ids, log = R.x.got.log, failed = log.filter(x => !x.ok), wanted = new Set(R.kind === 'point' ? R.x.need : R.x.vars);
  let h = `<h3 class="sec" style="margin-top:0">Failed requests ${failed.length ? `<span class="pill bad">${failed.length}</span>` : '<span class="pill ok">none</span>'}</h3>`;
  if (failed.length) h += `<table><thead><tr><th class="l">Station</th><th class="l">From</th><th class="l">To (excl.)</th><th>HTTP</th><th>Attempts</th><th class="l">Error</th></tr></thead><tbody>${failed.map(f => `<tr class="bad"><td class="l">${esc(S.by[f.id].name)} (${f.id})</td><td class="l">${f.from}</td><td class="l">${f.to}</td><td>${f.status || '–'}</td><td>${f.attempts}</td><td class="l">${esc(f.error)}</td></tr>`).join('')}</tbody></table><p class="hint">Missing data below may be caused by these failed requests rather than by the station. Press “Load data” again to retry.</p>`;
  h += `<p class="hint">${log.length} request(s): ${log.filter(x => x.ok).length} ok${log.some(x => x.note) ? ' (some from this session’s cache)' : ''}${log.some(x => x.empty) ? `; ${log.filter(x => x.empty).length} returned no data at all (IMS answered with an empty body, typical for future dates)` : ''}. Coverage is measured on each station’s native time grid inside the selected range (${C.ilString(R.x.start)} – ${C.ilString(R.x.end)}).</p>`;
  for (const id of ids) {
    const st = S.by[id], rows = R.cov[id].filter(r => wanted.has(r.name) || (!r.configured && r.reported));
    const stFailed = failed.filter(f => f.id === id).length;
    h += `<h3 class="sec">${esc(st.name)} <small class="muted">ID ${id} · ${st.active ? 'active' : 'inactive'} · ${st.timebase}-min · ${st.lat.toFixed(4)}, ${st.lon.toFixed(4)}</small>${stFailed ? ` <span class="pill bad">${stFailed} failed request(s)</span>` : ''}</h3>
    <table><thead><tr><th class="l">Variable</th><th class="l">Configured</th><th>Expected</th><th>Reported</th><th>Valid</th><th>Missing</th><th>Coverage</th><th>Gaps</th><th>Longest gap</th><th class="l">Largest gaps (Israel time)</th></tr></thead><tbody>
    ${[...wanted].filter(v => !rows.find(r => r.name === v)).map(v => `<tr class="bad"><td class="l">${esc(v)}</td><td class="l">no – not configured</td><td colspan="8" class="l muted">this station does not measure ${esc(v)}</td></tr>`).join('')}
    ${rows.map(r => { const cls = !r.configured ? 'warn' : (r.valid === 0 ? 'bad' : r.pct < 95 ? 'warn' : ''); return `<tr class="${cls}"><td class="l">${esc(r.name)}</td><td class="l">${r.configured ? 'yes' : 'no (but reported)'}</td><td>${r.expected}</td><td>${r.reported}</td><td>${r.valid}</td><td>${r.missing}</td><td>${r.pct.toFixed(1)}%</td><td>${r.gaps}</td><td>${r.longestMin ? r.longestMin + ' min' : '–'}</td><td class="l">${r.gapList.sort((a, b) => b.mins - a.mins).slice(0, 3).map(g => `${C.ilString(g.from)} (${g.mins} min)`).join('; ') || '–'}${r.configured && r.valid === 0 && r.expected ? ' <b>configured but nothing reported</b>' : ''}</td></tr>`; }).join('')}</tbody></table>`;
  }
  el.innerHTML = h;
}
function renderMethod() {
  const R = S.result, el = $('#tab-method'); let h = '<div class="kv">' + R.method.map(([k, v]) => `<b>${esc(k)}</b><span>${esc(v)}</span>`).join('') + '</div>';
  if (R.kind === 'point') {
    h += '<h3 class="sec">Contributing stations</h3><table><thead><tr><th class="l">Station</th><th>ID</th><th>Distance (km)</th><th>Nominal weight</th>' + R.order.map(v => `<th>${v} valid</th>`).join('') + '</tr></thead><tbody>' +
      R.contrib.map(c => `<tr><td class="l">${esc(c.name)}</td><td>${c.id}</td><td>${c.dist.toFixed(2)}</td><td>${(c.w * 100).toFixed(1)}%</td>${R.order.map(v => { const s = [...(R.series[c.id][v] || new Map()).values()]; const ok = s.filter(x => x.ok).length; return `<td>${ok}/${R.T.length}</td>`; }).join('')}</tr>`).join('') + '</tbody></table>';
    h += '<h3 class="sec">Reliability evidence</h3><ul>' + reliability(R).map(t => `<li>${esc(t)}</li>`).join('') + '</ul><p class="hint">Not a statistical confidence: these are observable facts about the inputs. Interpolated values are estimates, not measurements, and elevation/terrain effects are not modelled.</p>';
    const missing = R.est.filter(r => R.order.some(v => r.vars[v] && r.vars[v].v === null));
    h += `<h3 class="sec">Missing estimates ${missing.length ? `<span class="pill warn">${missing.length} time(s)</span>` : '<span class="pill ok">none</span>'}</h3>` + (missing.length ? '<table><thead><tr><th class="l">Time</th><th class="l">Reason</th></tr></thead><tbody>' + missing.slice(0, 60).map(r => `<tr><td class="l">${C.ilString(r.t)}</td><td class="l">${esc(R.order.filter(v => r.vars[v] && r.vars[v].v === null).map(v => v + ': ' + r.vars[v].notes).join(' | '))}</td></tr>`).join('') + '</tbody></table>' : '');
  }
  el.innerHTML = h;
}
function reliability(R) {
  const out = [], d = R.contrib.map(c => c.dist), n = R.T.length || 1;
  out.push(`Nearest contributor ${Math.min(...d).toFixed(1)} km, farthest ${Math.max(...d).toFixed(1)} km; the nearest station carries ${(Math.max(...R.contrib.map(c => c.w)) * 100).toFixed(0)}% of the nominal weight.`);
  for (const v of R.order) {
    const es = R.est.map(r => r.vars[v]).filter(Boolean), have = es.filter(e => e.v !== null), full = have.filter(e => e.n === e.total).length;
    let s = `${v}: estimate available at ${have.length}/${n} times; all ${R.contrib.length} stations reported at ${full}/${n}.`;
    if (v !== 'WD' && have.length) { const sp = have.map(e => e.spread).filter(x => x != null); s += ` Disagreement between stations (max−min): mean ${(sp.reduce((a, b) => a + b, 0) / sp.length).toFixed(2)}, largest ${Math.max(...sp).toFixed(2)} ${anyUnit(v)}.`; }
    if (v === 'WD' && have.length) { const cs = have.map(e => e.consistency).filter(x => x != null); if (cs.length) s += ` Directional consistency (vector speed ÷ mean speed; 1 = all stations agree): mean ${(cs.reduce((a, b) => a + b, 0) / cs.length).toFixed(2)}, lowest ${Math.min(...cs).toFixed(2)}. Calm/variable: ${es.filter(e => e.v === null && /calm/.test(e.notes)).length} time(s).`; }
    out.push(s);
  }
  const bad = R.contribRows.filter(r => String(r['IMS status']).split('/').some(s => s !== '1')).length; out.push(bad ? `${bad} contributing value(s) carry an IMS status other than 1 (listed in the export).` : 'All contributing values have IMS status 1 and valid=true; invalid values are excluded.');
  const miss = Object.entries(R.cov).map(([id, rows]) => `${S.by[id].name} ${rows.filter(r => R.x.need.includes(r.name)).map(r => r.name + ' ' + r.pct.toFixed(0) + '%').join(', ')}`); out.push('Station coverage in range: ' + miss.join(' · ') + '.');
  return out;
}

/* ---------------- export ---------------- */
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
const stamp = () => { const [a, b] = range(); return `${C.ilString(a).replace(/[: ]/g, '').replace(/-/g, '')}_${C.ilString(b).replace(/[: ]/g, '').replace(/-/g, '')}`; };
function csvEscape(v) { v = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function exportCsv() {
  const { cols, rows } = S.result.table, meta = [`# IMS Data Explorer v${C.VERSION} | ${S.result.kind} | time zone Israel local (UTC column included) | generated ${S.result.x.when.toISOString()}`, `# Method and weights: see the Excel export or the Method tab`];
  const body = [cols.map(csvEscape).join(','), ...rows.map(r => cols.map(c => csvEscape(r[c])).join(','))];
  download(new Blob(['﻿' + meta.join('\n') + '\n' + body.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' }), `ims_${S.result.kind}_${stamp()}.csv`);
}
function exportXlsx() {
  const R = S.result, wb = XLSX.utils.book_new(), add = (name, rows, cols) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows, cols ? { header: cols } : undefined), name);
  add(R.kind === 'point' ? 'Estimate' : 'Data', R.table.rows, R.table.cols);
  if (R.kind === 'point') {
    add('Contributors', R.contribRows);
    add('Stations', R.contrib.map(c => ({ ID: c.id, Name: c.name, Latitude: S.by[c.id].lat, Longitude: S.by[c.id].lon, 'Distance to point (km)': +c.dist.toFixed(3), 'Nominal weight': +c.w.toFixed(5), Active: S.by[c.id].active, Timebase: S.by[c.id].timebase })));
  } else add('Stations', R.x.ids.map(id => { const s = S.by[id]; return { ID: id, Name: s.name, Latitude: s.lat, Longitude: s.lon, Active: s.active, Timebase: s.timebase, 'Configured channels': s.monitors.map(m => `${m.name} (${UNIT[m.units] || m.units || '-'})`).join(', ') }; }));
  const covRows = []; for (const id of (R.kind === 'point' ? R.contrib.map(c => c.id) : R.x.ids)) for (const r of R.cov[id]) covRows.push({ 'Station ID': id, Station: S.by[id].name, Variable: r.name, Configured: r.configured ? 'yes' : 'no', Expected: r.expected, Reported: r.reported, Valid: r.valid, Missing: r.missing, 'Coverage %': +r.pct.toFixed(1), Gaps: r.gaps, 'Longest gap (min)': r.longestMin });
  add('Coverage', covRows);
  add('Requests', R.x.got.log.map(l => ({ 'Station ID': l.id, From: l.from, 'To (exclusive)': l.to, OK: l.ok ? 'yes' : 'NO', HTTP: l.status, Attempts: l.attempts, Error: l.error || '' })));
  add('Method', R.method.map(([k, v]) => ({ Item: k, Value: v })));
  XLSX.writeFile(wb, `ims_${R.kind}_${stamp()}.xlsx`);
}

/* ---------------- wiring ---------------- */
function setMode(m) {
  S.mode = m; $$('#modes button').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); $('#pointBox').hidden = m !== 'point';
  $('#stationsBox h2').firstChild.textContent = m === 'point' ? 'Station list ' : 'Stations ';
  $('#run').textContent = m === 'point' ? 'Estimate at this point' : 'Load data';
  if (m === 'point') { S.vars = new Set(['TD', 'RH', 'WS', 'WD']); refreshContrib(); } else { S.vars = new Set(['TD', 'RH', 'WS', 'WD']); }
  clearResult(); renderVars(); renderList(); drawMap();
}
async function init() {
  fillIntervals(); preset('night');
  initMap(); await loadStations(); renderVars(); renderList(); if (map.getSource && map.getSource('st')) drawMap();
  map.on('load', () => drawMap());
  $$('#modes button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  $$('#presets button').forEach(b => b.onclick = () => preset(b.dataset.p));
  $('#tFrom').onchange = $('#tTo').onchange = () => { updateTzNote(); clearResult(); };
  $('#interval').onchange = clearResult; $('#q').oninput = $('#fActive').onchange = $('#f10').onchange = renderList;
  $('#clearSel').onclick = () => { S.sel.clear(); clearResult(); renderList(); renderVars(); if (S.mode === 'point') refreshContrib(); drawMap(); };
  $('#coord').onchange = async e => {
    const v = e.target.value.trim(); let c = null;
    if (C.isMapsUrl(v)) {
      c = C.coordsFromUrl(v);
      if (!c) { try { toast('Reading the Google Maps link…', 8000); const r = await fetch(PROXY + '/api/resolve?url=' + encodeURIComponent(v)), j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); c = { lat: j.lat, lon: j.lon }; toast(`Link resolved to ${j.lat}, ${j.lon}`); } catch (err) { return toast('Could not use the link: ' + err.message, 7000); } }
    } else c = parseCoord(v);
    if (!c) return toast('Could not read the coordinates. Use “lat, lon” or a Google Maps link.');
    map._fitted = false; setPoint(c.lat, c.lon); fitTo([[c.lon, c.lat]]);
  };
  $$('input[name=sm]').forEach(r => r.onchange = () => { clearResult(); refreshContrib(); });
  $('#nCount').onchange = $('#power').onchange = () => { clearResult(); refreshContrib(); };
  $('#run').onclick = run; $('#exCsv').onclick = exportCsv; $('#exXlsx').onclick = exportXlsx;
  $$('#tabs button[data-t]').forEach(b => b.onclick = () => { $$('#tabs button[data-t]').forEach(x => x.classList.toggle('on', x === b)); $$('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + b.dataset.t)); if (b.dataset.t === 'charts') S.charts.forEach(c => c.resize()); });
  window.IMS_APP = { S, C, run, setPoint, setMode, toggleSel, range, setRange, preset };       // handle for tests
}
init();
