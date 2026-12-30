'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const fixtures = path.join(root, '.agent/artifacts/ushio-fixtures');
const base = process.env.USHIO_TEST_URL || 'http://127.0.0.1:8080';

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1365, height: 1000 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    const posts = [];
    page.on('pageerror', error => errors.push(error.message));
    context.on('request', request => { if (request.method() !== 'GET') posts.push(request.url()); });
    async function settled() {
      await page.waitForFunction(() => !document.getElementById('analyze').disabled, null, { timeout: 120000 });
    }
    async function analyze(name) {
      await page.locator('#source-files').setInputFiles(path.join(fixtures, name + '.xlsx'));
      await page.locator('#analyze').click();
      await settled();
    }
    await page.goto(base + '/ushio.html');
    await page.locator('#analyze').click();
    assert.match(await page.locator('#status').textContent(), /Pilih berkas/);
    assert.equal(await page.locator('#export').isDisabled(), true);
    await page.locator('#source-files').setInputFiles({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid') });
    await page.locator('#analyze').click();
    assert.match(await page.locator('#status').textContent(), /Format sumber/);
    await page.locator('#source-files').setInputFiles(path.join(fixtures, 'valid.xlsx'));
    await page.locator('#analyze').click();
    await page.locator('#cancel').click();
    await settled();
    assert.match(await page.locator('#status').textContent(), /dibatalkan/);
    await analyze('valid');
    assert.equal(await page.locator('#tag').textContent(), 'Siap diunduh');
    assert.deepEqual(await page.locator('.metrics strong').allTextContents(), ['1', '1', '3']);
    for (const summary of await page.locator('summary').all()) {
      await summary.click();
      assert.equal(await summary.evaluate(el => el.parentElement.open), true);
    }
    const basename = await page.evaluate(() => {
      const today = new Date();
      return String(today.getFullYear()) + String(today.getMonth() + 1).padStart(2, '0') + String(today.getDate()).padStart(2, '0') + '_Dachser_Ushio';
    });
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#export').click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), basename + '.xlsx');
    await download.saveAs(path.join(fixtures, 'browser-result.xlsx'));
    await settled();
    assert.equal(await page.locator('#downloads a').count(), 4);
    const expectedNames = [basename + '.xlsx', basename + '.zip', 'Laporan.html', 'Laporan.json'];
    for (const [index, link] of (await page.locator('#downloads a').all()).entries()) {
      const next = page.waitForEvent('download');
      await link.click();
      const file = await next;
      assert.equal(file.suggestedFilename(), expectedNames[index]);
      assert.equal(await file.failure(), null);
      await file.saveAs(path.join(fixtures, file.suggestedFilename()));
    }
    await page.locator('#invoices').fill('0229999999');
    assert.equal(await page.locator('#export').isDisabled(), true);
    assert.equal(await page.locator('#downloads a').count(), 0);
    await page.locator('#analyze').click();
    await settled();
    assert.equal(await page.locator('#errors').isVisible(), true);
    assert.match(await page.locator('#errors-list').textContent(), /Faktur SAP/);
    await page.locator('#invoices').fill('');
    await analyze('invalid');
    assert.match(await page.locator('#errors-list').textContent(), /tidak cocok/);
    assert.equal(await page.locator('#export').isDisabled(), true);
    await page.locator('#customer').selectOption('osram');
    await analyze('osram');
    assert.equal(await page.locator('#tag').textContent(), 'Siap diunduh');
    await page.locator('#customer').selectOption('ushio');
    await page.addScriptTag({ url: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js' });
    const book = JSON.parse(await fs.readFile(path.join(fixtures, 'valid.json'), 'utf8'));
    const legacy = await page.evaluate(book => {
      const workbook = XLSX.utils.book_new();
      for (const sheet of book.sheets) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([sheet.headers, ...sheet.rows]), sheet.name);
      return Array.from(new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'biff8' })));
    }, book);
    assert.ok(legacy.length > 0);
    await page.locator('#source-files').setInputFiles({ name: 'legacy.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from(legacy) });
    await page.locator('#analyze').click();
    await settled();
    assert.equal(await page.locator('#tag').textContent(), 'Siap diunduh');
    for (const width of [320, 390, 768, 1365]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'page overflow at ' + width);
    }
    await page.setViewportSize({ width: 1365, height: 1000 });
    await page.screenshot({ path: path.join(fixtures, 'desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(fixtures, 'mobile.png'), fullPage: true });
    await page.locator('.top a').click();
    await page.waitForURL('**/index.html');
    await page.locator('.seal[data-project=ops]').click();
    await page.locator('a.card[href="ushio.html"]').click();
    await page.waitForURL('**/ushio.html');
    const failure = await context.newPage();
    await context.route('https://cdn.jsdelivr.net/pyodide/**', route => route.abort());
    await failure.goto(base + '/ushio.html');
    await failure.locator('#source-files').setInputFiles(path.join(fixtures, 'valid.xlsx'));
    await failure.locator('#analyze').click();
    await failure.waitForFunction(() => !document.getElementById('analyze').disabled, null, { timeout: 30000 });
    assert.equal(await failure.locator('#status.error').isVisible(), true);
    await context.unroute('https://cdn.jsdelivr.net/pyodide/**');
    await failure.locator('#analyze').click();
    await failure.waitForFunction(() => !document.getElementById('analyze').disabled, null, { timeout: 120000 });
    assert.equal(await failure.locator('#tag').textContent(), 'Siap diunduh');
    assert.deepEqual(posts, []);
    assert.deepEqual(errors, []);
    console.log('PASS: inputs, cancel/retry, XLSX/XLS, both customers, SAP filter, reconciliation, Excel/ZIP/HTML/JSON downloads, network retry, hub link, 320/390/768/1365 layouts; no page errors or non-GET requests.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
