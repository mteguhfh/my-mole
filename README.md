<div align="center">
  <img src="docs/icon.png" width="88" alt="My Mole Icon" />
  <h1>My Mole</h1>
  <p><strong>Antarmuka desktop macOS open-source yang modern, ringan, dan intuitif untuk <a href="https://github.com/tw93/Mole">Mole</a> CLI.</strong></p>
  <p>
    <a href="https://github.com/mteguhfh/my-mole/releases/latest"><img src="https://img.shields.io/badge/release-v1.2.2-5eead4?style=flat-square&logo=github" alt="Release v1.2.2" /></a>
    <img src="https://img.shields.io/badge/macOS-13%2B-12151a?style=flat-square&logo=apple&logoColor=white" alt="macOS 13+" />
    <img src="https://img.shields.io/badge/built%20with-Tauri%202%20%C2%B7%20Rust%20%C2%B7%20React-38bdf8?style=flat-square" alt="Tauri 2 · Rust · React" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-4ade80?style=flat-square" alt="MIT License" /></a>
    <a href="https://mteguhfh.github.io/my-mole/"><img src="https://img.shields.io/badge/showcase-GitHub%20Pages-c084fc?style=flat-square" alt="GitHub Pages" /></a>
    <a href="https://www.patreon.com/cw/waladhoolin"><img src="https://img.shields.io/badge/Patreon-support-f96854?style=flat-square&logo=patreon&logoColor=white" alt="Support on Patreon" /></a>
  </p>
  <p>
    <a href="https://mteguhfh.github.io/my-mole/"><strong>🌐 Landing Page & Showcase Interaktif</strong></a> ·
    <a href="https://github.com/mteguhfh/my-mole/releases"><strong>📦 Unduh / Rilis</strong></a> ·
    <a href="https://github.com/mteguhfh/Mole"><strong>⚙️ Fork CLI Mole</strong></a>
  </p>
</div>

<p align="center">
  <img src="docs/screenshots/status-summary.png" alt="My Mole — Ringkasan Cockpit" width="100%" />
</p>

