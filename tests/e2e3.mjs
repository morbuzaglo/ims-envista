// Google Maps link input + future-date handling. node tests/e2e3.mjs <base-url>
import { chromium } from '../../../../AppData/Local/TerrainLabGmaps/node_modules/playwright-core/index.mjs';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const b = await chromium.launch({ channel: 'chrome', headless: true }); const p = await (await b.newContext({ viewport: { width: 1400, height: 950 } })).newPage();
await p.goto(process.argv[2]); await p.waitForFunction(() => /\d+ stations/.test(document.querySelector('#net').textContent));
await p.click('[data-mode=point]');
await p.fill('#coord', 'https://maps.app.goo.gl/CtQWXJWBnExjGiXg8?g_st=ic'); await p.dispatchEvent('#coord', 'change');
await p.waitForFunction(() => window.IMS_APP.S.point, null, { timeout: 20000 });
const pt = await p.evaluate(() => window.IMS_APP.S.point); ok(Math.abs(pt.lat - 31.777922) < 1e-5 && Math.abs(pt.lon - 35.105678) < 1e-5, 'short Google Maps link -> ' + JSON.stringify(pt));
ok((await p.inputValue('#coord')) === '31.777922, 35.105678', 'field shows the resolved coordinates');
await p.fill('#coord', 'https://www.google.com/maps/place/X/@31.5,35.0,15z/data=!3d31.2!4d34.9'); await p.dispatchEvent('#coord', 'change'); await p.waitForTimeout(500);
ok((await p.inputValue('#coord')) === '31.2, 34.9', 'long Google Maps link parsed in the browser (no proxy needed)');
// future dates (IMS answers 200 with an empty body)
await p.fill('#tFrom', '2026-12-08T20:00'); await p.fill('#tTo', '2026-12-09T05:00'); await p.dispatchEvent('#tTo', 'change');
await p.check('input[name=sm][value=auto]'); await p.evaluate(() => { document.querySelector('#progTxt').textContent = ''; }); await p.click('#run');
await p.waitForFunction(() => /Done/.test(document.querySelector('#progTxt').textContent), null, { timeout: 60000 }); await p.click('[data-t=coverage]');
const t = await p.textContent('#tab-coverage'); ok(/Failed requests\s*none/.test(t) && /no data at all/.test(t), 'future range: no failed requests, explained as empty IMS response');
await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
