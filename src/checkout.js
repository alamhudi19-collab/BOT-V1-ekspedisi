import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { config } from './config.js';
import { selectors } from './selectors.js';
import { buildTelegramMessage, parseFinalPaymentInfo, sendTelegramNotification } from './telegram.js';

const runId = new Date().toISOString().replace(/[:.]/g, '-');
const logLines = [];
let lastLocationRefreshAt = 0;

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  logLines.push(line);
  console.log(line);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function millisecondsUntilLocalTime(timeText) {
  if (!timeText) return 0;
  const [hours, minutes, seconds] = timeText.split(':').map((part) => Number.parseInt(part, 10));
  const now = new Date();
  const target = new Date(now);
  target.setHours(hours, minutes, seconds, 0);
  return Math.max(0, target.getTime() - now.getTime());
}

function formatWaitTime(ms) {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

async function waitForCheckoutWindow() {
  const waitMs = millisecondsUntilLocalTime(config.checkoutNotBefore);
  if (!waitMs) {
    if (config.checkoutNotBefore) log(`Checkout window ${config.checkoutNotBefore} already open; continuing immediately.`);
    return;
  }

  log(`Stock target found before checkout window. Waiting ${formatWaitTime(waitMs)} until ${config.checkoutNotBefore} local time, then continuing without stock recheck.`);
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(Math.min(1000, deadline - Date.now()));
  }
  log(`Checkout window ${config.checkoutNotBefore} reached; continuing checkout now.`);
}

function randomDelay(maxMs) {
  const max = Math.max(0, Number(maxMs) || 0);
  return max ? Math.floor(Math.random() * max) : 0;
}

function stockPollDelay() {
  return Math.max(0, config.stockPollMs) + randomDelay(config.stockPollJitterMs);
}

async function waitForLocationRefreshBudget() {
  const minDelay = Math.max(0, config.minLocationRefreshMs) + randomDelay(config.stockPollJitterMs);
  const elapsed = Date.now() - lastLocationRefreshAt;
  const waitMs = minDelay - elapsed;
  if (waitMs > 0) {
    log(`Waiting ${waitMs}ms before next location refresh to keep polling controlled.`);
    await sleep(waitMs);
  }
}

async function firstVisible(page, candidates, timeout = 1500) {
  const deadline = Date.now() + Math.max(0, timeout);

  while (Date.now() <= deadline) {
    for (const selector of candidates) {
      try {
        const locator = page.locator(selector).first();
        if (await locator.isVisible()) return { locator, selector };
      } catch {}
    }

    await sleep(50);
  }

  return null;
}

async function waitForDomQuiet(page, quietMs = config.domQuietMs, timeout = config.uiReadyTimeoutMs) {
  if (quietMs <= 0 || timeout <= 0) return true;

  return page.evaluate(({ quietMs, timeout }) => new Promise((resolve) => {
    let done = false;
    let lastMutationAt = Date.now();
    let observer = null;

    const finish = (ok) => {
      if (done) return;
      done = true;
      if (observer) observer.disconnect();
      clearInterval(interval);
      clearTimeout(timer);
      resolve(ok);
    };

    const interval = setInterval(() => {
      if (Date.now() - lastMutationAt >= quietMs) finish(true);
    }, 50);
    const timer = setTimeout(() => finish(false), timeout);

    try {
      observer = new MutationObserver(() => {
        lastMutationAt = Date.now();
      });
      observer.observe(document.documentElement, {
        attributes: true,
        childList: true,
        characterData: true,
        subtree: true
      });
    } catch {
      finish(false);
    }
  }), { quietMs, timeout }).catch(() => false);
}

async function waitForLoadersToClear(page, timeout = config.uiReadyTimeoutMs) {
  const selectorText = selectors.loadingIndicators.join(', ');
  if (!selectorText) return true;

  return page.waitForFunction((selector) => {
    const isVisible = (element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity || 1) > 0.01
        && rect.width > 0
        && rect.height > 0;
    };

    return [...document.querySelectorAll(selector)].filter(isVisible).length === 0;
  }, selectorText, { timeout }).then(() => true).catch(() => false);
}

async function waitForUiReady(page, label, timeout = config.uiReadyTimeoutMs) {
  await page.waitForLoadState('domcontentloaded', { timeout }).catch(() => {});
  if (config.networkIdleAfterAction) {
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeout, 2000) }).catch(() => {});
  }

  const loadersCleared = await waitForLoadersToClear(page, Math.min(timeout, config.uiReadyTimeoutMs));
  const domQuiet = await waitForDomQuiet(page, config.domQuietMs, Math.min(timeout, config.uiReadyTimeoutMs));

  if (!loadersCleared || !domQuiet) {
    log(`${label} still had page activity after adaptive wait; continuing with marker checks.`);
  }
}

async function waitIfProtectionPage(page) {
  const protection = await page.evaluate(() => {
    const text = (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 3000);
    const title = document.title || '';
    const hasChallengeElement = Boolean(document.querySelector('[class*="cf-"], #cf-challenge-running, .cf-browser-verification, .cf-turnstile'));
    const hasChallengeText = /cloudflare|checking your browser|just a moment|verify you are human|cf-ray|turnstile/i.test(`${title} ${text}`);
    return hasChallengeElement || hasChallengeText;
  }).catch(() => false);

  if (!protection) return false;

  log(`Protection/challenge page detected. Waiting ${config.protectionBackoffMs}ms without bypass attempts.`);
  await snapshot(page, 'debug-protection-page');
  await sleep(config.protectionBackoffMs);
  return true;
}

async function waitForAnyMarker(page, markers, label, timeout = config.pageReadyTimeoutMs) {
  const deadline = Date.now() + timeout;
  const locator = page.getByText(markers).first();

  while (Date.now() < deadline) {
    if (await locator.isVisible().catch(() => false)) return true;
    await handleTransactionPurpose(page).catch(() => {});
    await waitForUiReady(page, `${label} marker wait`, Math.min(1000, Math.max(250, deadline - Date.now())));
    await sleep(100);
  }

  await snapshot(page, `debug-${label.replace(/[^a-z0-9]+/gi, '-')}-marker-missing`);
  const bodyText = await page.locator('body').innerText().catch(() => '');
  log(`${label} marker not found. Page text sample: ${bodyText.replace(/\s+/g, ' ').slice(0, 900)}`);
  throw new Error(`${label} marker did not appear within ${timeout}ms.`);
}

