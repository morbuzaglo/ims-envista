// IMS Envista proxy. The API token lives ONLY in the Worker secret IMS_TOKEN: it is added to the upstream request
// here and never returned, logged, or put in a response header. Whitelisted read-only routes, retries (3x), CORS.
const UP = 'https://api.ims.gov.il/v1/envista/';
const ORIGINS = ['https://morbuzaglo.github.io', 'http://localhost:8765', 'http://127.0.0.1:8765'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 32;
const MAPS_HOSTS = /^(maps\.app\.goo\.gl|goo\.gl|maps\.google\.[a-z.]+|(www\.)?google\.[a-z.]+)$/;
function coords(u) {
  let s = u; try { s = decodeURIComponent(u); } catch (_) { }
  for (const re of [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /[?&](?:q|ll|query|destination|center)=(-?\d+(?:\.\d+)?)[,+ ]\s*(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/]) {
    const m = re.exec(s); if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) return { lat: +m[1], lon: +m[2] };
  }
  return null;
}
// follow a Google Maps short link by hand (<=5 hops, every hop must stay on a Google Maps host) and read the coordinates from the final URL
async function resolveMaps(input) {
  let u; try { u = new URL(input); } catch (_) { return { status: 400, error: 'not a valid URL' }; }
  for (let hop = 0; hop < 6; hop++) {
    if (u.protocol !== 'https:' || !MAPS_HOSTS.test(u.hostname)) return { status: 400, error: 'only Google Maps links are supported' };
    const c = coords(u.href); if (c) return { status: 200, ...c };
    let r; try { r = await fetch(u.href, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ims-explorer)' }, signal: AbortSignal.timeout(10000) }); } catch (_) { return { status: 502, error: 'could not open the link' }; }
    const loc = r.headers.get('Location'); if (!(r.status >= 300 && r.status < 400 && loc)) break;
    try { u = new URL(loc, u); } catch (_) { break; }
  }
  return { status: 422, error: 'no coordinates found in this link (place links without a pin position are not supported)' };
}

const json = (obj, status, extra) => new Response(JSON.stringify(obj), { status, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extra) });
const dayNum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000;

async function upstream(path, env, ttl) {
  let last = 'network';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(UP + path, {
        headers: { Authorization: 'ApiToken ' + env.IMS_TOKEN, Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; ims-explorer)' },
        signal: AbortSignal.timeout(25000),
        cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': ttl, '300-599': 0 } },
      });
      if (r.ok) { const body = (await r.text()).trim(); return { ok: true, body: body || '{"data":[]}', empty: !body, attempts: attempt }; }   // IMS answers 200 + empty body when there is no data (e.g. future dates)
      last = 'HTTP ' + r.status;
      if (r.status === 401 || r.status === 403) return { ok: false, status: 502, error: 'IMS rejected the proxy credentials', attempts: attempt };
      if (r.status === 404) return { ok: false, status: 404, error: 'IMS: not found', attempts: attempt };
    } catch (e) { last = e && e.name === 'TimeoutError' ? 'timeout' : 'network error'; }
    if (attempt < 3) await new Promise(r => setTimeout(r, 600 * attempt));
  }
  return { ok: false, status: 502, error: 'IMS request failed after 3 attempts (' + last + ')', attempts: 3 };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    const cors = { 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0], 'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400', 'Access-Control-Expose-Headers': 'X-Attempts, X-Ims-Empty' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405, cors);
    if (origin && !ORIGINS.includes(origin)) return json({ error: 'origin not allowed' }, 403, cors);
    const p = url.pathname.replace(/\/+$/, '');

    if (p === '/api/resolve') { const { status, ...body } = await resolveMaps(url.searchParams.get('url') || ''); return json(body, status, cors); }
    if (p === '/api/health') return json({ ok: true, tokenConfigured: !!env.IMS_TOKEN }, 200, cors);
    if (!env.IMS_TOKEN) return json({ error: 'proxy not configured' }, 500, cors);

    let path, ttl = 60;
    if (p === '/api/stations') { path = 'stations'; ttl = 3600; }
    else {
      const m = /^\/api\/data\/(\d{1,5})$/.exec(p);
      if (!m) return json({ error: 'not found' }, 404, cors);
      const from = url.searchParams.get('from') || '', to = url.searchParams.get('to') || '';
      if (!DATE.test(from) || !DATE.test(to)) return json({ error: 'from/to must be YYYY-MM-DD' }, 400, cors);
      const span = dayNum(to) - dayNum(from);
      if (!(span >= 1 && span <= MAX_DAYS)) return json({ error: `range must be 1-${MAX_DAYS} days (to is exclusive)` }, 400, cors);
      path = `stations/${m[1]}/data?from=${from.replace(/-/g, '/')}&to=${to.replace(/-/g, '/')}`;
      if (dayNum(to) < Date.now() / 86400000 - 2) ttl = 86400;      // closed past days do not change
    }
    const r = await upstream(path, env, ttl);
    if (!r.ok) return json({ error: r.error, attempts: r.attempts }, r.status, Object.assign({ 'X-Attempts': String(r.attempts) }, cors));
    return new Response(r.body, { status: 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'X-Attempts': String(r.attempts), 'X-Ims-Empty': r.empty ? '1' : '0', 'Cache-Control': 'public, max-age=60' }, cors) });
  },
};
