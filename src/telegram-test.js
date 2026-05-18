import { config } from './config.js';
import { sendTelegramNotification } from './telegram.js';

await sendTelegramNotification(
  config,
  '<b>Test notifikasi Logam Mulia</b>\nTelegram bot sudah tersambung.',
  console.log
);
