/**
 * 交互验证截图：展开侧栏 + 切换 Tab。用后即删。
 */
import { createRequire } from 'module';
const require2 = createRequire(
  'C:/Users/Administrator/.workbuddy/binaries/node/versions/22.23.4-6/node_modules/@playwright/cli/node_modules/'
);
const { chromium } = require2('playwright-core');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
await page.goto('http://[::1]:5174/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
await page.evaluate(() => {
  localStorage.setItem('ah_user', 'dev-preview');
  localStorage.setItem('ah-theme', 'dark');
  localStorage.setItem('ah:sidebar-collapsed', 'false'); // 展开态
});
await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
await page.waitForTimeout(2200);
await page.screenshot({ path: '.workbuddy/shot-shell-expanded.png' });

// 点击「对话」导航项（React 树内按钮）验证 onClick 桥接
const chatBtn = await page.$('.lg-sidebar-menu-button[title="对话"]');
if (chatBtn) {
  await chatBtn.click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '.workbuddy/shot-chat.png' });
  console.log('chat clicked OK');
} else {
  console.log('chat button NOT FOUND');
}
console.log('pageerrors:', errors.length ? errors : 'none');
await browser.close();
process.exit(0);
