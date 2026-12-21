# My Mole

Alternative open-source macOS GUI for [Mole](https://github.com/tw93/Mole) ([mole.fit](https://mole.fit)), built with Tauri 2, React, TypeScript, and Rust.

> **Disclaimer:** My Mole is **not** a fork of the closed-source official Mole desktop app and is not affiliated with `mole.fit`. It is an independent desktop wrapper that delegates cleanup, disk analysis, uninstall, optimize, and system status work to the open-source Mole CLI (`mo`) — using the fork at [mteguhfh/Mole](https://github.com/mteguhfh/Mole) (GPL-3.0).

## Features

| Tab | Source | Description |
|---|---|---|
| **Status** | `mo status --json` + AppleSMC | Live CPU/network sparklines, per-core bars, RAM/swap, Disk I/O, SMART status, battery, CPU/GPU temps, fan RPM & custom speed control, and top processes |
| **Analyze** | `mo analyze --json` | Breadcrumbs, quick-jump shortcuts, filter & sort, proportional size bars, Finder reveal, and single/multi-select Trash |
| **Clean** | `mo clean` (PTY) | Review-first preview (`--dry-run`), live terminal, `--debug` toggle, stop (`Ctrl+C`), and copy output |
| **Uninstall** | `mo uninstall` (PTY) | Remove apps and leftovers (defaults to Trash) |
| **Optimize** | `mo optimize` (PTY) | Refresh system caches and run maintenance tasks |
| **Purge** | `mo purge` (PTY) | Clean old project artifacts (`node_modules`, build outputs) |
| **Installer** | `mo installer` (PTY) | Find and remove `.dmg`, `.pkg`, and `.iso` installers |
| **Tools** | Native macOS + `caffeinate` | **Screen & Keyboard Clean Mode** (fullscreen black + `CGEventTap` input lock, hold `Esc` 2s to exit), **Keep Awake** (`caffeinate -di` with timers), and **Quick Actions** (Flush DNS, Restart Finder, Restart Dock, Empty Trash) |
| **History** | `mo history --json` | Cleanup totals, session filters, status badges, and direct links to `operations.log` / `deletions.log` |
| **Pengaturan** | Native + `mo` CLI | Dynamic CLI version/arch info, Touch ID `sudo` status, Dark/Light/System theme, Menu Bar metrics toggle, and interactive whitelist/purge-paths/slim terminals |

### Keyboard Shortcuts

- `Cmd+1` … `Cmd+9` — switch between tabs
- `Cmd+0` / `Cmd+,` — open Pengaturan (Settings)
- In **Analyze**: `Backspace` goes up one folder, `Esc` closes the confirmation modal
- In **Screen & Keyboard Clean Mode**: hold `Esc` for **2 seconds** (or hold the on-screen exit button for 2 seconds) to unlock and exit

### Menu Bar HUD

Click the menu bar icon to open a compact floating HUD:
- Health score, CPU, GPU, memory, free disk space, network, CPU/GPU temperatures, battery, and top processes
- Direct AppleSMC fan RPM readout and **Auto / Cool / Max** + custom percentage slider
- 1-click **Bersih Layar** (Screen & Keyboard Clean Mode) and **Anti-Tidur** (`caffeinate`) toggles
- Cleanup summary stats from `mo history --json`
- Polling pauses automatically when the HUD is hidden

Closing the main window keeps **My Mole** running in the menu bar. Right-click the tray icon and choose **Keluar** to quit completely.

## Requirements

- macOS 14.0+ (Intel or Apple Silicon)
- Local `mo` CLI binary installed at `~/.local/bin/mo` (or `~/Projects/mole/mole`) from [mteguhfh/Mole](https://github.com/mteguhfh/Mole) or [tw93/Mole](https://github.com/tw93/Mole)
- Node.js 18+ and Rust toolchain (to build from source)

## Build & Install

```sh
git clone https://github.com/mteguhfh/my-mole.git
cd my-mole
npm install
npm run tauri build -- --bundles app
cp -R "src-tauri/target/release/bundle/macos/My Mole.app" /Applications/
```

The `beforeBuildCommand` automatically compiles the bundled `smc-ctl` helper binary (`src-tauri/src/bin/smc-ctl.rs`) and copies it to `src-tauri/resources/smc-ctl`.

Development mode:

```sh
npm run tauri dev
```

## macOS Permissions

- **Accessibility** (*System Settings → Privacy & Security → Accessibility*): required for full system-key locking (`Cmd+Tab`, `Cmd+Q`, media keys) in Screen & Keyboard Clean Mode. Without it, the black overlay still works using window-level locking.
- **Desktop / Documents / Downloads / Full Disk Access**: prompted when scanning folders in **Analyze** or running deep cleanups.
- **Finder Automation**: required when moving items to Trash or emptying Trash.
- **Administrator privileges**: prompted by macOS for fan speed writes (`smc-ctl`), `Flush DNS`, and selected `mo` maintenance tasks.

## License

- **My Mole** GUI wrapper: [MIT License](./LICENSE)
- **Mole CLI** (`mo`, fork at [mteguhfh/Mole](https://github.com/mteguhfh/Mole)): GPL-3.0 (upstream: [tw93/Mole](https://github.com/tw93/Mole))
