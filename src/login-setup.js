import { chromium } from 'playwright';
import { mkdir, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { config } from './config.js';

const browser = await chromium.launch({ headless: false, slowMo: config.slowMo });
const context = await browser.newContext();
const page = await context.newPage();
const rl = createInterface({ input, output });

try {
  await page.goto(config.baseUrl, { waitUntil: 'domcontentloaded' });
  console.log('Browser sudah terbuka. Login manual ke akun Logam Mulia.');
  console.log('Selesaikan OTP/CAPTCHA/verifikasi secara manual jika muncul.');
  console.log('Pastikan nama akun/profil terlihat sebelum menyimpan session.');
  await rl.question('Setelah sudah login penuh, tekan Enter di terminal ini untuk menyimpan session...');

  await page.waitForLoadState('domcontentloaded').catch(() => {});
  const cookies = await context.cookies();
  const localStorageKeys = await page.evaluate(() => Object.keys(window.localStorage || {})).catch(() => []);

  await mkdir('storage', { recursive: true });
  await context.storageState({ path: config.storageState });
  const file = await stat(config.storageState);

  console.log(`Session tersimpan ke ${config.storageState}`);
  console.log(`Cookies tersimpan: ${cookies.length}`);
  console.log(`LocalStorage keys: ${localStorageKeys.length}`);
  console.log(`Ukuran file session: ${file.size} bytes`);
  console.log(`URL terakhir saat disimpan: ${page.url()}`);
} finally {
  rl.close();
  await browser.close();
}
