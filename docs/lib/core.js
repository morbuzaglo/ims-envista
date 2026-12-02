// Pure logic (no DOM): Israel-time helpers, aggregation, inverse-distance weighting with vector wind, coverage.
// Runs in the browser and in node (tests/validate.mjs).
export const TZ = 'Asia/Jerusalem';
export const VERSION = '1.0';

/* ---------------- Israel local time (DST-safe: everything is stored as epoch ms) ---------------- */
const dtf = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function ilParts(ms) {
  const o = {}; for (const p of dtf.formatToParts(new Date(ms))) o[p.type] = +p.value;
  return { y: o.year, mo: o.month, d: o.day, h: o.hour, mi: o.minute, s: o.second };
}
const p2 = n => String(n).padStart(2, '0');
export const ilDate = ms => { const p = ilParts(ms); return `${p.y}-${p2(p.mo)}-${p2(p.d)}`; };
export const ilString = ms => { const p = ilParts(ms); return `${p.y}-${p2(p.mo)}-${p2(p.d)} ${p2(p.h)}:${p2(p.mi)}`; };
export const ilOffsetMin = ms => { const p = ilParts(ms); return Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000) / 60000); };
export const offsetLabel = ms => { const o = ilOffsetMin(ms); return `UTC${o >= 0 ? '+' : '-'}${p2(Math.floor(Math.abs(o) / 60))}:${p2(Math.abs(o) % 60)}`; };
/** wall-clock Israel time -> epoch ms. A skipped (spring-forward) time maps to the instant after the gap; an ambiguous (autumn) time maps to the first occurrence. */
export function ilToEpoch(y, mo, d, h = 0, mi = 0) {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let best = null;
  for (const off of [180, 120]) {                                   // try DST (+3) first = earlier instant, then standard (+2)
    const ms = wall - off * 60000, o = ilOffsetMin(ms);
    if (o === off) { best = ms; break; }
  }
  return best ?? wall - 120 * 60000;                               // inside the spring-forward gap: the instant after the jump
}
/** value of <input type=datetime-local> ("2026-11-30T20:00") read as Israel wall time */
export function parseLocalInput(s) { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s); return m ? ilToEpoch(+m[1], +m[2], +m[3], +m[4], +m[5]) : NaN; }
export function toLocalInput(ms) { const p = ilParts(ms); return `${p.y}-${p2(p.mo)}-${p2(p.d)}T${p2(p.h)}:${p2(p.mi)}`; }
export function addDays(dateStr, n) { const [y, m, d] = dateStr.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return `${t.getUTCFullYear()}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`; }
/** The API's "to" date is EXCLUSIVE and records are keyed by Israel calendar day, so ask for [date(start), date(end)+1) in <=31-day chunks. */
export function planChunks(startMs, endMs) {
  let from = ilDate(startMs); const last = addDays(ilDate(endMs), 1), out = [];
  while (from < last) { let to = addDays(from, 31); if (to > last) to = last; out.push({ from, to }); from = to; }
  return out;
}

/* ---------------- parsing ---------------- */
/** API JSON -> { VAR: Map(epochMs -> {v, s, ok}) }, plus the set of channel names seen */
export function parseData(json) {
  const obs = {};
  for (const rec of json.data || []) {
    const t = Date.parse(rec.datetime); if (isNaN(t)) continue;
    for (const c of rec.channels || []) {
      (obs[c.name] ||= new Map()).set(t, { v: c.value, s: c.status, ok: c.valid !== false && c.value !== null && c.value !== undefined && Number.isFinite(+c.value) });
    }
  }
  return obs;
}
export const mergeObs = (into, add) => { for (const k in add) { const m = (into[k] ||= new Map()); for (const [t, x] of add[k]) m.set(t, x); } return into; };

