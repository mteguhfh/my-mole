# Kontribusi untuk My Mole

Halo, terima kasih sudah mampir. My Mole adalah proyek open-source dan kami **sangat terbuka untuk kontribusi** dari siapa pun, baik yang baru mulai maupun yang sudah berpengalaman.

Kamu tidak harus langsung menulis kode. Laporan bug yang jelas, ide fitur, terjemahan, perbaikan dokumentasi, pengujian di Mac yang berbeda, dan masukan UI/UX juga sangat berarti.

## Cara berkontribusi

Beberapa hal yang bisa kamu bantu:

- **Perbaikan bug**: menemukan error, crash, tampilan rusak, atau perilaku yang tidak sesuai.
- **Fitur baru**: menambahkan kemampuan baru atau menyempurnakan fitur yang sudah ada.
- **Bahasa dan terjemahan**: menambah bahasa baru, memperbaiki terjemahan, atau membuat wording terasa lebih natural.
- **Dokumentasi**: memperbaiki README, panduan instalasi, screenshot, contoh penggunaan, dan penjelasan fitur.
- **Pengujian**: mencoba My Mole di Intel atau Apple Silicon, macOS Ventura atau versi yang lebih baru, lalu melaporkan hasilnya.
- **UI/UX dan aksesibilitas**: membuat antarmuka lebih jelas, nyaman, dan mudah digunakan.
- **Performa dan keamanan**: mengoptimalkan aplikasi atau membantu menemukan masalah keamanan secara bertanggung jawab.

Untuk perubahan kecil seperti typo, bug yang jelas, atau perbaikan terjemahan, silakan langsung buat pull request. Untuk fitur besar, perubahan arsitektur, atau penambahan bahasa yang membutuhkan struktur baru, sebaiknya buka issue terlebih dahulu supaya arahnya bisa didiskusikan dan pekerjaanmu tidak terbuang.

Sebelum membuat issue atau pull request, luangkan waktu sebentar untuk mencari apakah topik yang sama sudah pernah dibahas.

## Melaporkan bug

Gunakan template **Bug report** dan sertakan informasi berikut bila tersedia:

- versi My Mole;
- model Mac dan jenis chip, Intel atau Apple Silicon;
- versi macOS;
- langkah-langkah untuk mengulang masalah;
- hasil yang diharapkan dan hasil yang sebenarnya terjadi;
- screenshot, rekaman layar, atau log yang relevan.

Tolong hapus informasi pribadi dari screenshot dan log sebelum dibagikan, misalnya nama pengguna, alamat email, token, kata sandi, kunci API, dan path file yang bersifat pribadi.

Untuk dugaan celah keamanan atau informasi sensitif, jangan membuka issue publik. Gunakan fitur private vulnerability reporting GitHub bila tersedia, atau hubungi maintainer secara privat. Jangan pernah memposting kredensial atau data pribadi di issue maupun pull request.

## Mengusulkan fitur

Gunakan template **Feature request** dan ceritakan:

- masalah atau kebutuhan yang ingin diselesaikan;
- siapa yang akan terbantu oleh fitur tersebut;
- gambaran solusi yang kamu bayangkan;
- alternatif yang sudah kamu pertimbangkan, bila ada.

Ide yang belum sempurna tetap boleh disampaikan. Diskusi yang baik sering dimulai dari kebutuhan yang jelas, bukan dari solusi yang sudah final.

## Menambah atau memperbaiki bahasa

Kontribusi bahasa sangat kami sambut. Gunakan template **Translation** untuk mengusulkan bahasa baru atau perbaikan terjemahan yang cukup besar.

Saat menerjemahkan:

- gunakan bahasa yang natural untuk pengguna sehari-hari, bukan terjemahan kata per kata;
- jaga istilah teknis tetap konsisten;
- jangan mengubah placeholder, variabel, shortcut keyboard, nama fitur, atau format teks;
- periksa apakah teks tetap muat dan nyaman dibaca di antarmuka;
- bila struktur lokalisasi untuk bahasa tersebut belum tersedia, diskusikan dulu pendekatannya lewat issue.

Perbaikan kecil pada wording yang sudah ada boleh langsung dikirim lewat pull request.

