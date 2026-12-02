// Second end-to-end test: station workflow, auto selection, failed-request reporting, DST day. node tests/e2e2.mjs <base-url>
import { chromium } from '../../../../AppData/Local/TerrainLabGmaps/node_modules/playwright-core/index.mjs';
const BASE = process.argv[2] || 'http://localhost:8765/'; let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
const boot = async () => { await page.goto(BASE); await page.waitForFunction(() => /\d+ stations/.test(document.querySelector('#net').textContent), null, { timeout: 30000 }); };
const run = async () => { await page.evaluate(() => { document.querySelector('#progTxt').textContent = ''; }); await page.click('#run'); await page.waitForFunction(() => /Done/.test(document.querySelector('#progTxt').textContent), null, { timeout: 90000 }); };
const setT = async (a, b, iv = '0') => { await page.fill('#tFrom', a); await page.fill('#tTo', b); await page.dispatchEvent('#tTo', 'change'); await page.selectOption('#interval', iv); };
await boot();
// 1. station workflow: search, select, load, compare, gust kept separate
await page.fill('#q', 'shani'); await page.waitForTimeout(200);
ok(await page.locator('#stList li').count() >= 1, 'search "shani" lists stations');
await page.evaluate(() => { const A = window.IMS_APP; A.toggleSel(28); A.toggleSel(349); });
await page.click('#vars label:has-text("Gust")'); await setT('2026-11-30T20:00', '2026-12-01T05:00');
await run();
ok((await page.locator('#tab-charts canvas').count()) === 5, '5 charts (TD, RH, WS, WD, WSmax)');
await page.click('[data-t=table]'); const h = await page.locator('#dataTable th').allTextContents();
ok(h.some(x => x.startsWith('WS (')) && h.some(x => x.startsWith('WSmax (')), 'sustained wind and gust are separate columns');
const n = await page.locator('.tools .muted').first().textContent(); ok(/110 of 110/.test(n), `2 stations x 55 rows (${n})`);
await page.click('[data-t=coverage]'); const cov = await page.textContent('#tab-coverage');
ok(/SHANI/.test(cov) && /NEVATIM/.test(cov) && /Failed requests/.test(cov) && /none/.test(cov), 'coverage lists both stations; failed requests reported separately (none)');
ok(/WDmax|WSmax/.test(cov), 'coverage shows configured variables incl. gust');
// hourly aggregation
await setT('2026-11-30T20:00', '2026-12-01T05:00', '60'); await run(); await page.click('[data-t=table]');
ok((await page.locator('#dataTable tbody tr').count()) === 18, 'hourly: 9 buckets x 2 stations');
// 2. failed request is surfaced
await page.route('**/api/data/349*', r => r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"IMS request failed after 3 attempts (timeout)"}', headers: { 'Access-Control-Allow-Origin': '*', 'X-Attempts': '3' } }));
await page.evaluate(() => window.IMS_APP.S.cache.clear()); await setT('2026-11-30T20:00', '2026-12-01T05:00', '0'); await run(); await page.click('[data-t=coverage]');
const cov2 = await page.textContent('#tab-coverage'); console.log(cov2.replace(/\s+/g,' ').slice(0,400)); ok(/NEVATIM/.test(cov2) && /failed after 3 attempts/.test(cov2) && /502/.test(cov2), 'a failed request is listed with HTTP status, attempts and error');
await page.unroute('**/api/data/349*');
// 3. DST day (autumn change 25 Oct 2026 = 25 hours): native coverage expectation
await page.evaluate(() => { const A = window.IMS_APP; A.S.sel.clear(); A.toggleSel(28); }); await setT('2026-10-25T00:00', '2026-10-25T23:50'); await page.evaluate(() => window.IMS_APP.S.vars.clear()); await page.click('#vars label:has-text("Temperature")');
await run(); await page.click('[data-t=coverage]'); const c3 = await page.textContent('#tab-coverage'); const m = /TD[^0-9]*yes(\d+)(\d+)/.exec(c3.replace(/\s+/g, ''));
console.log(c3.replace(/\s+/g,' ').slice(0,700)); console.log('DST-day coverage text:', c3.replace(/\s+/g, ' ').match(/TD.{0,80}/)?.[0]);
// 4. automatic selection picks the 3 nearest eligible stations
await page.click('[data-mode=point]'); await page.fill('#coord', '31.35062, 35.013926'); await page.dispatchEvent('#coord', 'change'); await page.check('input[name=sm][value=auto]'); await page.waitForTimeout(500);
const auto = await page.evaluate(() => window.IMS_APP.S.contrib.map(c => c.name + ' ' + c.dist.toFixed(1)));
ok(auto.join('|') === 'SHANI 5.0|NEVATIM 18.4|ARAD 19.8', 'automatic = Shani, Nevatim, Arad (Lahav excluded: no wind sensors): ' + auto.join(', '));
await page.check('input[name=sm][value=count]'); await page.fill('#nCount', '5'); await page.dispatchEvent('#nCount', 'change'); await page.waitForTimeout(300);
ok((await page.evaluate(() => window.IMS_APP.S.contrib.length)) === 5, 'automatic with N=5 -> 5 stations');
ok(!errs.filter(e => !/tile|ERR_|net::|favicon|502|Failed to load resource/.test(e)).length, 'no page errors ' + JSON.stringify(errs.slice(0, 3)));
await browser.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
