/**
 * 临时截图脚本 v2：预置本地会话（绕过登录）进入控制台壳层截图。
 * 用法：node screenshot-app.mjs <url> <out.png> [w] [h] [theme] [hashPath]
 */
import { createRequire } from 'module';
const require2 = createRequire(
  'C:/Users/Administrator/.workbuddy/binaries/node/versions/22.23.4-6/node_modules/@playwright/cli/node_modules/'
);
const { chromium } = require2('playwright-core');

const [, , url = 'http://[::1]:5174/', out = 'shot.png', w = '1440', h = '900', theme = 'dark'] =
  process.argv;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-device-scale-factor=1']
});
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) } });
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[console.error]', m.text().slice(0, 400));
});
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
await page.evaluate((t) => {
  localStorage.setItem('ah_user', 'dev-preview');
  localStorage.setItem('ah-theme', t);
  document.documentElement.setAttribute('data-theme', t);
}, theme);
// 重新加载使 main.ts 走 mountApp 分支
await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
await page.waitForTimeout(2500);
await page.screenshot({ path: out, fullPage: false });
console.log('saved', out);
await browser.close();
process.exit(0);