## Menyiapkan lingkungan pengembangan

Kamu membutuhkan:

- macOS 13.0 atau lebih baru;
- Node.js 18 atau lebih baru;
- Rust toolchain;
- binary Mole CLI (`mo`) lokal untuk pengujian fitur yang memanggilnya.

Clone repository, install dependency, lalu jalankan mode pengembangan:

```sh
git clone https://github.com/mteguhfh/my-mole.git
cd my-mole
npm install
npm run tauri dev
```

Sebelum mengirim pull request, jalankan pemeriksaan yang relevan:

```sh
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

My Mole memiliki fitur yang dapat menghapus file, mengubah pengaturan sistem, dan mengontrol kipas. Saat menguji perubahan yang menyentuh area tersebut, gunakan data uji, manfaatkan mode preview bila tersedia, dan jangan menguji tindakan destruktif pada file penting. Jelaskan langkah pengujianmu di pull request, termasuk model Mac, chip, dan versi macOS yang digunakan.

## Membuat pull request

1. Fork repository ini.
2. Buat branch dari `main` dengan nama yang menggambarkan perubahanmu.
3. Buat perubahan yang fokus pada satu topik. Pull request kecil lebih mudah ditinjau daripada perubahan besar yang mencampur banyak hal.
4. Jalankan build dan test yang relevan.
5. Sertakan ringkasan perubahan, alasan perubahan, dan cara kamu mengujinya.
6. Untuk perubahan antarmuka, sertakan screenshot atau rekaman sebelum dan sesudah.
7. Tanggapi masukan review dengan terbuka. Maintainer mungkin meminta perubahan, menyarankan pendekatan lain, atau menutup pull request yang duplikat dan berada di luar arah proyek.

Tidak apa-apa jika pull request pertamamu belum sempurna. Selama komunikasinya jelas dan perubahannya bisa ditinjau, kami senang membantu mengarahkannya.

## Lisensi kontribusi

My Mole dilisensikan di bawah [MIT License](./LICENSE). Dengan mengirimkan kontribusi ke repository ini, kamu setuju bahwa kontribusimu juga dilisensikan di bawah MIT License yang sama. Tidak ada Contributor License Agreement (CLA) terpisah yang perlu kamu tandatangani.

Pastikan kontribusi yang kamu kirim adalah karya yang berhak kamu bagikan:

- hanya kirim kode, teks, gambar, ikon, font, atau aset lain yang kamu buat sendiri atau yang lisensinya mengizinkan penggunaan dan redistribusi dalam proyek ini;
- sebutkan sumber dan lisensi pihak ketiga di pull request;
- pertahankan copyright notice dan license notice yang wajib disertakan;
- jangan mengirim kode proprietary, materi rahasia, kredensial, atau konten yang melanggar hak orang lain.

My Mole adalah antarmuka desktop untuk Mole CLI. Mole CLI adalah proyek terpisah dengan lisensinya sendiri. Kontribusi untuk kode GUI di repository ini mengikuti MIT License, sedangkan kontribusi untuk Mole CLI harus mengikuti ketentuan repository dan lisensi proyek tersebut.

Jika kamu memakai bantuan AI saat membuat kontribusi, kamu tetap bertanggung jawab untuk memahami, meninjau, dan menguji hasilnya, serta memastikan tidak ada materi berhak cipta atau berlisensi tidak kompatibel yang ikut terkirim.

## Sikap selama berkolaborasi

Mari jaga ruang ini tetap ramah dan konstruktif:

- hormati kontributor, pengguna, dan maintainer lain;
- kritik ide dan kode, bukan orangnya;
- gunakan bahasa yang jelas dan tidak menyerang;
- terima perbedaan pendapat dan keputusan maintainer dengan lapang dada;
- jangan melakukan spam, pelecehan, diskriminasi, atau membagikan informasi pribadi orang lain.

Kontribusi yang melanggar hukum, Ketentuan Layanan GitHub, hak kekayaan intelektual, atau aturan keamanan dapat ditolak atau dihapus.

Terima kasih sudah membantu membuat My Mole lebih baik. Setiap laporan, terjemahan, pengujian, dan pull request sangat kami hargai.
