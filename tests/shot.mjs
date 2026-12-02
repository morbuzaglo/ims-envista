import { chromium } from '../../../../AppData/Local/TerrainLabGmaps/node_modules/playwright-core/index.mjs';
const b = await chromium.launch({ channel: 'chrome', headless: true }); const p = await (await b.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
await p.goto(process.argv[2]); await p.waitForFunction(() => /\d+ stations/.test(document.querySelector('#net').textContent));
await p.click('[data-mode=point]'); await p.fill('#tFrom', '2026-11-30T20:00'); await p.fill('#tTo', '2026-12-01T05:00'); await p.dispatchEvent('#tTo', 'change'); await p.selectOption('#interval', '0');
await p.fill('#coord', '31.35062, 35.013926'); await p.dispatchEvent('#coord', 'change'); await p.click('#run'); await p.waitForFunction(() => /Done/.test(document.querySelector('#progTxt').textContent)); await p.waitForTimeout(1500);
await p.mouse.move(700, 700); await p.screenshot({ path: '_local/charts.png' });
await p.click('[data-t=method]'); await p.waitForTimeout(300); await p.screenshot({ path: '_local/method.png' }); await b.close();