> **Disclaimer:** **My Mole** **bukan** fork dari aplikasi desktop resmi berbayar (`mole.fit`) dan tidak berafiliasi dengannya. My Mole adalah GUI macOS independen open-source yang membungkus CLI open-source [Mole](https://github.com/tw93/Mole) (`mo`) — menggunakan fork di [mteguhfh/Mole](https://github.com/mteguhfh/Mole) (GPL-3.0).

---

## ✨ Tampilan Antarmuka

Jelajahi tampilan **My Mole v1.2.2** — lengkap dengan **Cockpit Ringkasan**, **Master–Detail Performa**, **kontrol kipas manual LED**, **13+ sensor suhu AppleSMC**, **Startup Apps**, **Port Killer**, **Info Sistem**, dan **kustomisasi metrik Menu Bar**.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/status-summary.png" alt="Ringkasan Cockpit" /><br/>
      <sub><strong>Ringkasan Cockpit</strong> — LED meter vertikal, CPU + suhu dual-axis, top proses, memori, disk & termal</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/perf-cpu.png" alt="Performa CPU Per-Core" /><br/>
      <sub><strong>Performa CPU</strong> — Grafik live per-core (16 logical core) & ringkasan total + mini sparkline rail</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/perf-thermals-fan.png" alt="Termal dan Kontrol Kipas" /><br/>
      <sub><strong>Termal & Kontrol Kipas LED</strong> — Grafik CPU/GPU dual-trace, preset Auto/Cool/Max & slider manual</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/perf-sensors.png" alt="Sensor Suhu AppleSMC" /><br/>
      <sub><strong>13+ Sensor Suhu AppleSMC</strong> — Trace oscilloscope live untuk CPU, GPU, mainboard, Wi-Fi, chassis & baterai</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/perf-gpu.png" alt="Monitoring GPU Live" /><br/>
      <sub><strong>Monitoring GPU Live</strong> — Deteksi multi-GPU (Intel & AMD / Apple) lengkap dengan suhu, VRAM, clock & daya</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/settings.png" alt="Pengaturan dan Menu Bar" /><br/>
      <sub><strong>Pengaturan & Cek Pembaruan</strong> — Tema Gelap/Terang/Sistem, pilih metrik Menu Bar & cek rilis GitHub</sub>
    </td>
  </tr>
</table>

---

## 🚀 Fitur Utama

| Tab / Area | Sumber Data | Deskripsi |
|---|---|---|
| **Status (Ringkasan & Performa)** | `mo status --json` + AppleSMC + `ioreg` + `ps` | Mode ganda: **Cockpit Ringkasan** (`SYS` LED meter, CPU + suhu dual-axis, top proses, memori auto-range, jaringan/disk/termal) & **Master–Detail Performa** (per-core CPU grid, multi-GPU live, energi/baterai, kontrol kipas LED, dan 13+ sensor AppleSMC) |
| **Analyze** | `mo analyze --json` | Breadcrumb interaktif, shortcut folder cepat, filter & sort, proportional size bar, reveal in Finder, serta single/multi-select ke Trash |
| **Clean** | `mo clean` (PTY) | Review-first preview (`--dry-run`), live terminal, toggle `--debug`, tombol Hentikan (`Ctrl+C`), dan salin output |
| **Uninstall** | `mo uninstall` (PTY) | Hapus aplikasi beserta leftover (default masuk Trash) |
| **Optimize** | `mo optimize` (PTY) | Segarkan cache sistem dan jalankan perawatan macOS |
| **Purge** | `mo purge` (PTY) | Bersihkan artefak proyek lama (`node_modules`, build output) |
| **Installer** | `mo installer` (PTY) | Cari dan bersihkan file installer `.dmg`, `.pkg`, dan `.iso` |
| **Tools** | Native macOS + `launchctl` + `lsof` + `system_profiler` | 4 sub-tab: **Utilitas** (Mode Bersih Layar & Keyboard + `caffeinate` + Quick Actions), **Startup Apps / LaunchAgents** (kelola `~/Library/LaunchAgents`), **Port Killer** (pantau TCP LISTEN & `SIGTERM`/`SIGKILL`), dan **Info Sistem** (8 kategori hardware/OS lengkap) |
| **History** | `mo history --json` | Ringkasan total ruang yang dibersihkan, filter sesi, badge status, dan akses langsung ke `operations.log` / `deletions.log` |
| **Pengaturan** | Native + `mo` CLI | Info versi/arsitektur CLI dinamis, status Touch ID `sudo`, tema Gelap/Terang/Sistem, kustomisasi metrik Menu Bar (CPU %, RAM %, Suhu CPU, Suhu GPU), tombol **Cek Pembaruan** GitHub Releases, dan terminal utilitas interaktif |

### ⌨️ Pintasan Keyboard

- `Cmd+1` … `Cmd+9` — pindah antar tab dengan cepat
- `Cmd+0` / `Cmd+,` — buka **Pengaturan**
- Di **Analyze**: `Backspace` naik satu folder, `Esc` tutup dialog konfirmasi
- Di **Mode Bersih Layar & Keyboard**: tahan `Esc` selama **2 detik** (atau tahan tombol keluar di layar selama 2 detik)

### 📊 Menu Bar HUD & Metrik Live

Klik ikon **My Mole** di menu bar macOS untuk membuka HUD melayang:
- Pilih metrik yang tampil langsung di samping ikon menu bar: **CPU %**, **RAM %**, **Suhu CPU**, dan **Suhu GPU**
- Pantau health score, CPU, GPU, RAM, ruang disk, jaringan, suhu, baterai, dan top proses
- Kontrol kipas AppleSMC **Auto / Cool / Max** + slider kecepatan manual 0–100%
- Toggle 1-klik **Bersih Layar** dan **Anti-Tidur** (`caffeinate`)
- Polling otomatis berhenti saat HUD disembunyikan sehingga hemat daya

Menutup jendela utama akan menyembunyikan **My Mole** ke menu bar. Klik kanan ikon tray dan pilih **Keluar** untuk menutup penuh.

---

## 🛠️ Persyaratan

- **macOS 13.0+** (Intel `x86_64` atau Apple Silicon `arm64`)
- Binary CLI `mo` lokal di `~/.local/bin/mo` (atau `~/Projects/mole/mole`) dari [mteguhfh/Mole](https://github.com/mteguhfh/Mole) atau [tw93/Mole](https://github.com/tw93/Mole)
- **Node.js 18+** dan **Rust toolchain** (jika membangun dari source)

## 📦 Download & Install

Unduh **`.dmg` Universal macOS** (mendukung Intel & Apple Silicon) yang dibangun otomatis oleh GitHub Actions di halaman [Releases](https://github.com/mteguhfh/my-mole/releases/latest), atau build langsung dari source:

```sh
git clone https://github.com/mteguhfh/my-mole.git
cd my-mole
npm install
npm run tauri build -- --bundles app
cp -R "src-tauri/target/release/bundle/macos/My Mole.app" /Applications/
```

`beforeBuildCommand` otomatis mengompilasi helper `smc-ctl` (`src-tauri/src/bin/smc-ctl.rs`) dan menyalinnya ke `src-tauri/resources/smc-ctl`.

Mode pengembangan:

```sh
npm run tauri dev
```

## 🔐 Izin macOS

- **Accessibility** (*System Settings → Privacy & Security → Accessibility*): diperlukan agar tombol sistem (`Cmd+Tab`, `Cmd+Q`, media keys) ikut terkunci penuh di **Mode Bersih Layar & Keyboard**. Tanpa izin ini, overlay hitam tetap berfungsi di level jendela.
- **Desktop / Documents / Downloads / Full Disk Access**: diminta saat memindai folder di **Analyze** atau pembersihan mendalam.
- **Finder Automation**: diperlukan saat memindahkan item ke Trash atau mengosongkan Trash.
- **Hak Administrator**: diminta oleh macOS saat mengubah kecepatan kipas (`smc-ctl`), `Flush DNS`, dan beberapa tugas maintenance `mo`.

## 🤝 Kontribusi

My Mole adalah proyek open-source dan kami sangat terbuka untuk kontribusi. Kamu bisa membantu lewat fitur baru, perbaikan bug, penambahan atau perbaikan bahasa, dokumentasi, pengujian di Intel dan Apple Silicon, masukan UI/UX, aksesibilitas, performa, maupun keamanan.

Kontribusi kecil seperti typo dan perbaikan wording boleh langsung dikirim lewat pull request. Untuk fitur besar atau bahasa baru, buka issue dulu supaya arahnya bisa didiskusikan bersama. Baca [panduan kontribusi](./CONTRIBUTING.md) untuk cara melaporkan bug, mengusulkan fitur dan bahasa, menyiapkan lingkungan pengembangan, serta ketentuan lisensi MIT untuk kontribusi.

## ☕ Dukung Proyek

My Mole gratis dan open-source. Kalau proyek ini bermanfaat buat kamu, kamu bisa mendukung pengembangannya lewat [Patreon](https://www.patreon.com/cw/waladhoolin).

## 📄 Lisensi & Kredit

- **My Mole** (GUI wrapper): [MIT License](./LICENSE) — oleh **[@mteguhfh](https://github.com/mteguhfh)**
- **Mole CLI** (`mo`, fork di [mteguhfh/Mole](https://github.com/mteguhfh/Mole)): GPL-3.0 (upstream: [tw93/Mole](https://github.com/tw93/Mole))