/* ---------------- variables ---------------- */
export const VARS = {                                  // how each IMS channel is aggregated over time
  TD: { label: 'Temperature', agg: 'mean', dec: 2 }, RH: { label: 'Relative humidity', agg: 'mean', dec: 2 },
  WS: { label: 'Wind speed (sustained)', agg: 'mean', dec: 2 }, WD: { label: 'Wind direction (from)', agg: 'wdir', dec: 1 },
  WSmax: { label: 'Gust (max wind speed)', agg: 'max', dec: 2 }, WDmax: { label: 'Gust direction (from)', agg: 'wdirmax', dec: 1 },
  Rain: { label: 'Rain', agg: 'sum', dec: 2 }, TDmax: { label: 'Max temperature', agg: 'max', dec: 2 }, TDmin: { label: 'Min temperature', agg: 'min', dec: 2 },
  TG: { label: 'Ground temperature', agg: 'mean', dec: 2 }, Grad: { label: 'Global radiation', agg: 'mean', dec: 2 }, STDwd: { label: 'Wind direction std. dev.', agg: 'mean', dec: 2 },
  WS1mm: { label: 'Max 1-min wind speed', agg: 'max', dec: 2 }, Ws10mm: { label: 'Max 10-min wind speed', agg: 'max', dec: 2 }, TW: { label: 'Wet-bulb temperature', agg: 'mean', dec: 2 },
};
export const AGG_TEXT = { mean: 'mean', sum: 'sum', max: 'maximum', min: 'minimum', wdir: 'vector mean (speed-weighted unit vectors)', wdirmax: 'direction of the strongest gust' };
export const aggOf = n => (VARS[n] && VARS[n].agg) || 'mean';
export const decOf = n => (VARS[n] && VARS[n].dec) ?? 2;
export const labelOf = n => (VARS[n] && VARS[n].label) || n;
export const round = (v, d) => (v === null || v === undefined || !Number.isFinite(v)) ? null : Math.round(v * 10 ** d) / 10 ** d;

/* ---------------- time aggregation ---------------- */
export const INTERVALS = [{ id: 0, label: 'Native (station timebase)' }, { id: 30, label: '30 minutes' }, { id: 60, label: '1 hour' }, { id: 180, label: '3 hours' }, { id: 360, label: '6 hours' }, { id: 1440, label: '1 day' }];
const MIN = 60000;
/** bucket an IMS stamp. Stamps are END-of-interval (the API's daily endpoint covers (00:00, 24:00]), so a stamp on a boundary closes that bucket.
 *  returns {end, start, label} in epoch ms; day buckets are labelled by the local midnight that starts the day. */
export function bucketOf(t, m) {
  if (m === 1440) {
    const date = ilDate(t - 1), [y, mo, d] = date.split('-').map(Number);
    const start = ilToEpoch(y, mo, d), end = ilToEpoch(...addDays(date, 1).split('-').map(Number));
    return { start, end, label: start };
  }
  const tm = Math.floor(t / MIN) * MIN, p = ilParts(tm), mins = p.h * 60 + p.mi, up = Math.ceil((mins + (t > tm ? 1 : 0)) / m) * m, end = tm + (up - mins) * MIN;
  return { start: end - m * MIN, end, label: end };
}
/** aggregate one station's data. obs: {VAR: Map}, names: variables wanted, tb: station timebase (min), m: interval (0 = native).
 *  Returns { VAR: [{t, v, n, exp, s, note}] } sorted by time. A bucket is only produced if it lies completely inside [startMs, endMs]; it is empty (v=null) when fewer than half the expected samples are valid. */
