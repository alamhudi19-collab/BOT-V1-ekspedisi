export const selectors = {
  transactionPurposeModal: [
    'text=Konfirmasi Tujuan Transaksi',
    '.modal:has-text("Konfirmasi Tujuan Transaksi")',
    '[role="dialog"]:has-text("Konfirmasi Tujuan Transaksi")'
  ],
  transactionPurposeControls: [
    'select:near(:text("Pastikan tujuan transaksi"))',
    '.modal select',
    '[role="dialog"] select',
    '.modal .select2-selection',
    '[role="dialog"] .select2-selection',
    'text=Investasi/Pemakaian Pribadi'
  ],
  transactionPurposeConfirmButtons: [
    '.modal button[type="submit"]',
    '[role="dialog"] button[type="submit"]',
    '.modal input[type="submit"]',
    '[role="dialog"] input[type="submit"]',
    '.modal button:has-text("CONFIRM")',
    '.modal button:has-text("Confirm")',
    '.modal button:has-text("Konfirmasi")',
    '.modal button:has-text("Lanjut")',
    '.modal button:has-text("OK")',
    '[role="dialog"] button:has-text("CONFIRM")',
    '[role="dialog"] button:has-text("Confirm")',
    '[role="dialog"] button:has-text("Konfirmasi")',
    'button:has-text("CONFIRM")',
    'button:has-text("Confirm")',
    'button:has-text("Konfirmasi")'
  ],
  locationButtons: [
    'button:has-text("Ubah Lokasi")',
    'a:has-text("Ubah Lokasi")',
    'button:has-text("Rubah Lokasi")',
    'a:has-text("Rubah Lokasi")'
  ],
  locationModal: [
    '.modal:has-text("Ubah lokasi Butik")',
    '.modal:has-text("Ubah Lokasi Butik")',
    '[role="dialog"]:has-text("Ubah lokasi Butik")',
    '[role="dialog"]:has-text("Ubah Lokasi Butik")'
  ],
  locationSaveButtons: [
    '.modal button:has-text("SIMPAN PERUBAHAN")',
    '.modal button:has-text("Simpan Perubahan")',
    '[role="dialog"] button:has-text("SIMPAN PERUBAHAN")',
    '[role="dialog"] button:has-text("Simpan Perubahan")',
    '.modal button[type="submit"]',
    '[role="dialog"] button[type="submit"]'
  ],
  addToCartButtons: [
    'button:has-text("Tambah ke Keranjang")',
    'a:has-text("Tambah ke Keranjang")',
    '.btn:has-text("Tambah ke Keranjang")',
    '[class*="btn"]:has-text("Tambah ke Keranjang")',
    '.btn-success:has-text("Tambah")',
    'a.btn-success:has-text("Tambah")',
    'button:has-text("Tambahkan ke Keranjang")',
    'a:has-text("Tambahkan ke Keranjang")',
    'button:has-text("Keranjang")',
    'input[type="submit"][value*="Keranjang" i]',
    'input[type="button"][value*="Keranjang" i]'
  ],
  checkoutButtons: [
    'div:has-text("Metode Pembayaran") a:has-text("Checkout")',
    'div:has-text("Metode Pembayaran") button:has-text("Checkout")',
    'div:has-text("Total Harga") a:has-text("Checkout")',
    'div:has-text("Total Harga") button:has-text("Checkout")',
    'a:has-text("Checkout"):near(:text("Metode Pembayaran"))',
    'button:has-text("Checkout"):near(:text("Metode Pembayaran"))',
    '[class*="green"]:has-text("Checkout")',
    '[class*="success"]:has-text("Checkout")',
    '[class*="btn"]:has-text("Checkout")'
  ],
  finalSubmitButtons: [
    'button:has-text("Bayar Sekarang")',
    'button:has-text("Bayar")',
    'button:has-text("Pesan")',
    'button:has-text("Konfirmasi")',
    'button:has-text("Buat Pesanan")'
  ],
  quantityInputs: [
    'input[name*="qty" i]',
    'input[name*="quantity" i]',
    'input[type="number"]'
  ],
  branchControls: [
    'select[name*="branch" i]',
    'select[name*="store" i]',
    'select[name*="boutique" i]',
    'select[name*="location" i]'
  ],
  unavailableBadges: [
    'text=Belum tersedia',
    'text=Tidak tersedia',
    'text=Stok habis'
  ],
  optionCards: [
    'label',
    '.card',
    '.col-md-6',
    '.col-sm-6',
    '.row > div',
    'div'
  ],
  termsCheckboxes: [
    '#confirmCheckout',
    'input[name="confirmCheckout"]',
    'input[type="checkbox"]:near(:text("Syarat"))',
    'input[type="checkbox"]:near(:text("Ketentuan"))',
    'input[type="checkbox"]'
  ],
  loadingIndicators: [
    '.blockUI',
    '.loading',
    '.loader',
    '.preloader',
    '.spinner',
    '.spinner-border',
    '.fa-spinner',
    '.pace-active',
    '[class*="loading" i]',
    '[class*="loader" i]'
  ]
};










