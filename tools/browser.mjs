import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium } from 'playwright-core';
import manifest from './site.json' with { type: 'json' };
const allow = new Set([...manifest.source, ...Object.keys(manifest.assets)]);
const types = {
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};
const server = createServer(async (req, res) => {
  try {
    const name =
      decodeURIComponent(new URL(req.url, 'http://localhost').pathname.slice(1)) || 'index.html';
    const file = allow.has(name)
      ? '_site/' + name
      : ['tests/browser-smoke.html', 'tests/browser-smoke.mjs'].includes(name)
        ? name
        : null;
    if (!file) return res.writeHead(404).end();
    const data = await readFile(file);
    res
      .writeHead(200, { 'Content-Type': types[extname(name)] || 'application/octet-stream' })
      .end(data);
  } catch {
    res.writeHead(400).end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1300 },
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const origin = 'http://127.0.0.1:' + server.address().port;
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (
      !url.protocol.startsWith('http') ||
      (url.origin === origin && route.request().method() === 'GET')
    )
      return route.continue();
    errors.push('Unexpected request ' + url.origin);
    return route.abort();
  });
  if (process.argv.includes('--excel')) {
    await mkdir('test-results', { recursive: true });
    await page.exposeFunction('captureTestWorkbook', (bytes) =>
      writeFile('test-results/synthetic-export.xlsx', Buffer.from(bytes)),
    );
  }
  await page.goto(origin + '/tests/browser-smoke.html');
  if (process.argv.includes('--ocr')) await (await import('./ocr-check.mjs')).runOcrCheck(page);
  await page.click('#start');
  await page.waitForFunction(
    () => /PASS|FAIL/.test(document.querySelector('#report').innerText),
    null,
    { timeout: 150000 },
  );
  const report = await page.innerText('#report');
  console.log(report.slice(-700));
  if (!report.includes('PASS') || errors.length)
    throw Error('Browser checks failed ' + errors.join(', '));
} finally {
  await browser?.close();
  server.close();
}
