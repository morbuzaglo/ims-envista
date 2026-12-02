import * as c from '../docs/lib/core.js';
let fails = 0; const ok = (cond, m) => { console.log((cond ? 'PASS ' : 'FAIL ') + m); if (!cond) fails++; };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
// time + API range
const s = c.parseLocalInput('2026-11-30T20:00'), e = c.parseLocalInput('2026-12-01T05:00');
ok(JSON.stringify(c.planChunks(s, e)) === '[{"from":"2026-11-30","to":"2026-12-02"}]', 'API range: to = end date + 1 (exclusive)');
ok(c.planChunks(c.parseLocalInput('2026-01-01T00:00'), c.parseLocalInput('2026-03-15T00:00')).length === 3, 'long range split into <=31-day chunks');
ok(c.offsetLabel(c.parseLocalInput('2026-07-01T12:00')) === 'UTC+03:00' && c.offsetLabel(s) === 'UTC+02:00', 'DST offsets (summer +3, winter +2)');
const d0 = c.ilToEpoch(2026, 3, 27, 0), d1 = c.ilToEpoch(2026, 3, 28, 0); ok((d1 - d0) / 3600000 === 23, 'spring-forward day has 23 h');
const a0 = c.ilToEpoch(2026, 10, 25, 0), a1 = c.ilToEpoch(2026, 10, 26, 0); ok((a1 - a0) / 3600000 === 25, 'autumn day has 25 h');
// aggregation
const mk = (vals, tb = 10) => { const m = new Map(); vals.forEach(([t, v, st = 1]) => m.set(t, { v, s: st, ok: v !== null })); return m; };
const T = h => c.ilToEpoch(2026, 11, 30, h, 0);
const rainObs = { Rain: mk([[T(0) + 600000, 1], [T(0) + 1200000, 2], [T(0) + 1800000, 0.5], [T(0) + 2400000, 0], [T(0) + 3000000, 0], [T(1), 1]]), WSmax: mk([[T(0) + 600000, 3], [T(0) + 1200000, 7], [T(0) + 1800000, 4], [T(0) + 2400000, 1], [T(0) + 3000000, 2], [T(1), 5]]) };
const ag = c.aggregate(rainObs, ['Rain', 'WSmax'], 10, 60, T(0), T(1));
ok(ag.Rain.length === 1 && near(ag.Rain[0].v, 4.5) && near(ag.WSmax[0].v, 7), 'hourly: rain = sum (4.5), gust = max (7) - bucket (00:00,01:00] closed by the 01:00 stamp');
const wdObs = { WD: mk([[T(0) + 600000, 350], [T(0) + 1200000, 10], [T(0) + 1800000, 350], [T(0) + 2400000, 10], [T(0) + 3000000, 350], [T(1), 10]]), WS: mk([[T(0) + 600000, 2], [T(0) + 1200000, 2], [T(0) + 1800000, 2], [T(0) + 2400000, 2], [T(0) + 3000000, 2], [T(1), 2]]) };
const wd = c.aggregate(wdObs, ['WD'], 10, 60, T(0), T(1)).WD[0].v; ok(Math.min(wd, 360 - wd) < 1e-6, `hourly WD of 350/10 deg is north, not 180 (got ${wd.toFixed(3)})`);
const few = c.aggregate({ TD: mk([[T(0) + 600000, 10]]) }, ['TD'], 10, 60, T(0), T(1)).TD[0]; ok(few.v === null && /only 1 of 6/.test(few.note), 'bucket with <half valid samples is empty with a reason');
// interpolation
const st = (id, name, dist) => ({ id, name, dist }), t0 = 1000;
const ser = (o) => Object.fromEntries(Object.entries(o).map(([id, v]) => [id, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mk([[t0, x]])]))]));
let est = c.estimate([st(1, 'A', 5), st(2, 'B', 10)], ser({ 1: { TD: 10 }, 2: { TD: 20 } }), [t0], ['TD'], { power: 2, minStations: 1 })[0].vars.TD;
ok(near(est.v, 12), 'IDW(5km:10, 10km:20, p=2) = 12');
est = c.estimate([st(1, 'A', 5), st(2, 'B', 10)], ser({ 1: { TD: 10 }, 2: {} }), [t0], ['TD'], { power: 2, minStations: 2 })[0].vars.TD;
ok(est.v === null && /only 1 of 2 stations reported TD.*missing: B/.test(est.notes), 'too few stations -> no estimate, with the reason');
est = c.estimate([st(1, 'A', 0.01), st(2, 'B', 10)], ser({ 1: { TD: 10 }, 2: { TD: 30 } }), [t0], ['TD'], { minStations: 1 })[0].vars.TD; ok(near(est.v, 10), 'point on a station -> that station');
const wind = (a, b, minS = 1, calm = 0.2) => c.estimate([st(1, 'A', 5), st(2, 'B', 5)], ser({ 1: { WS: a[0], WD: a[1] }, 2: { WS: b[0], WD: b[1] } }), [t0], ['WS', 'WD'], { power: 2, minStations: minS, calm })[0].vars;
let w = wind([3, 90], [3, 90]); ok(near(w.WD.v, 90) && near(w.WS.v, 3), 'both from east (90 deg): direction 90, speed 3 (meteorological "from" convention)');
w = wind([3, 350], [3, 10]); ok(near(w.WD.v % 360, 0, 1e-6) || near(w.WD.v, 360, 1e-6), 'wrap-around 350/10 deg -> north');
w = wind([3, 90], [3, 270]); ok(w.WD.v === null && /calm\/variable/.test(w.WD.notes) && near(w.WS.v, 3), 'opposing equal winds: direction empty (variable) while speed stays 3');
w = wind([0, 123], [0, 200]); ok(w.WD.v === null && near(w.WS.v, 0), 'calm everywhere: no direction');
const wm = c.estimate([st(1, 'A', 5), st(2, 'B', 5)], { 1: { WS: mk([[t0, 4]]), WD: mk([[t0, 180]]) }, 2: { WS: mk([[t0, 0]]), WD: mk([[t0, null]]) } }, [t0], ['WS', 'WD'], { minStations: 2, calm: 0.2 })[0].vars;
ok(near(wm.WD.v, 180) && /calm station/.test(wm.WD.notes) && near(wm.WD.consistency, 1) && near(wm.WD.vecSpeed, 2), 'calm station without direction counts as zero wind (no invented direction): vector speed 2 = 0.5*4');
const g = c.coordsFromUrl('https://www.google.com/maps?q=31.7779216,35.1056780&entry=gps');
ok(g && near(g.lat, 31.7779216) && near(g.lon, 35.105678), 'Google Maps ?q=lat,lon link');
const g2 = c.coordsFromUrl('https://www.google.com/maps/place/X/@31.5,35.0,15z/data=!3d31.7779!4d35.1056'); ok(g2 && near(g2.lat, 31.7779) && near(g2.lon, 35.1056), 'place link: pin (!3d!4d) wins over map centre');
ok(c.isMapsUrl('https://maps.app.goo.gl/abc?g_st=ic') && !c.isMapsUrl('https://evil.example/maps'), 'maps link detection');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