async function settleAfterAction(page, label, timeout = config.actionTimeoutMs) {
  await waitForUiReady(page, label, timeout);
  if (config.actionSettleMs > 0) {
    await page.waitForTimeout(config.actionSettleMs).catch(() => {});
  }
  log(`${label} settled.`);
}
async function clickFirst(page, candidates, label) {
  const found = await firstVisible(page, candidates);
  if (!found) throw new Error(`Could not find ${label}. Tried: ${candidates.join(', ')}`);
  log(`Clicking ${label}: ${found.selector}`);
  await clickLocator(page, found.locator, label);
}

async function clickLocator(page, locator, label, { forceFallback = true } = {}) {
  await waitForUiReady(page, `before ${label}`, config.uiReadyTimeoutMs);
  await locator.scrollIntoViewIfNeeded().catch(() => {});

  try {
    await locator.click({ timeout: config.actionTimeoutMs });
    return;
  } catch (error) {
    if (!forceFallback) throw error;
    log(`Normal click for ${label} did not complete quickly; retrying with force fallback.`);
    await waitForUiReady(page, `before forced ${label}`, Math.min(config.uiReadyTimeoutMs, 1500));
    await locator.click({ force: true, timeout: Math.min(config.actionTimeoutMs, 1500) });
  }
}

async function clickLocatorNoWait(page, locator, label) {
  await waitForUiReady(page, `before ${label}`, Math.min(config.uiReadyTimeoutMs, 1000));
  await locator.scrollIntoViewIfNeeded().catch(() => {});

  const clickedByDom = await locator.evaluate((element) => {
    element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    element.click();
    return true;
  }).catch(() => false);

  if (clickedByDom) return;

  await locator.click({ force: true, noWaitAfter: true, timeout: Math.min(config.actionTimeoutMs, 1000) }).catch((error) => {
    log(`${label} fire-and-forget click did not settle cleanly; continuing to target marker wait: ${error.message}`);
  });
}

async function fillIfPresent(page, candidates, value, label) {
  if (!value) return false;
  const found = await firstVisible(page, candidates, 750);
  if (!found) return false;
  log(`Filling ${label}`);
  await found.locator.fill(value);
  return true;
}

async function handleTransactionPurpose(page, timeout = config.optionalPopupTimeoutMs) {
  const modal = await firstVisible(page, selectors.transactionPurposeModal, timeout);
  if (!modal) {
    log('Transaction purpose popup did not appear; continuing.');
    return false;
  }

  log('Transaction purpose popup appeared.');

  if (config.transactionPurpose) {
    const select = page.locator('.modal select, [role="dialog"] select, select').first();
    if (await select.count()) {
      try {
        await select.selectOption({ label: config.transactionPurpose });
        log(`Selected transaction purpose: ${config.transactionPurpose}`);
      } catch {
        log('Purpose select exists, but exact label was not selectable; keeping current value.');
      }
    } else {
      const dropdown = page.locator('.modal .select2-selection, [role="dialog"] .select2-selection').first();
      if (await dropdown.count()) {
        await dropdown.click();
        const option = page.getByText(config.transactionPurpose, { exact: false }).last();
        await option.click({ timeout: 3000 }).catch(() => log('Purpose dropdown option not found; keeping current value.'));
      }
    }
  }

  const confirm = await firstVisible(page, selectors.transactionPurposeConfirmButtons, 2500);
  if (confirm) {
    log(`Clicking transaction purpose confirm: ${confirm.selector}`);
    await confirm.locator.click({ force: true });
  } else {
    await snapshot(page, 'debug-transaction-purpose-confirm-missing');
    const modalText = await page.locator('.modal, [role="dialog"]').first().innerText().catch(() => '');
    log(`Transaction purpose modal text: ${modalText}`);
    throw new Error(`Could not find transaction purpose confirm. Tried: ${selectors.transactionPurposeConfirmButtons.join(', ')}`);
  }
  await settleAfterAction(page, 'transaction purpose confirm');
  return true;
}

async function pageHasBranch(page) {
  if (!config.branchName) return true;
  const branchText = page.getByText(config.branchName, { exact: false }).first();
  return (await branchText.count()) > 0 && (await branchText.isVisible().catch(() => false));
}

async function closeLocationModalIfOpen(page) {
  const closeButton = page.locator('.modal button.close, .modal .close, .modal [aria-label*="close" i], .modal [data-dismiss="modal"], [role="dialog"] button.close, [role="dialog"] .close, [role="dialog"] [aria-label*="close" i], [role="dialog"] [data-dismiss="modal"]').first();
  if (await closeButton.count()) {
    await closeButton.click({ force: true }).catch(() => {});
    await page.waitForTimeout(Math.min(config.locationRefreshSettleMs, 500)).catch(() => {});
    return;
  }

  await page.evaluate(() => {
    const modals = [...document.querySelectorAll('.modal, [role="dialog"]')];
    for (const modal of modals) {
      const controls = [...modal.querySelectorAll('button, a, [role="button"], span, i')];
      const target = controls.find((control) => /^(x|×)$/i.test((control.innerText || control.textContent || '').trim()));
      if (target) {
        target.click();
        return true;
      }
    }
    return false;
  }).catch(() => false);
  await page.waitForTimeout(Math.min(config.locationRefreshSettleMs, 500)).catch(() => {});
}

