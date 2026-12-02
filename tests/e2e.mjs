// End-to-end test of a running site: node tests/e2e.mjs <base-url>
// Reproduces the 31.35062, 35.013926 case, compares with tests/fixtures/workbook.json, checks CSV/XLSX == displayed table.
import { chromium } from '../../../../AppData/Local/TerrainLabGmaps/node_modules/playwright-core/index.mjs';
import fs from 'fs'; import { fileURLToPath } from 'url'; import { execFileSync } from 'child_process';
const BASE = process.argv[2] || 'http://localhost:8765/';
const PY = process.env.LOCALAPPDATA.split(String.fromCharCode(92)).join('/') + '/BadgeForge/venv/Scripts/python.exe';
const wb = JSON.parse(fs.readFileSync(new URL('./fixtures/workbook.json', import.meta.url)));
const dl = fileURLToPath(new URL('../_local/dl/', import.meta.url)); fs.mkdirSync(dl, { recursive: true });
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 950 }, acceptDownloads: true })).newPage();
const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto(BASE); await page.waitForFunction(() => /\d+ stations/.test(document.querySelector('#net').textContent), null, { timeout: 30000 });
ok(true, 'stations loaded: ' + await page.textContent('#net'));
await page.click('[data-mode=point]');
await page.fill('#tFrom', '2026-11-30T20:00'); await page.fill('#tTo', '2026-12-01T05:00');
await page.selectOption('#interval', '0');
await page.fill('#coord', '31.35062, 35.013926'); await page.dispatchEvent('#coord', 'change');
await page.check('input[name=sm][value=manual]');
await page.evaluate(() => [28, 349, 29].forEach(id => window.IMS_APP.toggleSel(id)));
await page.click('#run'); await page.waitForFunction(() => /Done/.test(document.querySelector('#progTxt').textContent), null, { timeout: 90000 });
await page.click('[data-t=table]');
const shown = await page.evaluate(() => { const t = document.querySelector('#dataTable'); const h = [...t.querySelectorAll('th')].map(x => x.textContent); return { h, rows: [...t.querySelectorAll('tbody tr')].map(r => [...r.querySelectorAll('td')].map(x => x.textContent)) }; });
ok(shown.rows.length === 55, `55 rows displayed (${shown.rows.length})`);
const col = n => shown.h.findIndex(x => x.startsWith(n));
const ci = { TD: col('TD'), RH: col('RH'), WS: col('WS ('), WD: col('WD (') };
let maxd = { TD: 0, RH: 0, WS: 0, WD: 0 };
shown.rows.forEach((r, i) => { const w = wb[i]; if (r[0] !== w.t) ok(false, 'time mismatch ' + r[0] + ' ' + w.t); for (const k in ci) { let d = Math.abs(+r[ci[k]] - w[k]); if (k === 'WD') d = Math.min(d, 360 - d); maxd[k] = Math.max(maxd[k], d); } });
console.log('max |app - workbook| per variable:', JSON.stringify(maxd));
ok(maxd.TD <= 0.0101 && maxd.RH <= 0.0101 && maxd.WS <= 0.0101 && maxd.WD <= 0.11, 'app matches the existing workbook (rounding-level differences only)');
const [d1] = await Promise.all([page.waitForEvent('download'), page.click('#exCsv')]); await d1.saveAs(dl + 'out.csv');
const [d2] = await Promise.all([page.waitForEvent('download'), page.click('#exXlsx')]); await d2.saveAs(dl + 'out.xlsx');
const csv = fs.readFileSync(dl + 'out.csv', 'utf8').replace(/^\ufeff/, '').split('\n').filter(l => !l.startsWith('#') && l);
const hdr = csv[0].split(','); ok(csv.length - 1 === 55 && JSON.stringify(hdr) === JSON.stringify(shown.h), 'CSV header/rows equal the table');
let same = true; csv.slice(1).forEach((l, i) => { const c = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map(s => s.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')); shown.rows[i].forEach((v, j) => { const e = v === '–' ? '' : v; if (c[j] !== e) { same = false; if (same === false && fails < 5) console.log('diff', i, j, c[j], e); } }); });
ok(same, 'every CSV value equals the displayed value');
const out = execFileSync(PY, ['-I', '-c', `
import pandas as pd, json, sys
x = pd.read_excel(r'${dl.split(String.fromCharCode(92)).join('/')}out.xlsx', sheet_name=None, dtype=str, keep_default_na=False)
print(json.dumps({'sheets': list(x), 'est': x['Estimate'].values.tolist(), 'cols': list(x['Estimate'].columns)}))`], { encoding: 'utf8' });
const xl = JSON.parse(out); console.log('xlsx sheets:', xl.sheets.join(', '));
ok(JSON.stringify(xl.cols) === JSON.stringify(shown.h), 'XLSX columns equal the table');
ok(xl.est.every((r, i) => r.every((v, j) => (shown.rows[i][j] === '–' ? '' : shown.rows[i][j]) === v || (Math.abs(+v - +shown.rows[i][j]) < 1e-9))), 'every XLSX value equals the displayed value');
ok(!errs.filter(e => !/tile|favicon|ERR_|net::/.test(e)).length, 'no page errors ' + JSON.stringify(errs.slice(0, 3)));
await page.screenshot({ path: fileURLToPath(new URL('../_local/e2e.png', import.meta.url)) });
await browser.close(); console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