export function aggregate(obs, names, tb, m, startMs, endMs) {
  const res = {};
  for (const name of names) {
    const src = obs[name] || new Map(), out = [], agg = aggOf(name);
    if (m === 0 || m <= tb) {                                          // native
      for (const [t, x] of [...src].sort((a, b) => a[0] - b[0])) if (t >= startMs && t <= endMs) out.push({ t, v: x.ok ? +x.v : null, n: x.ok ? 1 : 0, exp: 1, s: x.s, note: x.ok ? '' : 'invalid/missing' });
      res[name] = out; continue;
    }
    const ws = obs.WS || new Map(), groups = new Map();
    // every bucket that lies completely inside the range (so holes show up as empty buckets)
    for (let b = bucketOf(startMs + tb * MIN - 1, m), guard = 0; b.end <= endMs && guard < 20000; b = bucketOf(b.end + tb * MIN, m), guard++)
      if (b.start + tb * MIN >= startMs) groups.set(b.end, { b, items: [] });
    for (const [t, x] of src) { const g = groups.get(bucketOf(t, m).end); if (g) g.items.push([t, x]); }
    for (const { b, items } of [...groups.values()].sort((x, y) => x.b.end - y.b.end)) {
      const exp = Math.round((b.end - b.start) / (tb * MIN)), good = items.filter(([, x]) => x.ok), n = good.length, need = Math.ceil(exp / 2);
      const statuses = [...new Set(good.map(([, x]) => x.s))].sort().join(',');
      let v = null, note = '';
      if (n < need) note = `only ${n} of ${exp} samples valid (need ${need})`;
      else if (agg === 'mean') v = good.reduce((a, [, x]) => a + +x.v, 0) / n;
      else if (agg === 'sum') v = good.reduce((a, [, x]) => a + +x.v, 0);
      else if (agg === 'max') v = Math.max(...good.map(([, x]) => +x.v));
      else if (agg === 'min') v = Math.min(...good.map(([, x]) => +x.v));
      else if (agg === 'wdir') {
        let U = 0, V = 0, k = 0;
        for (const [t, x] of good) { const w = ws.get(t); const sp = w && w.ok ? +w.v : 1; U += -sp * Math.sin(+x.v * Math.PI / 180); V += -sp * Math.cos(+x.v * Math.PI / 180); k++; }
        if (U * U + V * V < 1e-12) note = 'calm or opposing winds'; else v = (Math.atan2(-U, -V) * 180 / Math.PI + 360) % 360;
      } else if (agg === 'wdirmax') {
        const gs = obs.WSmax || new Map(); let best = null;
        for (const [t, x] of good) { const g = gs.get(t); const sp = g && g.ok ? +g.v : -1; if (!best || sp > best.sp) best = { sp, d: +x.v }; }
        v = best.d;
      }
      out.push({ t: m === 1440 ? b.label : b.end, v, n, exp, s: statuses, note });
    }
    res[name] = out;
  }
  return res;
}

/* ---------------- coverage (what is configured vs what was actually reported) ---------------- */
export function coverage(obs, configured, tb, startMs, endMs) {
  const step = tb * MIN, first = Math.ceil(startMs / step) * step, expected = first > endMs ? 0 : Math.floor((endMs - first) / step) + 1, rows = [];
  const names = [...new Set([...configured, ...Object.keys(obs)])];
  for (const name of names) {
    const src = obs[name] || new Map(); let reported = 0, valid = 0, run = 0, longest = 0, gaps = 0, firstMiss = null; const gapList = [];
    let runStart = null;
    for (let t = first; t <= endMs; t += step) {
      const x = src.get(t); if (x) reported++;
      if (x && x.ok) { valid++; if (run) { gaps++; gapList.push({ from: runStart, mins: run * tb }); } run = 0; }
      else { if (!run) runStart = t; run++; longest = Math.max(longest, run); if (firstMiss === null) firstMiss = t; }
    }
    if (run) { gaps++; gapList.push({ from: runStart, mins: run * tb }); }
    rows.push({ name, configured: configured.includes(name), expected, reported, valid, missing: expected - valid, pct: expected ? 100 * valid / expected : 0, gaps, longestMin: longest * tb, gapList });
  }
  return rows;
}

/* ---------------- geometry / inverse-distance weighting ---------------- */
export function distKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088, r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
/** normalised IDW weights; a station within 50 m of the point gets all the weight */
export function idwWeights(dists, power) {
  const near = dists.findIndex(d => d < 0.05); if (near >= 0) return dists.map((_, i) => i === near ? 1 : 0);
  const w = dists.map(d => 1 / d ** power), s = w.reduce((a, b) => a + b, 0); return w.map(x => x / s);
}
export const eligible = (st, vars) => st.active && st.timebase === 10 && !/_1m$/i.test(st.name) && vars.every(v => (st.monitors || []).some(m => m.name === v && m.active !== false));

/** Point estimate.  contrib: [{id, name, dist}], series: id -> {VAR: Map(t -> {v,s,ok})} on a common 10-min (or aggregated) grid of times.
 *  opts: {power, minStations, calm}. Returns rows [{t, vars:{TD:{v,n,total,spread,notes,used:[{id,v,s,w}]}, ..., WD:{...}}}] */
