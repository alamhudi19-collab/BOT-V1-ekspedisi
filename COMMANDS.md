# Command Bot Logam Mulia

File ini berisi kumpulan command PowerShell untuk menjalankan bot checkout.

## Masuk Folder Bot

```powershell
cd "C:\Users\WAYAHE\Desktop\bot 2"
```

## Cek Session Login

Jalankan ini sebelum checkout untuk memastikan session login masih ada.

```powershell
npm run auth:check
```

Kalau session belum ada atau expired, login ulang:

```powershell
npm run login
```

## Jalankan Bot Dari Config `.env`

Gunakan command ini kalau semua konfigurasi sudah diatur di `.env`.

```powershell
npm run checkout
```

## Mode Strict

Mode strict berarti semua gramasi di `ORDER_ITEMS` wajib tersedia. Kalau ada satu gramasi kosong, bot tetap polling stok.

Contoh: ambil 1 gr x2, 2 gr x1, 3 gr x1. Semua wajib tersedia.

```powershell
cd "C:\Users\WAYAHE\Desktop\bot 2"

$env:ORDER_ITEMS="1:2,2:1,3:1"
$env:ORDER_FILL_MODE="strict"
$env:MIN_AVAILABLE_ITEMS="1"
$env:COURIER_NAME="paxel"
$env:PAYMENT_BANK="BCA"

npm run checkout
```

## Mode Partial

Mode partial berarti bot mengambil gramasi target yang tersedia saja.

Contoh: target 5 gr x1, 1 gr x3, 2 gr x1. Jika yang tersedia hanya 5 gr, bot tetap lanjut checkout 5 gr x1.

```powershell
cd "C:\Users\WAYAHE\Desktop\bot 2"

$env:ORDER_ITEMS="5:1,1:3,2:1"
$env:ORDER_FILL_MODE="partial"
$env:MIN_AVAILABLE_ITEMS="1"
$env:COURIER_NAME="paxel"
$env:PAYMENT_BANK="BCA"

npm run checkout
```

## Menunggu Jam Buka Transaksi

Gunakan ini kalau bot dijalankan sebelum jam transaksi dibuka, misalnya sebelum 09:30 WIB.

Bot tetap polling stok. Jika stok target ditemukan sebelum 09:30, bot menunggu sampai 09:30 lalu langsung lanjut proses checkout tanpa recheck stok.

```powershell
cd "C:\Users\WAYAHE\Desktop\bot 2"

$env:ORDER_ITEMS="5:1,1:3,2:1"
$env:ORDER_FILL_MODE="partial"
$env:MIN_AVAILABLE_ITEMS="1"
$env:CHECKOUT_NOT_BEFORE="09:30:00"
$env:RECHECK_STOCK_AFTER_WAIT="false"
$env:COURIER_NAME="paxel"
$env:PAYMENT_BANK="BCA"

npm run checkout
```

Untuk menonaktifkan fitur tunggu jam buka:

```powershell
$env:CHECKOUT_NOT_BEFORE=""
```

## Pilihan Bank

Pilih salah satu sesuai kebutuhan:

```powershell
$env:PAYMENT_BANK="BCA"
```

```powershell
$env:PAYMENT_BANK="BRI"
```

```powershell
$env:PAYMENT_BANK="mandiri"
```

```powershell
$env:PAYMENT_BANK="Permata"
```

## Pilihan Kurir

Default yang biasa dipakai:

```powershell
$env:COURIER_NAME="paxel"
```

Jika ingin memakai kurir lain, isi sesuai teks/logo yang muncul di halaman checkout.

## Format `ORDER_ITEMS`

Format:

```powershell
$env:ORDER_ITEMS="gram:jumlah,gram:jumlah"
```

Contoh:

```powershell
$env:ORDER_ITEMS="1:2,2:1,3:1"
```

Artinya:

- 1 gr sebanyak 2 keping
- 2 gr sebanyak 1 keping
- 3 gr sebanyak 1 keping

## Reset Override PowerShell

Environment variable yang diset dengan `$env:` hanya berlaku untuk PowerShell yang sedang terbuka. Untuk menghapus override tanpa menutup PowerShell:

```powershell
Remove-Item Env:ORDER_ITEMS
Remove-Item Env:ORDER_FILL_MODE
Remove-Item Env:MIN_AVAILABLE_ITEMS
Remove-Item Env:CHECKOUT_NOT_BEFORE
Remove-Item Env:RECHECK_STOCK_AFTER_WAIT
Remove-Item Env:COURIER_NAME
Remove-Item Env:PAYMENT_BANK
```

Kalau ada error karena salah satu env tidak ada, itu aman. Cara paling bersih adalah menutup PowerShell lalu buka lagi.

## Test Telegram

Gunakan ini untuk memastikan notifikasi Telegram aktif.

```powershell
npm run telegram:test
```

## Catatan Penting

- `ORDER_FILL_MODE=strict`: tunggu semua target tersedia.
- `ORDER_FILL_MODE=partial`: ambil target yang tersedia saja.
- `MIN_AVAILABLE_ITEMS=1`: lanjut checkout jika minimal 1 target tersedia.
- `CHECKOUT_NOT_BEFORE=09:30:00`: tunggu sampai jam tersebut sebelum checkout.
- `RECHECK_STOCK_AFTER_WAIT=false`: setelah menunggu jam buka, langsung lanjut tanpa cek stok ulang.
- `LOCATION_EMPTY_MODAL_MAX_ATTEMPTS=0`: jika popup lokasi kosong, ulang terus sampai butik target muncul.
