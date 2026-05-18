# Logam Mulia Checkout Bot

Playwright + Node.js bot untuk otomasi checkout internal Logam Mulia.

Bot ini tidak mencoba melewati CAPTCHA, OTP, antrean, limit pembelian, atau kontrol keamanan. Login dan verifikasi manual tetap dilakukan oleh user yang berwenang.

## Setup

```powershell
cd "C:\Users\WAYAHE\Desktop\bot 2"
npm install
npm run install:browsers
Copy-Item .env.example .env
```

Edit `.env`:

```dotenv
DRY_RUN=false
ALLOW_FINAL_SUBMIT=true
PRODUCT_URL=https://www.logammulia.com/purchase/silverheritage
BRANCH_NAME=
PRODUCT_NAME=
QUANTITY=1
```

## Simpan sesi login

```powershell
npm run login
```

Browser akan terbuka. Login manual, selesaikan OTP/CAPTCHA kalau ada, lalu lanjutkan dari Playwright inspector supaya session tersimpan ke `storage/auth-state.json`.

## Jalankan checkout

```powershell
npm run checkout
```

Default project ini sekarang `DRY_RUN=false` dan `ALLOW_FINAL_SUBMIT=true`, jadi bot akan klik `Bayar Sekarang` setelah validasi item, kurir, bank, dan checkbox berhasil.

## Jalankan transaksi sungguhan

Hanya aktifkan setelah dry-run sukses dan screenshot review sudah benar.

```dotenv
DRY_RUN=false
ALLOW_FINAL_SUBMIT=true
```

Lalu jalankan:

```powershell
npm run checkout
```

## Output audit

- Screenshot: `screenshots/`
- Log run: `logs/`

## Catatan selector

Selector awal dibuat defensif berdasarkan teks tombol umum. Kalau layout Logam Mulia berubah atau nama tombol berbeda setelah login, update `src/selectors.js` berdasarkan halaman aktual.

## Pilihan kurir dan bank

Konfigurasi halaman checkout:

```dotenv
COURIER_NAME=paxel
PAYMENT_BANK=BCA
ACCEPT_TERMS=true
```

Default project ini memilih kurir, memilih bank VA, mencentang persetujuan, lalu klik `Bayar Sekarang`.

Klik `Bayar Sekarang` aktif dengan konfigurasi default:

```dotenv
DRY_RUN=false
ALLOW_FINAL_SUBMIT=true
ACCEPT_TERMS=true
```

Setelah final submit, bot menyimpan screenshot halaman VA dan mencoba menulis ringkasan pembayaran ke log.

## Retry popup lokasi kosong

Saat refresh stok lewat `Ubah Lokasi`, kadang popup lokasi terbuka tetapi pilihan butik target belum muncul. Opsi ini membuat bot menutup popup, klik `Ubah Lokasi` lagi, lalu mencoba ulang sampai butik target muncul atau batas percobaan habis.

```dotenv
REFRESH_STOCK_VIA_LOCATION=true
LOCATION_EMPTY_MODAL_RETRY=true
LOCATION_EMPTY_MODAL_MAX_ATTEMPTS=0
LOCATION_EMPTY_MODAL_RETRY_MS=250
```

`LOCATION_EMPTY_MODAL_MAX_ATTEMPTS=0` berarti ulang terus sampai pilihan butik target muncul. Saat modal hanya menampilkan `Pilih salah satu`, bot langsung menutup popup lalu klik `Ubah Lokasi` lagi; bot tidak mencari lewat scrollbar pada modal kosong.



## Telegram

Buat bot lewat BotFather, ambil token, lalu isi `.env`:

```dotenv
TELEGRAM_NOTIFY=true
TELEGRAM_BOT_TOKEN=123456:ABCDEF...
TELEGRAM_CHAT_ID=123456789
```

Tes koneksi Telegram tanpa checkout:

```powershell
npm run telegram:test
```

Saat halaman `Pesanan Selesai` terbuka, bot mengirim notifikasi berisi ID pesanan, status, jumlah, bank, nomor VA, dan batas pembayaran jika detail tersebut terbaca dari halaman.

## Multi Gramasi

Gunakan `ORDER_ITEMS` untuk mengambil lebih dari satu gramasi dalam satu checkout.