export function estimate(contrib, series, times, wantVars, opts) {
  const { power = 2, minStations = 2, calm = 0.2 } = opts, rows = [], total = contrib.length;
  const get = (id, name, t) => { const x = series[id] && series[id][name] && series[id][name].get(t); return x && x.ok ? x : null; };
  for (const t of times) {
    const row = { t, vars: {} };
    const scalar = name => {
      const av = contrib.map(c => ({ c, x: get(c.id, name, t) })).filter(a => a.x);
      const missing = contrib.filter(c => !get(c.id, name, t)).map(c => c.name);
      if (av.length < Math.max(1, minStations)) return { v: null, n: av.length, total, notes: `only ${av.length} of ${total} stations reported ${name} (need ${minStations}); missing: ${missing.join(', ') || '-'}`, used: [] };
      const w = idwWeights(av.map(a => a.c.dist), power), vals = av.map(a => +a.x.v);
      return { v: vals.reduce((s, x, i) => s + x * w[i], 0), n: av.length, total, spread: Math.max(...vals) - Math.min(...vals), notes: missing.length ? 'missing: ' + missing.join(', ') : '', used: av.map((a, i) => ({ id: a.c.id, name: a.c.name, v: +a.x.v, s: a.x.s, w: w[i], dist: a.c.dist })) };
    };
    for (const name of wantVars) if (name !== 'WD') row.vars[name] = scalar(name);
    if (wantVars.includes('WD')) {
      const av = [];
      for (const c of contrib) {
        const sp = get(c.id, 'WS', t), wd = get(c.id, 'WD', t);
        if (!sp) continue;
        if (wd) av.push({ c, sp: +sp.v, d: +wd.v, s: wd.s + '/' + sp.s });
        else if (+sp.v <= calm) av.push({ c, sp: 0, d: 0, s: sp.s, calm: true });      // calm station with no direction: contributes zero wind, not a made-up direction
      }
      const missing = contrib.filter(c => !av.find(a => a.c.id === c.id)).map(c => c.name);
      if (av.length < Math.max(1, minStations)) row.vars.WD = { v: null, n: av.length, total, notes: `only ${av.length} of ${total} stations reported WS+WD (need ${minStations}); missing: ${missing.join(', ') || '-'}`, used: [] };
      else {
        const w = idwWeights(av.map(a => a.c.dist), power); let U = 0, V = 0, S = 0;
        av.forEach((a, i) => { U += w[i] * -a.sp * Math.sin(a.d * Math.PI / 180); V += w[i] * -a.sp * Math.cos(a.d * Math.PI / 180); S += w[i] * a.sp; });
        const res = Math.hypot(U, V), used = av.map((a, i) => ({ id: a.c.id, name: a.c.name, v: a.d, sp: a.sp, s: a.s, w: w[i], dist: a.c.dist }));
        const note = [missing.length ? 'missing: ' + missing.join(', ') : '', av.some(a => a.calm) ? 'calm station(s) counted as zero wind' : ''].filter(Boolean).join('; ');
        if (res < calm) row.vars.WD = { v: null, n: av.length, total, vecSpeed: res, consistency: S > 0 ? res / S : null, notes: `calm/variable: vector-mean speed ${res.toFixed(2)} m/s < ${calm}` + (note ? '; ' + note : ''), used };
        else row.vars.WD = { v: (Math.atan2(-U, -V) * 180 / Math.PI + 360) % 360, n: av.length, total, vecSpeed: res, consistency: S > 0 ? res / S : null, notes: note, used };
      }
    }
    rows.push(row);
  }
  return rows;
}

/* ---------------- Google Maps links ---------------- */
/** coordinates inside a (long) Google Maps URL: !3d..!4d (the place pin) > q/ll/query/destination=lat,lon > @lat,lon (map centre) */
export function coordsFromUrl(u) {
  let s = String(u); try { s = decodeURIComponent(s); } catch (_) { }
  const pats = [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /[?&](?:q|ll|query|destination|center)=(-?\d+(?:\.\d+)?)[,+ ]\s*(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/];
  for (const re of pats) { const m = re.exec(s); if (m) { const lat = +m[1], lon = +m[2]; if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon }; } }
  return null;
}
export const isMapsUrl = s => /^\s*https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.|maps\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)/i.test(s);
