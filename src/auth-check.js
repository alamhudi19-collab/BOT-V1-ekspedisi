import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { config } from './config.js';

if (!existsSync(config.storageState)) {
  throw new Error(`Auth state not found at ${config.storageState}. Run: npm run login`);
}

const browser = await chromium.launch({ headless: false, slowMo: config.slowMo });
const context = await browser.newContext({ storageState: config.storageState });
const page = await context.newPage();

try {
  await page.goto(config.productUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const cookies = await context.cookies();
  const bodyText = await page.locator('body').innerText().catch(() => '');

  console.log(`Loaded URL: ${page.url()}`);
  console.log(`Cookies loaded: ${cookies.length}`);
  console.log('Page hints:');
  for (const line of bodyText.split(/\r?\n/).map((item) => item.trim()).filter(Boolean).slice(0, 30)) {
    console.log(`- ${line}`);
  }

  console.log('Browser dibiarkan terbuka 20 detik untuk inspeksi visual...');
  await page.waitForTimeout(20000);
} finally {
  await browser.close();
}