```dotenv
ORDER_ITEMS=1:2,2:1,3:1
ORDER_FILL_MODE=strict
MIN_AVAILABLE_ITEMS=1
CHECKOUT_NOT_BEFORE=
RECHECK_STOCK_AFTER_WAIT=false
```

Formatnya adalah `gram:jumlah`. Contoh di atas berarti:

- 1 gram sebanyak 2 keping
- 2 gram sebanyak 1 keping
- 3 gram sebanyak 1 keping

Jika `ORDER_ITEMS` diisi, bot mengabaikan `PRODUCT_NAME`, `TARGET_GRAM`, dan `QUANTITY` lama.

`ORDER_FILL_MODE=strict` membuat bot menunggu semua gramasi target tersedia sebelum checkout. Ini perilaku default.

`ORDER_FILL_MODE=partial` membuat bot checkout gramasi target yang tersedia saja. Contoh: jika `ORDER_ITEMS=1:1,2:3,3:1` dan yang tersedia hanya 1 gr serta 3 gr, bot akan mengisi 1 gr x1 dan 3 gr x1, melewati 2 gr x3, lalu lanjut checkout selama jumlah item tersedia memenuhi `MIN_AVAILABLE_ITEMS`.

## Jadwal Checkout

Gunakan `CHECKOUT_NOT_BEFORE` jika bot dijalankan sebelum jam transaksi dibuka, tetapi stok sudah bisa dipantau.

```dotenv
CHECKOUT_NOT_BEFORE=09:30:00
RECHECK_STOCK_AFTER_WAIT=false
```

Jika stok target ditemukan sebelum jam tersebut, bot menunggu sampai waktu lokal komputer mencapai `09:30:00`, lalu langsung lanjut set quantity dan checkout memakai item yang sudah ditemukan. Dengan `RECHECK_STOCK_AFTER_WAIT=false`, bot tidak melakukan cek stok ulang setelah menunggu.

## Adaptive Wait dan Stock Refresh

Bot memakai marker halaman untuk berpindah cepat saat UI sudah siap, tetapi tetap menunggu jika internet lambat.

Konfigurasi terkait:

```dotenv
REFRESH_STOCK_VIA_LOCATION=true
RELOAD_WHILE_WAITING_STOCK=false
STOCK_WAIT_MS=21600000
STOCK_POLL_MS=2500
STOCK_POLL_JITTER_MS=500
MIN_LOCATION_REFRESH_MS=2500
OPTIONAL_POPUP_TIMEOUT_MS=300
LOCATION_REFRESH_SETTLE_MS=150
ACTION_SETTLE_MS=75
UI_READY_TIMEOUT_MS=4000
DOM_QUIET_MS=150
PROTECTION_BACKOFF_MS=30000
NETWORK_IDLE_AFTER_ACTION=false
QUANTITY_SETTLE_MS=80
CHECKOUT_READY_TIMEOUT_MS=12000
ADD_TO_CART_ATTEMPTS=3
ADD_TO_CART_RETRY_MS=1500
FILL_OPTIONAL_FIELDS=false
SCREENSHOT_MODE=fast
SLOW_MO_MS=0
ACTION_TIMEOUT_MS=3000
PAGE_READY_TIMEOUT_MS=15000
FINAL_PAGE_TIMEOUT_MS=60000
```

Saat stock belum tersedia, bot tidak refresh browser. Bot membuka `Ubah Lokasi`, menyimpan lokasi butik yang sama, lalu mengecek stock lagi. `MIN_LOCATION_REFRESH_MS` menjaga jarak minimum antar refresh lokasi, sedangkan `STOCK_POLL_JITTER_MS` menambah jeda acak kecil agar polling tidak terlalu kaku. Jika halaman proteksi/challenge terdeteksi, bot menunggu `PROTECTION_BACKOFF_MS` dan tidak mencoba bypass.

Mode cepat default memakai `SCREENSHOT_MODE=fast`: screenshot rutin sebelum checkout dilewati, tetapi screenshot error dan halaman final VA tetap disimpan. `NETWORK_IDLE_AFTER_ACTION=false` membuat bot tidak menunggu `networkidle` setelah klik kecil; perpindahan halaman tetap diamankan oleh marker seperti `Keranjang Belanja`, `Pilih Bank Virtual Account`, dan `Pesanan Selesai`.
