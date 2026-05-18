import 'dotenv/config';

function boolEnv(name, fallback) {
  const value = process.env[name];
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'y'].includes(value.toLowerCase());
}

function intEnv(name, fallback) {
  const value = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(value) ? value : fallback;
}

function choiceEnv(name, fallback, allowed) {
  const value = (process.env[name] || fallback).trim().toLowerCase();
  if (!allowed.includes(value)) {
    throw new Error(`Invalid ${name}: ${value}. Allowed values: ${allowed.join(', ')}`);
  }
  return value;
}

function timeEnv(name, fallback = '') {
  const value = (process.env[name] || fallback).trim();
  if (!value) return '';
  if (!/^\d{1,2}:\d{2}(:\d{2})?$/.test(value)) {
    throw new Error(`Invalid ${name}: ${value}. Use HH:mm or HH:mm:ss, for example 09:30:00`);
  }

  const [hours, minutes, seconds = '0'] = value.split(':').map((part) => Number.parseInt(part, 10));
  if (hours > 23 || minutes > 59 || seconds > 59) {
    throw new Error(`Invalid ${name}: ${value}. Use a valid local time from 00:00:00 to 23:59:59`);
  }

  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

function parseOrderItems(value) {
  if (!value) return [];

  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [gramRaw, quantityRaw] = item.split(':').map((part) => part?.trim());
      const gram = gramRaw?.replace(/\s*gr$/i, '');
      const quantity = Number.parseInt(quantityRaw || '1', 10);

      if (!gram || !Number.isFinite(quantity) || quantity < 1) {
        throw new Error(`Invalid ORDER_ITEMS entry: ${item}. Use format like 1:2,2:1,3:1`);
      }

      return {
        gram,
        quantity,
        productName: `Emas Batangan - ${gram} gr`,
        targetText: `${gram} gr`
      };
    });
}

const legacyQuantity = intEnv('QUANTITY', 1);
const legacyProductName = process.env.PRODUCT_NAME || '';
const legacyTargetGram = process.env.TARGET_GRAM || '';
const parsedOrderItems = parseOrderItems(process.env.ORDER_ITEMS || '');
const orderItems = parsedOrderItems.length
  ? parsedOrderItems
  : [{
      gram: legacyTargetGram,
      quantity: legacyQuantity,
      productName: legacyProductName,
      targetText: legacyProductName || (legacyTargetGram ? `${legacyTargetGram} gr` : '')
    }];
const orderFillMode = choiceEnv('ORDER_FILL_MODE', 'strict', ['strict', 'partial']);
const minAvailableItems = intEnv('MIN_AVAILABLE_ITEMS', orderFillMode === 'partial' ? 1 : orderItems.length);

if (orderFillMode === 'partial' && (minAvailableItems < 1 || minAvailableItems > orderItems.length)) {
  throw new Error(`Invalid MIN_AVAILABLE_ITEMS: ${minAvailableItems}. Use 1 to ${orderItems.length}.`);
}

export const config = {
  baseUrl: process.env.BASE_URL || 'https://www.logammulia.com',
  productUrl: process.env.PRODUCT_URL || 'https://www.logammulia.com/id/purchase/gold',
  branchName: process.env.BRANCH_NAME || '',
  productName: legacyProductName,
  targetGram: legacyTargetGram,
  quantity: legacyQuantity,
  orderItems,
  orderFillMode,
  minAvailableItems,
  checkoutNotBefore: timeEnv('CHECKOUT_NOT_BEFORE', ''),
  recheckStockAfterWait: boolEnv('RECHECK_STOCK_AFTER_WAIT', false),
  transactionPurpose: process.env.TRANSACTION_PURPOSE || 'Investasi/Pemakaian Pribadi',
  courierName: process.env.COURIER_NAME || 'paxel',
  paymentBank: process.env.PAYMENT_BANK || 'BCA',
  acceptTerms: boolEnv('ACCEPT_TERMS', true),
  stockWaitMs: intEnv('STOCK_WAIT_MS', 21_600_000),
  stockPollMs: intEnv('STOCK_POLL_MS', 2_500),
  stockPollJitterMs: intEnv('STOCK_POLL_JITTER_MS', 500),
  minLocationRefreshMs: intEnv('MIN_LOCATION_REFRESH_MS', 2_500),
  optionalPopupTimeoutMs: intEnv('OPTIONAL_POPUP_TIMEOUT_MS', 300),
  reloadWhileWaitingStock: boolEnv('RELOAD_WHILE_WAITING_STOCK', false),
  refreshStockViaLocation: boolEnv('REFRESH_STOCK_VIA_LOCATION', true),
  locationEmptyModalRetry: boolEnv('LOCATION_EMPTY_MODAL_RETRY', true),
  locationEmptyModalMaxAttempts: intEnv('LOCATION_EMPTY_MODAL_MAX_ATTEMPTS', 0),
  locationEmptyModalRetryMs: intEnv('LOCATION_EMPTY_MODAL_RETRY_MS', 250),
  locationRefreshSettleMs: intEnv('LOCATION_REFRESH_SETTLE_MS', 150),
  actionSettleMs: intEnv('ACTION_SETTLE_MS', 75),
  uiReadyTimeoutMs: intEnv('UI_READY_TIMEOUT_MS', 4_000),
  domQuietMs: intEnv('DOM_QUIET_MS', 150),
  protectionBackoffMs: intEnv('PROTECTION_BACKOFF_MS', 30_000),
  networkIdleAfterAction: boolEnv('NETWORK_IDLE_AFTER_ACTION', false),
  quantitySettleMs: intEnv('QUANTITY_SETTLE_MS', 80),
  checkoutReadyTimeoutMs: intEnv('CHECKOUT_READY_TIMEOUT_MS', 12_000),
  addToCartAttempts: intEnv('ADD_TO_CART_ATTEMPTS', 3),
  addToCartRetryMs: intEnv('ADD_TO_CART_RETRY_MS', 1_500),
  fillOptionalFields: boolEnv('FILL_OPTIONAL_FIELDS', false),
  screenshotMode: process.env.SCREENSHOT_MODE || 'fast',
  actionTimeoutMs: intEnv('ACTION_TIMEOUT_MS', 3000),
  pageReadyTimeoutMs: intEnv('PAGE_READY_TIMEOUT_MS', 15000),
  finalPageTimeoutMs: intEnv('FINAL_PAGE_TIMEOUT_MS', 60000),
  headless: boolEnv('HEADLESS', false),
  slowMo: intEnv('SLOW_MO_MS', 0),
  dryRun: boolEnv('DRY_RUN', true),
  allowFinalSubmit: boolEnv('ALLOW_FINAL_SUBMIT', false),
  storageState: process.env.STORAGE_STATE || 'storage/auth-state.json',
  telegram: {
    enabled: boolEnv('TELEGRAM_NOTIFY', true),
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_CHAT_ID || ''
  },
  customer: {
    name: process.env.CUSTOMER_NAME || '',
    phone: process.env.CUSTOMER_PHONE || '',
    email: process.env.CUSTOMER_EMAIL || '',
    address1: process.env.ADDRESS_LINE_1 || '',
    city: process.env.ADDRESS_CITY || '',
    postalCode: process.env.ADDRESS_POSTAL_CODE || ''
  }
};



