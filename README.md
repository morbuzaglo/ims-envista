# IMS Data Explorer

Explore, chart and export Israel Meteorological Service (IMS Envista) observations. Static frontend on GitHub Pages + a small Cloudflare Worker proxy that holds the API token.

**Live:** https://morbuzaglo.github.io/ims-envista/

## Workflows
1. **Station observations** – search/select stations (list or map), pick variables and an Israel-time range, load. Shows what each station is *configured* to measure vs what it *reported*, coverage, gaps and failed requests separately, synchronized charts, a searchable table, CSV/Excel export.
2. **Coordinate estimate** – paste or click a lat/lon; contributing stations are chosen automatically (3 nearest eligible within 40 km), automatically with N stations, or manually. Inverse-distance weighting (power adjustable, default 2); wind is interpolated through u/v components (meteorological "from" direction). Calm and missing data are explicit; every estimate lists its method, contributors, weights, IMS status flags and the inputs' disagreement. Elevation correction is **not** applied.

## Architecture / secrets
- `docs/` – the frontend (GitHub Pages, branch `main`, folder `/docs`). `docs/config.js` only contains the proxy URL.
- `worker/` – Cloudflare Worker `ims-proxy`: read-only whitelist (`/api/stations`, `/api/data/:id?from=YYYY-MM-DD&to=YYYY-MM-DD`, `to` exclusive, max 32 days), adds `Authorization: ApiToken …`, retries 3×, CORS limited to the Pages origin. **The token exists only as the Worker secret `IMS_TOKEN`** (`printf %s "$TOKEN" | npx wrangler secret put IMS_TOKEN`; no trailing newline!). It is never in the frontend, repo, logs or exports.
- IMS has no IPv6; the Worker reaches the IPv4-only host, and the Python tools force IPv4.
- `tools/` – the original Python scripts (`ims_download.py`, point interpolation, wind GIF, KML).

## Data semantics worth knowing
- IMS 10-minute stamps close their interval; the daily endpoint covers (00:00, 24:00]. The range endpoint's `to` date is exclusive (the app asks for end date + 1).
- Stamps carry real UTC offsets (+02:00 / +03:00); everything is stored as epoch ms and displayed in Asia/Jerusalem.
- Coarser intervals: mean (TD, RH, WS…), sum (Rain), max (WSmax, TDmax), min (TDmin), vector mean (WD). A bucket must lie fully inside the range and have ≥ half its samples valid.

## Tests
`node tests/unit.mjs` (pure logic) · `node tests/e2e.mjs <url>` (reproduces 31.35062, 35.013926 for 30 Nov 20:00 – 1 Dec 05:00 against `tests/fixtures/workbook.xlsx`, checks CSV/XLSX equal the table) · `node tests/e2e2.mjs <url>`. They need a local static server on :8765 (`python -m http.server 8765 -d docs`) or a URL, plus Playwright with Chrome.
