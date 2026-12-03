/**
 * 临时截图脚本：用 playwright-core + 已下载的 chromium-1223 对 dev server 截图。
 * 用法：node screenshot.mjs <url> <out.png> [width] [height] [theme] [clickSelector]
 */
import { createRequire } from 'module';
const require2 = createRequire('C:/Users/Administrator/.workbuddy/binaries/node/versions/22.23.4-6/node_modules/@playwright/cli/node_modules/');
const { chromium } = require2('playwright-core');

const [, , url = 'http://localhost:5174/', out = 'shot.png', w = '1440', h = '900', theme = 'dark'] = process.argv;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-device-scale-factor=1']
});
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) } });
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[console.error]', m.text().slice(0, 200));
});
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
try {
  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
} catch {
  await page.waitForTimeout(3000);
}
await page.evaluate((t) => {
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem('ah-theme', t); } catch {}
}, theme);
await page.waitForTimeout(1200);
await page.screenshot({ path: out, fullPage: false });
console.log('saved', out);
await browser.close();
process.exit(0);
