function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function compactLines(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function matchValue(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return '';
}

export function parseFinalPaymentInfo(bodyText) {
  const lines = compactLines(bodyText);
  const text = lines.join('\n');
  const vaMatch = text.match(/Akun\s+Virtual\s+Bank\s+([^:\n]+)\s*:?\s*([0-9]{6,})/i);

  return {
    orderId: matchValue(text, [/ID\s+Pesanan\s*:?\s*(#[A-Z0-9-]+)/i, /Pesanan\s*:?\s*(#[A-Z0-9-]+)/i]),
    orderDate: matchValue(text, [/Tanggal\s+Pesanan\s*:?\s*([^\n]+)/i]),
    paymentStatus: matchValue(text, [/Status\s+Pembayaran\s*:?\s*([^\n]+)/i]),
    shippingStatus: matchValue(text, [/Status\s+Pengiriman\s*:?\s*([^\n]+)/i]),
    amount: matchValue(text, [/Jumlah\s*:?\s*(IDR\s*[0-9.,]+)/i, /Harga\s+Total\s*\n?\s*(Rp\s*[0-9.,]+)/i]),
    product: matchValue(text, [/(Emas\s+Batangan\s*-\s*[^\n]+)/i]),
    bank: vaMatch?.[1]?.trim() || matchValue(text, [/Bank\s+([A-Z]{2,})/i]),
    virtualAccount: vaMatch?.[2]?.trim() || matchValue(text, [/Virtual\s+Account[^0-9]*([0-9]{6,})/i, /VA[^0-9]*([0-9]{6,})/i]),
    paymentDeadline: matchValue(text, [/Pembayaran\s+Maksimal\s+Sebelum\s*:?\s*([^\n]+)/i]),
    rawInterestingLines: lines.filter((line) => /pesanan|status|jumlah|virtual|bank|pembayaran|maksimal|produk|batangan|harga total/i.test(line)).slice(0, 40)
  };
}

export function buildTelegramMessage(info) {
  const rows = [
    ['Order', info.orderId],
    ['Tanggal', info.orderDate],
    ['Produk', info.product],
    ['Jumlah', info.amount],
    ['Status bayar', info.paymentStatus],
    ['Status kirim', info.shippingStatus],
    ['Bank', info.bank],
    ['VA', info.virtualAccount],
    ['Batas bayar', info.paymentDeadline]
  ].filter(([, value]) => value);

  const details = rows.map(([label, value]) => `<b>${escapeHtml(label)}:</b> ${escapeHtml(value)}`).join('\n');
  return `<b>Pesanan Logam Mulia selesai</b>\n${details || 'Halaman final berhasil terbuka, tetapi detail pembayaran tidak terbaca otomatis.'}`;
}

export async function sendTelegramNotification(config, message, log = console.log) {
  if (!config.telegram.enabled) {
    log('Telegram notification disabled.');
    return false;
  }

  if (!config.telegram.botToken || !config.telegram.chatId) {
    log('Telegram notification skipped: TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is empty.');
    return false;
  }

  const response = await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: config.telegram.chatId,
      text: message,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    })
  });

  const payload = await response.text();
  if (!response.ok) {
    throw new Error(`Telegram sendMessage failed (${response.status}): ${payload}`);
  }

  log('Telegram notification sent.');
  return true;
}