function normalizeLocationText(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function modalHasUsableLocation(page) {
  const modal = page.locator('.modal, [role="dialog"]').filter({ hasText: /Ubah lokasi Butik|Ubah Lokasi Butik/i }).first();
  if (!(await modal.count())) return false;

  const expected = normalizeLocationText(config.branchName);
  const expectedParts = expected.split(' ').filter((part) => part.length > 2);
  const values = await modal.locator('input, textarea, select').evaluateAll((elements) => elements.map((element) => {
    if (element.tagName === 'SELECT') {
      return element.options?.[element.selectedIndex]?.text || element.value || '';
    }
    return element.value || element.getAttribute('value') || element.innerText || '';
  })).catch(() => []);
  const modalText = await modal.innerText().catch(() => '');
  const combined = normalizeLocationText([...values, modalText].join(' '));

  if (!combined) return false;
  if (expected && expectedParts.filter((part) => combined.includes(part)).length >= Math.min(4, expectedParts.length)) return true;
  return /belm/.test(combined) && /pengiriman/.test(combined) && /ekspedisi/.test(combined);
}
async function chooseBranchFromOpenModal(page) {
  for (const selector of selectors.branchControls) {
    const control = page.locator(`.modal ${selector}, [role="dialog"] ${selector}`).first();
    if (await control.count()) {
      try {
        await control.selectOption({ label: config.branchName });
        log(`Selected branch in location modal via ${selector}`);
        return true;
      } catch {}
    }
  }

  const modal = page.locator('.modal, [role="dialog"]').filter({ hasText: /Ubah lokasi Butik|Ubah Lokasi Butik/i }).first();
  const branchOption = modal.getByText(config.branchName, { exact: false }).first();
  if (await branchOption.count()) {
    const visible = await branchOption.isVisible().catch(() => false);
    if (visible) {
      await branchOption.click({ force: true });
      log('Selected branch in location modal by visible text.');
      return true;
    }
  }

  const textInput = modal.locator('input[type="text"], input:not([type]), .select2-search__field').first();
  if (await textInput.count()) {
    await textInput.click({ force: true });
    await textInput.fill(config.branchName).catch(async () => {
      await textInput.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A').catch(() => {});
      await textInput.type(config.branchName, { delay: 15 });
    });
    const searchedOption = page.getByText(config.branchName, { exact: false }).last();
    if (await searchedOption.count()) {
      await searchedOption.click({ force: true }).catch(() => {});
      log('Selected branch after typing in location modal.');
      return true;
    }
  }

  return false;
}

async function openLocationModal(page) {
  const openButton = await firstVisible(page, selectors.locationButtons, 1500);
  if (!openButton) {
    log('Ubah Lokasi button not visible yet.');
    return false;
  }

  log(`Clicking location change: ${openButton.selector}`);
  await clickLocatorNoWait(page, openButton.locator, 'location change');
  const modal = await firstVisible(page, selectors.locationModal, 3000);
  if (!modal) {
    log('Location modal did not appear after clicking Ubah Lokasi.');
    return false;
  }
  return true;
}

async function clickLocationSave(page, debugName = 'debug-location-save-missing') {
  const clicked = await page.evaluate(() => {
    const containers = [...document.querySelectorAll('.modal, [role="dialog"], body')];
    for (const container of containers) {
      const buttons = [...container.querySelectorAll('button, input[type="submit"], input[type="button"], a, [role="button"]')];
      const target = buttons.find((button) => /SIMPAN\s+PERUBAHAN|Simpan\s+Perubahan/i.test(button.innerText || button.value || button.textContent || ''));
      if (target) {
        target.scrollIntoView({ block: 'center', inline: 'center' });
        target.click();
        return true;
      }
    }
    return false;
  });

  if (clicked) {
    log('Saving location change by DOM text match.');
  } else {
    const saveButton = await firstVisible(page, selectors.locationSaveButtons, Math.min(config.actionTimeoutMs, 500));
    if (!saveButton) {
      await snapshot(page, debugName);
      const modalText = await page.locator('.modal, [role="dialog"]').first().innerText().catch(() => '');
      log(`Location modal text: ${modalText}`);
      throw new Error(`Location save button not found. Tried: ${selectors.locationSaveButtons.join(', ')}`);
    }

    log(`Saving location change: ${saveButton.selector}`);
    await saveButton.locator.click({ force: true });
  }

  lastLocationRefreshAt = Date.now();
  await settleAfterAction(page, 'location save');
  await page.waitForTimeout(config.locationRefreshSettleMs).catch(() => {});
  await page.locator('.modal:visible, [role="dialog"]:visible').first().waitFor({ state: 'hidden', timeout: config.actionTimeoutMs }).catch(() => {});
}

async function chooseBranch(page) {
  if (!config.branchName) return true;

  log(`Looking for branch option: ${config.branchName}`);
  if (await pageHasBranch(page)) {
    log('Branch is visible on page.');
    return true;
  }

  for (const selector of selectors.branchControls) {
    const control = page.locator(selector).first();
    if (await control.count()) {
      try {
        await control.selectOption({ label: config.branchName });
        log(`Selected branch via ${selector}`);
        return true;
      } catch {}
    }
  }

  const opened = await openLocationModal(page);
  if (!opened) return false;

  const selected = await chooseBranchFromOpenModal(page);
  if (!selected) {
    log(`Branch is not available in location modal yet: ${config.branchName}`);
    await snapshot(page, 'debug-location-branch-missing');
    await closeLocationModalIfOpen(page);
    return false;
  }

  await clickLocationSave(page, 'debug-location-save-missing');

  if (await pageHasBranch(page)) {
    log('Branch was saved and is visible on page.');
    return true;
  }

  log('Branch save completed, but branch is not visible on page yet.');
  return false;
}
async function refreshStockByLocation(page) {
  if (!config.refreshStockViaLocation || !config.branchName) return false;

  const maxAttempts = config.locationEmptyModalRetry ? config.locationEmptyModalMaxAttempts : 1;
  const unlimitedAttempts = config.locationEmptyModalRetry && maxAttempts <= 0;
  let attempt = 1;

  await waitForLocationRefreshBudget();

  while (unlimitedAttempts || attempt <= Math.max(1, maxAttempts)) {
    log(`Refreshing stock through Ubah Lokasi flow, attempt ${attempt}.`);
    const opened = await openLocationModal(page);
    if (!opened) return false;

    const hasCurrentLocation = await modalHasUsableLocation(page);
    if (hasCurrentLocation) {
      log('Using current location already shown in modal for stock refresh.');
    } else {
      log('Location modal has no target branch shown yet; closing and reopening Ubah Lokasi.');
      await closeLocationModalIfOpen(page);

      if (!unlimitedAttempts && attempt >= Math.max(1, maxAttempts)) {
        await snapshot(page, 'debug-location-refresh-branch-missing');
        return false;
      }

      await page.waitForTimeout(config.locationEmptyModalRetryMs).catch(() => {});
      attempt += 1;
      continue;
    }

    await clickLocationSave(page, 'debug-location-refresh-save-missing');
    return true;
  }

  return false;
}

function targetProductText(item = config.orderItems[0]) {
  return item?.targetText || item?.productName || '';
}

function describeOrderItems(items) {
  return items.map((item) => `${targetProductText(item)} x ${item.quantity}`).join(', ') || '(none)';
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function productTextRegex(item = config.orderItems[0]) {
  if (item?.gram) {
    return new RegExp(`Emas\\s+Batangan\\s*-\\s*${escapeRegex(item.gram)}\\s*gr\\b`, 'i');
  }

  const target = targetProductText(item);
  return target ? new RegExp(escapeRegex(target).replace(/\\s+/g, '\\s+'), 'i') : /.*/;
}

function productScope(page, item = config.orderItems[0]) {
  const target = targetProductText(item);
  if (!target) return page.locator('body');

  const text = productTextRegex(item);
  const withInput = page.locator('tr, li, .product-item, .produk-item, .cart-item, .item-product, .row:has(input[type="number"]), div:has(> input[type="number"])', {
    hasText: text
  }).filter({ has: page.locator(selectors.quantityInputs.join(', ')) }).first();

  const withoutInput = page.locator('tr, li, .product-item, .produk-item, .cart-item, .item-product, .row, div', {
    hasText: text
  }).first();

  return withInput.or(withoutInput).first();
}
async function productQuantityInput(page, item = config.orderItems[0]) {
  const inputs = page.locator(selectors.quantityInputs.join(', '));
  const count = await inputs.count();
  const pattern = productTextRegex(item).source;
  const flags = productTextRegex(item).flags;

  for (let index = 0; index < count; index += 1) {
    const input = inputs.nth(index);
    const match = await input.evaluate((element, args) => {
      const regex = new RegExp(args.pattern, args.flags);
      const inputSelector = args.inputSelector;
      let node = element.parentElement;
      let depth = 0;

      while (node && depth < 8) {
        const text = node.innerText || '';
        const inputCount = node.querySelectorAll(inputSelector).length;
        if (inputCount === 1 && regex.test(text)) {
          return { ok: true, text: text.replace(/\s+/g, ' ').trim().slice(0, 180) };
        }
        node = node.parentElement;
        depth += 1;
      }

      return { ok: false, text: '' };
    }, { pattern, flags, inputSelector: selectors.quantityInputs.join(', ') }).catch(() => ({ ok: false, text: '' }));

    if (match.ok) {
      log(`Matched quantity input for ${targetProductText(item)} at index ${index}: ${match.text}`);
      return input;
    }
  }

  return null;
}

async function productQuantityContext(page, item = config.orderItems[0]) {
  const input = await productQuantityInput(page, item);
  if (!input) return null;

  const pattern = productTextRegex(item).source;
  const flags = productTextRegex(item).flags;
  const text = await input.evaluate((element, args) => {
    const regex = new RegExp(args.pattern, args.flags);
    const inputSelector = args.inputSelector;
    let node = element.parentElement;
    let depth = 0;

    while (node && depth < 8) {
      const rowText = node.innerText || '';
      const inputCount = node.querySelectorAll(inputSelector).length;
      if (inputCount === 1 && regex.test(rowText)) {
        return rowText.replace(/\s+/g, ' ').trim();
      }
      node = node.parentElement;
      depth += 1;
    }

    return '';
  }, { pattern, flags, inputSelector: selectors.quantityInputs.join(', ') }).catch(() => '');

  return { input, text };
}

function productRowHasUnavailableText(rowText) {
  return /Belum\s+tersedia|Tidak\s+tersedia|Stok\s+habis/i.test(rowText || '');
}
async function productIsAvailable(page, item = config.orderItems[0]) {
  const context = await productQuantityContext(page, item);
  if (!context) {
    log(`Stock check ${targetProductText(item)}: quantity input not matched.`);
    return false;
  }

  const { input: quantityInput, text: rowText } = context;
  const enabled = await quantityInput.isEnabled().catch(() => false);
  const disabled = await quantityInput.isDisabled().catch(() => false);
  const value = await quantityInput.inputValue().catch(() => '');
  const unavailable = productRowHasUnavailableText(rowText);

  log(`Stock check ${targetProductText(item)}: enabled=${enabled}, disabled=${disabled}, unavailable=${unavailable}, value=${value}`);
  if (unavailable) return false;
  return enabled && !disabled;
}
async function waitForBranchAndStock(page) {
  const deadline = Date.now() + config.stockWaitMs;
  let attempt = 1;

  while (Date.now() < deadline) {
    log(`Checking branch and stock availability, attempt ${attempt}.`);

    if (await waitIfProtectionPage(page)) {
      attempt += 1;
      continue;
    }

    await handleTransactionPurpose(page);
    const branchReady = await chooseBranch(page);
    const stockChecks = branchReady
      ? await Promise.all(config.orderItems.map((item) => productIsAvailable(page, item).catch(() => false)))
      : [];
    const availableItems = branchReady ? config.orderItems.filter((_, index) => stockChecks[index]) : [];
    const missingItems = branchReady ? config.orderItems.filter((_, index) => !stockChecks[index]) : config.orderItems;
    const stockReady = branchReady && stockChecks.every(Boolean);
    const partialReady = branchReady
      && config.orderFillMode === 'partial'
      && availableItems.length >= config.minAvailableItems;

    if (branchReady && stockReady) {
      log('Target branch and all requested product stock are available.');
      return config.orderItems;
    }

    if (partialReady) {
      log(`Partial fill mode active. Proceeding with available items: ${describeOrderItems(availableItems)}`);
      if (missingItems.length) log(`Skipped unavailable target items: ${describeOrderItems(missingItems)}`);
      return availableItems;
    }

    if (!branchReady) log('Target branch is not visible/selectable yet.');
    if (branchReady && !stockReady) {
      log(`Requested product stock is not available yet: ${describeOrderItems(missingItems)}`);
      if (config.orderFillMode === 'partial') {
        log(`Partial fill needs at least ${config.minAvailableItems} available item(s). Currently available: ${availableItems.length ? describeOrderItems(availableItems) : '(none)'}`);
      }
    }

    const refreshed = await refreshStockByLocation(page);
    if (!refreshed && config.reloadWhileWaitingStock) {
      log('Location refresh was not possible; falling back to page reload because RELOAD_WHILE_WAITING_STOCK=true.');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await settleAfterAction(page, 'page reload after stock miss');
    }

    if (!refreshed) await sleep(stockPollDelay());
    attempt += 1;
  }

  throw new Error(`Branch/stock did not become available within ${config.stockWaitMs}ms.`);
}
async function readQuantity(input) {
  const value = await input.inputValue().catch(() => '');
  const parsed = Number.parseInt(value || '0', 10);
  return Number.isFinite(parsed) ? parsed : 0;
}
async function setQuantityByDom(input, quantity) {
  await input.evaluate((element, value) => {
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (nativeInputValueSetter) {
      nativeInputValueSetter.call(element, String(value));
    } else {
      element.value = String(value);
    }
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, quantity);
}


async function setQuantityByTyping(input, quantity) {
  await input.scrollIntoViewIfNeeded().catch(() => {});
  await input.click({ force: true });
  await input.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A').catch(() => {});
  await input.type(String(quantity), { delay: 25 });
  await input.press('Tab').catch(() => {});
}

async function setQuantityBySpinner(input, quantity) {
  await input.scrollIntoViewIfNeeded().catch(() => {});
  await input.click({ force: true });
  await input.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A').catch(() => {});
  await input.type('0', { delay: 10 });

  for (let step = 0; step < quantity; step += 1) {
    await input.press('ArrowUp');
    await input.dispatchEvent('input').catch(() => {});
    await input.dispatchEvent('change').catch(() => {});
    await pageWait(100);
  }
}

async function pageWait(ms) {
  await sleep(ms);
}

async function setQuantityForItem(page, item) {
  if (!Number.isFinite(item.quantity) || item.quantity < 1) {
    throw new Error(`Invalid quantity for ${targetProductText(item)}: ${item.quantity}`);
  }

  const context = await productQuantityContext(page, item);
  if (!context) {
    await snapshot(page, `debug-quantity-input-${targetProductText(item).replace(/[^a-z0-9]+/gi, '-')}`);
    throw new Error(`Quantity input not found for ${targetProductText(item)}.`);
  }
  if (productRowHasUnavailableText(context.text)) {
    await snapshot(page, `debug-quantity-unavailable-${targetProductText(item).replace(/[^a-z0-9]+/gi, '-')}`);
    throw new Error(`Refusing to set quantity for unavailable product: ${targetProductText(item)}.`);
  }

  const found = context.input;
  log(`Setting ${targetProductText(item)} quantity to ${item.quantity}`);
  await setQuantityByDom(found, item.quantity);
  let current = await readQuantity(found);

  if (current !== item.quantity) {
    log(`DOM set did not set ${targetProductText(item)} quantity. Saw ${current}; trying keyboard typing.`);
    await setQuantityByTyping(found, item.quantity);
    current = await readQuantity(found);
  }

  if (current !== item.quantity) {
    log(`Typing did not set ${targetProductText(item)} quantity. Saw ${current}; trying spinner ArrowUp.`);
    await setQuantityBySpinner(found, item.quantity);
    current = await readQuantity(found);
  }

  await found.dispatchEvent('input').catch(() => {});
  await found.dispatchEvent('change').catch(() => {});
  await pageWait(config.quantitySettleMs);
  await waitForUiReady(page, `${targetProductText(item)} quantity update`, Math.min(config.uiReadyTimeoutMs, 1500));

  if (current !== item.quantity) {
    await snapshot(page, `debug-quantity-${targetProductText(item).replace(/[^a-z0-9]+/gi, '-')}`);
    throw new Error(`Failed to set quantity for ${targetProductText(item)}. Expected ${item.quantity}, saw ${current}.`);
  }
}

async function resetQuantityForItem(page, item) {
  const context = await productQuantityContext(page, item).catch(() => null);
  if (!context) return;
  await setQuantityByDom(context.input, 0).catch(() => {});
  await context.input.dispatchEvent('input').catch(() => {});
  await context.input.dispatchEvent('change').catch(() => {});
}

async function setQuantities(page, items = config.orderItems) {
  const selectedItems = [];
  const skippedItems = [];

  for (const item of items) {
    try {
      await setQuantityForItem(page, item);
      selectedItems.push(item);
    } catch (error) {
      if (config.orderFillMode !== 'partial') throw error;

      log(`Skipping ${targetProductText(item)} in partial mode because quantity could not be set: ${error.message}`);
      await resetQuantityForItem(page, item);
      skippedItems.push(item);
    }
  }

  if (config.orderFillMode === 'partial') {
    if (selectedItems.length < config.minAvailableItems) {
      throw new Error(`Partial checkout needs at least ${config.minAvailableItems} selected item(s), but only ${selectedItems.length} could be configured.`);
    }
    if (skippedItems.length) log(`Skipped target items during quantity setup: ${describeOrderItems(skippedItems)}`);
  }

  return selectedItems;
}

async function clickAddToCart(page) {
  await waitForUiReady(page, 'before add to cart', config.uiReadyTimeoutMs);

  for (const selector of selectors.addToCartButtons) {
    const candidates = page.locator(selector);
    const count = await candidates.count();

    for (let index = 0; index < count; index += 1) {
      const candidate = candidates.nth(index);
      const visible = await candidate.isVisible().catch(() => false);
      const enabled = await candidate.isEnabled().catch(() => false);
      if (!visible || !enabled) continue;

      const text = (await candidate.innerText().catch(async () => candidate.inputValue().catch(() => ''))).trim();
      log(`Clicking add to cart: ${selector} (${text || 'no text'})`);
      await clickLocator(page, candidate, 'add to cart');
      return;
    }
  }

  await snapshot(page, 'debug-add-to-cart-missing');
  throw new Error(`Could not find enabled add to cart button. Tried: ${selectors.addToCartButtons.join(', ')}`);
}

async function cartPageReady(page, timeout) {
  const deadline = Date.now() + timeout;
  const marker = page.getByText(/Keranjang Belanja|Total Barang|Metode Pembayaran/i).first();

  while (Date.now() < deadline) {
    if (await marker.isVisible().catch(() => false)) return true;
    await handleTransactionPurpose(page).catch(() => {});
    await waitForUiReady(page, 'cart page wait', Math.min(1000, Math.max(250, deadline - Date.now())));
    await sleep(100);
  }

  return false;
}

async function clickAddToCartAndWait(page) {
  const attempts = Math.max(1, config.addToCartAttempts);

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    await clickAddToCart(page);

    const timeout = attempt === attempts ? config.pageReadyTimeoutMs : config.addToCartRetryMs;
    if (await cartPageReady(page, timeout)) {
      log('Cart page marker appeared after add to cart.');
      return;
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    const stillProductPage = /Tambah\s+ke\s+Keranjang|Ubah\s+Lokasi|Lokasi\s+Butik/i.test(bodyText);
    if (!stillProductPage) {
      log('Cart marker was not visible yet, but page is no longer the product page; waiting once more.');
      if (await cartPageReady(page, config.pageReadyTimeoutMs)) return;
    }

    if (attempt < attempts) {
      log(`Cart page did not appear after add to cart attempt ${attempt}; retrying add to cart.`);
      await handleTransactionPurpose(page).catch(() => {});
    }
  }

  await snapshot(page, 'debug-cart-page-marker-missing');
  const bodyText = await page.locator('body').innerText().catch(() => '');
  log(`cart page marker not found. Page text sample: ${bodyText.replace(/\s+/g, ' ').slice(0, 900)}`);
  throw new Error(`cart page marker did not appear after ${attempts} add-to-cart attempt(s).`);
}

async function validateCartItem(page, item) {
  const target = targetProductText(item);
  if (!target) {
    log('No product target configured; skipping cart product validation.');
    return;
  }

  log(`Validating cart item: ${target}, quantity ${item.quantity}`);
  const scope = productScope(page, item);
  await scope.waitFor({ state: 'visible', timeout: 10_000 });

  const rowText = await scope.innerText().catch(() => '');
  if (!rowText.toLowerCase().includes(target.toLowerCase())) {
    throw new Error(`Cart item mismatch. Expected text containing "${target}" but saw: ${rowText}`);
  }

  const quantityInput = scope.locator(selectors.quantityInputs.join(', ')).first();
  if (await quantityInput.count()) {
    const value = await quantityInput.inputValue().catch(() => '');
    if (String(value).trim() !== String(item.quantity)) {
      throw new Error(`Cart quantity mismatch for ${target}. Expected ${item.quantity}, saw ${value || '(empty)'}.`);
    }
    log(`Cart quantity matches target for ${target}.`);
    return;
  }

  const quantityText = new RegExp(`\\b${item.quantity}\\b`).test(rowText);
  if (!quantityText) {
    throw new Error(`Could not confirm cart quantity ${item.quantity} for ${target}. Cart row text: ${rowText}`);
  }
  log(`Cart row text contains target quantity for ${target}.`);
}

async function validateCart(page, items = config.orderItems) {
  for (const item of items) {
    await validateCartItem(page, item);
  }
}

async function clickCheckout(page) {
  await waitForUiReady(page, 'before checkout click', config.uiReadyTimeoutMs);

  for (const selector of selectors.checkoutButtons) {
    const candidates = page.locator(selector);
    const count = await candidates.count();

    for (let index = 0; index < count; index += 1) {
      const candidate = candidates.nth(index);
      const visible = await candidate.isVisible().catch(() => false);
      const enabled = await candidate.isEnabled().catch(() => false);
      if (!visible || !enabled) continue;

      const text = (await candidate.innerText().catch(async () => candidate.inputValue().catch(() => ''))).trim();
      log(`Clicking checkout: ${selector} (${text || 'no text'})`);
      try {
        await clickLocator(page, candidate, 'checkout', { forceFallback: false });
        await settleAfterAction(page, 'checkout click');
      } catch (error) {
        log(`Checkout click did not settle cleanly; checking checkout page before treating it as failed: ${error.message}`);
      }
      return;
    }
  }

  await snapshot(page, 'debug-checkout-button-missing');
  throw new Error(`Could not find enabled checkout button. Tried: ${selectors.checkoutButtons.join(', ')}`);
}

async function checkoutOptionsReady(page, timeout = config.pageReadyTimeoutMs) {
  const deadline = Date.now() + timeout;
  const marker = page.getByText(/Pilihan Layanan|Pilih Bank Virtual Account|Bayar Sekarang/i).first();

  while (Date.now() < deadline) {
    if (await marker.isVisible().catch(() => false)) return true;
    await handleTransactionPurpose(page).catch(() => {});
    await waitForUiReady(page, 'checkout options wait', Math.min(1000, Math.max(250, deadline - Date.now())));
    await sleep(100);
  }

  return false;
}

async function waitForCheckoutOptions(page) {
  if (await checkoutOptionsReady(page, config.pageReadyTimeoutMs)) return;

  await snapshot(page, 'debug-checkout-options-missing');
  const bodyText = await page.locator('body').innerText().catch(() => '');
  log(`Checkout page text sample: ${bodyText.replace(/\s+/g, ' ').slice(0, 600)}`);
  throw new Error('Checkout options did not appear after clicking checkout.');
}
async function clickOptionCard(page, optionText, label) {
  if (!optionText) return;

  log(`Selecting ${label}: ${optionText}`);
  await waitForUiReady(page, `before ${label} selection`, config.uiReadyTimeoutMs);
  const result = await page.evaluate(({ optionText }) => {
    const normalize = (value) => String(value || '').toLowerCase().replace(/\s+/g, '');
    const needle = normalize(optionText);
    const radios = [...document.querySelectorAll('input[type="radio"]')];

    for (const radio of radios) {
      let node = radio.parentElement;
      let depth = 0;

      while (node && depth < 8) {
        const radioCount = node.querySelectorAll('input[type="radio"]').length;
        const text = normalize(node.innerText || '');
        const imageText = [...node.querySelectorAll('img')]
          .map((img) => `${img.getAttribute('alt') || ''} ${img.getAttribute('title') || ''} ${img.getAttribute('src') || ''}`)
          .map(normalize)
          .join(' ');
        const classText = normalize(node.getAttribute('class') || '');

        if (radioCount === 1 && (text.includes(needle) || imageText.includes(needle) || classText.includes(needle))) {
          radio.scrollIntoView({ block: 'center', inline: 'center' });
          radio.click();
          if (!radio.checked) {
            radio.checked = true;
            radio.dispatchEvent(new Event('input', { bubbles: true }));
            radio.dispatchEvent(new Event('change', { bubbles: true }));
          }
          node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          return {
            ok: true,
            text: (node.innerText || imageText || classText).replace(/\s+/g, ' ').trim().slice(0, 220)
          };
        }

        node = node.parentElement;
        depth += 1;
      }
    }

    const samples = radios.slice(0, 12).map((radio) => {
      let node = radio.parentElement;
      let depth = 0;
      while (node && depth < 8) {
        if (node.querySelectorAll('input[type="radio"]').length === 1) {
          const imgs = [...node.querySelectorAll('img')].map((img) => img.getAttribute('src') || img.getAttribute('alt') || '').join(' ');
          return `${node.innerText || ''} ${imgs}`.replace(/\s+/g, ' ').trim().slice(0, 180);
        }
        node = node.parentElement;
        depth += 1;
      }
      return '';
    }).filter(Boolean);

    return { ok: false, samples };
  }, { optionText });

  if (result.ok) {
    log(`Selected ${label}: ${result.text}`);
    await settleAfterAction(page, `${label} selection`);
    return;
  }

  await snapshot(page, `debug-${label.replace(/[^a-z0-9]+/gi, '-')}-option-missing`);
  log(`${label} option not found. Radio samples: ${result.samples.join(' | ')}`);
  throw new Error(`Could not find ${label} option: ${optionText}`);
}

async function assertCheckoutReady(page) {
  const deadline = Date.now() + config.checkoutReadyTimeoutMs;
  let lastState = null;

  while (Date.now() < deadline) {
    lastState = await page.evaluate(() => {
      const textOf = (element) => (element?.innerText || element?.textContent || '').replace(/\s+/g, ' ').trim();
      const pricePanel = [...document.querySelectorAll('body *')]
        .find((element) => /Ringkasan Harga/i.test(textOf(element)) && /Total Harga/i.test(textOf(element)));
      const priceText = textOf(pricePanel || document.body);
      const invalidTotal = /Rp\s*(undefined|NaN)|\bundefined\b|\bNaN\b/i.test(priceText);
      const payButtons = [...document.querySelectorAll('button, input[type="submit"], input[type="button"], a, [role="button"]')]
        .filter((button) => /Bayar|Pesan|Konfirmasi|Buat Pesanan/i.test(button.innerText || button.value || button.textContent || ''));
      const visiblePayButtons = payButtons.filter((button) => {
        const style = window.getComputedStyle(button);
        const rect = button.getBoundingClientRect();
        return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
      });
      const enabledPayButtons = visiblePayButtons.filter((button) => !button.disabled && button.getAttribute('aria-disabled') !== 'true');

      return {
        invalidTotal,
        payButtonVisible: visiblePayButtons.length > 0,
        payButtonEnabled: enabledPayButtons.length > 0,
        priceText: priceText.slice(0, 500)
      };
    }).catch(() => null);

    if (lastState && !lastState.invalidTotal && lastState.payButtonEnabled) {
      log('Checkout total is valid and Bayar Sekarang is enabled.');
      return;
    }

    await page.waitForTimeout(250).catch(() => {});
  }

  await snapshot(page, 'debug-checkout-not-ready');
  if (lastState?.invalidTotal) {
    log(`Checkout price panel stayed invalid: ${lastState.priceText}`);
    throw new Error('Checkout total stayed invalid after selecting courier/bank. Refusing to click Bayar Sekarang.');
  }
  throw new Error(`Bayar Sekarang did not become enabled within ${config.checkoutReadyTimeoutMs}ms.`);
}
async function acceptTerms(page) {
  if (!config.acceptTerms) {
    log('ACCEPT_TERMS=false. Terms checkbox will not be checked.');
    return;
  }

  for (const selector of selectors.termsCheckboxes) {
    const checkbox = page.locator(selector).last();
    if (!(await checkbox.count())) continue;

    log(`Checking terms checkbox: ${selector}`);

    const labelFor = await checkbox.getAttribute('id').catch(() => '');
    if (labelFor) {
      const label = page.locator(`label[for="${labelFor}"]`).first();
      if ((await label.count()) && (await label.isVisible().catch(() => false))) {
        await label.click({ force: true }).catch(() => {});
      }
    }

    const checkedAfterLabel = await checkbox.isChecked().catch(() => false);
    if (!checkedAfterLabel) {
      const visible = await checkbox.isVisible().catch(() => false);
      if (visible) {
        await checkbox.check({ force: true }).catch(async () => checkbox.click({ force: true }));
      } else {
        await checkbox.evaluate((element) => {
          if (!element.checked) element.click();
          if (!element.checked) {
            element.checked = true;
            element.dispatchEvent(new Event('input', { bubbles: true }));
            element.dispatchEvent(new Event('change', { bubbles: true }));
            element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          }
          if (typeof window.confirmCheck === 'function') {
            window.confirmCheck(element);
          }
        });
      }
    }

    const checked = await checkbox.isChecked().catch(async () => checkbox.evaluate((element) => Boolean(element.checked)).catch(() => false));
    if (!checked) {
      await snapshot(page, 'debug-terms-checkbox-not-checked');
      throw new Error(`Terms checkbox was found but could not be checked: ${selector}`);
    }

    log('Terms checkbox checked.');
    return;
  }

  await snapshot(page, 'debug-terms-checkbox-missing');
  throw new Error('Terms checkbox not found. Refusing to continue to payment submit.');
}
async function configurePaymentPage(page) {
  await clickOptionCard(page, config.courierName, 'courier');
  await clickOptionCard(page, config.paymentBank, 'payment bank');
  await acceptTerms(page);
  await assertCheckoutReady(page);
}

async function waitForFinalPaymentPage(page) {
  const marker = page.getByText(/Pesanan Selesai|Akun Virtual Bank|ID Pesanan|Status Pembayaran|Pembayaran Maksimal/i).first();
  try {
    await marker.waitFor({ state: 'visible', timeout: config.finalPageTimeoutMs });
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  } catch {
    await snapshot(page, 'debug-final-payment-page-missing');
    const bodyText = await page.locator('body').innerText().catch(() => '');
    log(`Final payment page did not appear. Page text sample: ${bodyText.replace(/\s+/g, ' ').slice(0, 1200)}`);
    throw new Error('Final payment page did not appear after clicking Bayar Sekarang.');
  }
}

async function clickFinalSubmitAndWait(page) {
  const found = await firstVisible(page, selectors.finalSubmitButtons, config.actionTimeoutMs);
  if (!found) {
    await snapshot(page, 'debug-final-submit-missing');
    throw new Error(`Could not find final submit/payment. Tried: ${selectors.finalSubmitButtons.join(', ')}`);
  }

  log(`Clicking final submit/payment: ${found.selector}`);
  await waitForUiReady(page, 'before final submit/payment', config.uiReadyTimeoutMs);
  await found.locator.scrollIntoViewIfNeeded().catch(() => {});

  let clickError = null;
  try {
    await found.locator.click({ timeout: config.actionTimeoutMs });
    log('Final submit click completed; waiting for final payment page.');
  } catch (error) {
    clickError = error;
    log(`Final submit click did not settle cleanly; checking final payment page before treating it as failed: ${error.message}`);
  }

  try {
    await waitForFinalPaymentPage(page);
    return;
  } catch (finalError) {
    if (clickError) throw clickError;
    throw finalError;
  }
}

async function captureFinalPaymentInfo(page) {
  const bodyText = await page.locator('body').innerText().catch(() => '');
  const info = parseFinalPaymentInfo(bodyText);

  if (info.rawInterestingLines.length) {
    log('Final payment page summary:');
    for (const line of info.rawInterestingLines) log(`  ${line}`);
  } else {
    log('Final payment page loaded, but no VA/payment summary lines were detected automatically.');
  }

  const message = buildTelegramMessage(info);
  await sendTelegramNotification(config, message, log);
  return info;
}
async function fillCheckoutFields(page) {
  if (!config.fillOptionalFields) {
    log('FILL_OPTIONAL_FIELDS=false. Skipping optional checkout field scan.');
    return;
  }

  await fillIfPresent(page, ['input[name*="name" i]', 'input[placeholder*="nama" i]'], config.customer.name, 'customer name');
  await fillIfPresent(page, ['input[name*="phone" i]', 'input[placeholder*="telepon" i]', 'input[placeholder*="handphone" i]'], config.customer.phone, 'phone');
  await fillIfPresent(page, ['input[type="email"]', 'input[name*="email" i]'], config.customer.email, 'email');
  await fillIfPresent(page, ['textarea[name*="address" i]', 'input[name*="address" i]', 'textarea[placeholder*="alamat" i]'], config.customer.address1, 'address');
  await fillIfPresent(page, ['input[name*="city" i]', 'input[placeholder*="kota" i]'], config.customer.city, 'city');
  await fillIfPresent(page, ['input[name*="postal" i]', 'input[placeholder*="pos" i]'], config.customer.postalCode, 'postal code');
}

function shouldTakeSnapshot(name) {
  const mode = String(config.screenshotMode || 'fast').toLowerCase();
  if (['off', 'none', 'false', '0'].includes(mode)) return false;
  if (mode === 'all') return true;
  if (['debug', 'errors', 'error'].includes(mode)) return name.startsWith('debug-');
  if (mode === 'fast') return name.startsWith('debug-') || name.startsWith('05-');
  return true;
}

async function snapshot(page, name) {
  if (!shouldTakeSnapshot(name)) return;

  await mkdir('screenshots', { recursive: true });
  const path = `screenshots/${runId}-${name}.png`;
  await page.screenshot({ path, fullPage: true });
  log(`Saved screenshot: ${path}`);
}

async function main() {
  await mkdir('logs', { recursive: true });

  if (!existsSync(config.storageState)) {
    throw new Error(`Auth state not found at ${config.storageState}. Run: npm run login`);
  }

  if (config.allowFinalSubmit && config.dryRun) {
    throw new Error('ALLOW_FINAL_SUBMIT=true requires DRY_RUN=false. Refusing ambiguous final submit settings.');
  }

  const browser = await chromium.launch({ headless: config.headless, slowMo: config.slowMo });
  const context = await browser.newContext({ storageState: config.storageState });
  const page = await context.newPage();
  page.setDefaultTimeout(config.actionTimeoutMs);
  page.setDefaultNavigationTimeout(config.pageReadyTimeoutMs);

  try {
    log(`Opening product URL: ${config.productUrl}`);
    await page.goto(config.productUrl, { waitUntil: 'domcontentloaded' });
    await snapshot(page, '01-open-product');

    await handleTransactionPurpose(page, config.actionTimeoutMs);
    let availableItems = await waitForBranchAndStock(page);
    await waitForCheckoutWindow();
    if (config.checkoutNotBefore && config.recheckStockAfterWait) {
      log('RECHECK_STOCK_AFTER_WAIT=true. Rechecking stock after checkout window opened.');
      availableItems = await waitForBranchAndStock(page);
    }
    const selectedItems = await setQuantities(page, availableItems);
    await snapshot(page, '02-configured-product');

    await clickAddToCartAndWait(page);
    await snapshot(page, '03-after-add-to-cart');

    await validateCart(page, selectedItems);
    await handleTransactionPurpose(page);
    await clickCheckout(page);
    await waitForCheckoutOptions(page);
    await fillCheckoutFields(page);
    await configurePaymentPage(page);
    await snapshot(page, '04-checkout-ready-to-pay');

    if (config.dryRun) {
      log('DRY_RUN=true. Stopping before final submit/payment.');
      return;
    }

    if (!config.allowFinalSubmit) {
      log('ALLOW_FINAL_SUBMIT=false. Stopping before final submit/payment.');
      return;
    }

    await clickFinalSubmitAndWait(page);
    await snapshot(page, '05-after-final-submit');
    await captureFinalPaymentInfo(page);
    log('Final submit completed. Review screenshot, VA details, and site order history.');
  } finally {
    await writeFile(`logs/${runId}.log`, logLines.join('\n') + '\n', 'utf8');
    await browser.close();
  }
}

main().catch(async (error) => {
  log(`ERROR: ${error.stack || error.message}`);
  await mkdir('logs', { recursive: true });
  await writeFile(`logs/${runId}.log`, logLines.join('\n') + '\n', 'utf8');
  process.exitCode = 1;
});




























