use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use serde::Serialize;
use tauri::menu::{AboutMetadataBuilder, Menu, MenuBuilder, MenuItem, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, State};

mod monitor;
mod screen_clean;
pub mod smc_raw;
mod sys_tools;
mod tools;
mod tray;

struct PtySession {
    writer: Box<dyn Write + Send>,
    master: Box<dyn portable_pty::MasterPty + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

#[derive(Default)]
struct PtyState(Mutex<HashMap<String, PtySession>>);

#[derive(Clone, Copy, serde::Deserialize, serde::Serialize)]
pub struct TrayMetricsConfig {
    pub enabled: bool,
    pub cpu: bool,
    pub ram: bool,
    pub cpu_temp: bool,
    pub gpu_temp: bool,
}

impl Default for TrayMetricsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            cpu: true,
            ram: true,
            cpu_temp: true,
            gpu_temp: true,
        }
    }
}

#[derive(Clone, Copy)]
pub struct LastTrayMetrics {
    pub cpu: f32,
    pub mem: f64,
    pub disk: f64,
    pub cpu_temp: Option<f64>,
    pub gpu_temp: Option<f64>,
}

#[derive(Default)]
pub struct TrayPrefs {
    pub config: Mutex<TrayMetricsConfig>,
    pub last: Mutex<Option<LastTrayMetrics>>,
}

#[derive(Serialize)]
struct MoInfo {
    available: bool,
    binary_path: String,
    version: Option<String>,
    arch: String,
}

pub fn kill_all_ptys(app: &AppHandle) {
    if let Some(state) = app.try_state::<PtyState>() {
        let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
        for (_, mut session) in guard.drain() {
            let _ = session.child.kill();
        }
    }
}

fn mo_candidates(home: Option<&str>) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(home) = home {
        candidates.push(PathBuf::from(home).join(".local/bin/mo"));
    }
    // Homebrew uses /opt/homebrew on Apple Silicon and /usr/local on Intel.
    // A GUI launched from Finder often has a narrow PATH, so check both
    // absolute locations instead of relying on the bare `mo` name.
    candidates.push(PathBuf::from("/opt/homebrew/bin/mo"));
    candidates.push(PathBuf::from("/usr/local/bin/mo"));
    if let Some(home) = home {
        // Fallback to the local source checkout when no installed CLI exists.
        candidates.push(PathBuf::from(home).join("Projects/mole/mole"));
    }
    candidates
}

fn mo_binary() -> PathBuf {
    let home = std::env::var("HOME").ok();
    mo_candidates(home.as_deref())
        .into_iter()
        .find(|candidate| candidate.exists())
        .unwrap_or_else(|| PathBuf::from("mo"))
}

#[cfg(test)]
mod mo_binary_tests {
    use super::*;

    #[test]
    fn candidates_include_homebrew_locations() {
        let candidates = mo_candidates(Some("/Users/tester"));
        assert_eq!(candidates[0], PathBuf::from("/Users/tester/.local/bin/mo"));
        assert!(candidates.contains(&PathBuf::from("/opt/homebrew/bin/mo")));
        assert!(candidates.contains(&PathBuf::from("/usr/local/bin/mo")));
        assert_eq!(
            candidates.last(),
            Some(&PathBuf::from("/Users/tester/Projects/mole/mole"))
        );
    }

    #[test]
    fn candidates_without_home_still_include_homebrew() {
        assert_eq!(
            mo_candidates(None),
            vec![
                PathBuf::from("/opt/homebrew/bin/mo"),
                PathBuf::from("/usr/local/bin/mo"),
            ]
        );
    }
}

#[derive(Serialize)]
struct CmdResult {
    code: i32,
    stdout: String,
    stderr: String,
}

#[tauri::command]
async fn run_mo(args: Vec<String>) -> Result<CmdResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let out = std::process::Command::new(mo_binary())
            .args(&args)
            .env("NO_COLOR", "1")
            .output()
            .map_err(|e| format!("spawn failed: {e}"))?;
        Ok(CmdResult {
            code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&out.stdout).to_string(),
            stderr: String::from_utf8_lossy(&out.stderr).to_string(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mo_info() -> Result<MoInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bin = mo_binary();
        let binary_path = bin.display().to_string();
        let arch = std::env::consts::ARCH.to_string();
        let out = std::process::Command::new(&bin)
            .arg("--version")
            .env("NO_COLOR", "1")
            .output();
        match out {
            Ok(o) if o.status.success() => {
                let text = String::from_utf8_lossy(&o.stdout);
                let version = text
                    .lines()
                    .find_map(|line| {
                        let t = line.trim();
                        t.strip_prefix("Mole version ").map(|v| v.trim().to_string())
                    })
                    .or_else(|| {
                        text.lines()
                            .map(str::trim)
                            .find(|l| !l.is_empty())
                            .map(str::to_string)
                    });
                MoInfo {
                    available: true,
                    binary_path,
                    version,
                    arch,
                }
            }
            _ => MoInfo {
                available: false,
                binary_path,
                version: None,
                arch,
            },
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn reveal(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        std::process::Command::new("open")
            .args(["-R", &path])
            .status()
            .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_file(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let status = std::process::Command::new("open")
            .arg(&path)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err(format!("gagal membuka {path}"));
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn trash_single(path: &str) -> Result<(), String> {
    let script = format!(
        "tell application \"Finder\" to delete POSIX file \"{}\"",
        path.replace('\\', "\\\\").replace('"', "\\\"")
    );
    let out = std::process::Command::new("osascript")
        .args(["-e", &script])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

#[tauri::command]
async fn trash(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || trash_single(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn trash_many(paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut errors = Vec::new();
        for p in paths {
            if let Err(e) = trash_single(&p) {
                errors.push(format!("{p}: {e}"));
            }
        }
        if !errors.is_empty() {
            return Err(format!(
                "Gagal memindahkan {} item:\n{}",
                errors.len(),
                errors.join("\n")
            ));
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn pty_start(
    app: AppHandle,
    state: State<'_, PtyState>,
    id: String,
    args: Vec<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    let mut cmd = CommandBuilder::new(mo_binary());
    for a in &args {
        cmd.arg(a);
    }
    cmd.env("TERM", "xterm-256color");
    if let Ok(home) = std::env::var("HOME") {
        cmd.cwd(home);
    }

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let event_id = id.clone();
    let handle = app.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let chunk = String::from_utf8_lossy(&buf[..n]).to_string();
                    let _ = handle.emit("pty:data", (&event_id, chunk));
                }
                Err(_) => break,
            }
        }
        let _ = handle.emit("pty:exit", event_id);
    });

    state.0.lock().unwrap().insert(
        id,
        PtySession {
            writer,
            master: pair.master,
            child,
        },
    );
    Ok(())
}

#[tauri::command]
fn pty_write(state: State<'_, PtyState>, id: String, data: String) -> Result<(), String> {
    let mut guard = state.0.lock().unwrap();
    let session = guard.get_mut(&id).ok_or("no session")?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    session.writer.flush().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn pty_resize(state: State<'_, PtyState>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    let guard = state.0.lock().unwrap();
    let session = guard.get(&id).ok_or("no session")?;
    session
        .master
        .resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn pty_kill(state: State<'_, PtyState>, id: String) -> Result<(), String> {
    let mut guard = state.0.lock().unwrap();
    if let Some(mut session) = guard.remove(&id) {
        let _ = session.child.kill();
    }
    Ok(())
}

fn smc_helper(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(dir) = app.path().resource_dir() {
        let p = dir.join("smc-ctl");
        if p.exists() {
            return Some(p);
        }
        let p2 = dir.join("resources/smc-ctl");
        if p2.exists() {
            return Some(p2);
        }
    }
    let dev = PathBuf::from("target/release/smc-ctl");
    if dev.exists() {
        return Some(dev);
    }
    None
}

#[tauri::command]
async fn fans() -> Result<Vec<smc_raw::FanInfo>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let smc = smc_raw::Smc::new().map_err(|e| e.to_string())?;
        Ok(smc.read_fans())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn temps() -> Result<smc_raw::TempsInfo, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let smc = smc_raw::Smc::new().map_err(|e| e.to_string())?;
        Ok(smc.read_temps())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fan_control(app: AppHandle, mode: String, percent: Option<u8>) -> Result<String, String> {
    let helper = smc_helper(&app).ok_or("helper smc-ctl tidak ada")?;
    let cmd = match mode.as_str() {
        "auto" | "cool" | "max" => format!("'{}' {}", helper.display(), mode),
        "percent" => {
            let pct = percent.ok_or("persen wajib diisi")?.min(100);
            format!("'{}' set-all {}", helper.display(), pct)
        }
        _ => return Err("mode tidak dikenal".into()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let script = format!(
            "do shell script \"{}\" with administrator privileges",
            cmd.replace('\\', "\\\\").replace('"', "\\\"")
        );
        let out = std::process::Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).to_string();
            if err.contains("-128") {
                return Err("dibatalkan".into());
            }
            return Err(err.trim().to_string());
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn set_tray_metrics(app: AppHandle, prefs: State<'_, TrayPrefs>, config: TrayMetricsConfig) {
    *prefs.config.lock().unwrap_or_else(|e| e.into_inner()) = config;
    tray::apply_tray_title(&app);
}

#[tauri::command]
fn show_main_tab(app: AppHandle, tab: String) -> Result<(), String> {
    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
        let _ = app.emit("hud:visible", false);
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    let _ = app.emit("nav", tab);
    Ok(())
}

#[tauri::command]
fn home_dir() -> String {
    std::env::var("HOME").unwrap_or_else(|_| "/".into())
}

#[derive(Serialize)]
struct UpdateCheckResult {
    current_version: String,
    latest_version: String,
    update_available: bool,
    release_url: String,
    release_notes: Option<String>,
    published_at: Option<String>,
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let trimmed = v.trim().trim_start_matches(['v', 'V']);
    let mut parts = trimmed.split('.').map(|p| {
        p.chars()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse::<u64>()
            .unwrap_or(0)
    });
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

#[tauri::command]
async fn check_update(app: AppHandle) -> Result<UpdateCheckResult, String> {
    let current = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let ua = format!("My-Mole/{current}");
        let latest_out = std::process::Command::new("/usr/bin/curl")
            .args([
                "-fsSL",
                "--max-time",
                "8",
                "-H",
                "Accept: application/vnd.github+json",
                "-H",
                &format!("User-Agent: {ua}"),
                "https://api.github.com/repos/mteguhfh/my-mole/releases/latest",
            ])
            .output()
            .map_err(|e| format!("gagal menghubungi GitHub: {e}"))?;

        if latest_out.status.success() {
            let val: serde_json::Value = serde_json::from_slice(&latest_out.stdout)
                .map_err(|e| format!("respons GitHub tidak valid: {e}"))?;
            let tag = val["tag_name"]
                .as_str()
                .ok_or("tag rilis tidak ditemukan")?
                .trim()
                .to_string();
            let latest_clean = tag.trim_start_matches(['v', 'V']).to_string();
            let release_url = val["html_url"]
                .as_str()
                .unwrap_or("https://github.com/mteguhfh/my-mole/releases")
                .to_string();
            let release_notes = val["body"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
            let published_at = val["published_at"].as_str().map(str::to_string);
            let update_available = parse_semver(&latest_clean) > parse_semver(&current);
            return Ok(UpdateCheckResult {
                current_version: current,
                latest_version: latest_clean,
                update_available,
                release_url,
                release_notes,
                published_at,
            });
        }

        // Fallback to tags endpoint when no GitHub release exists yet.
        let tags_out = std::process::Command::new("/usr/bin/curl")
            .args([
                "-fsSL",
                "--max-time",
                "8",
                "-H",
                "Accept: application/vnd.github+json",
                "-H",
                &format!("User-Agent: {ua}"),
                "https://api.github.com/repos/mteguhfh/my-mole/tags?per_page=1",
            ])
            .output()
            .map_err(|e| format!("gagal menghubungi GitHub: {e}"))?;

        if !tags_out.status.success() {
            return Err("Gagal mengecek pembaruan dari GitHub (cek koneksi internet).".into());
        }

        let arr: serde_json::Value = serde_json::from_slice(&tags_out.stdout)
            .map_err(|e| format!("respons GitHub tidak valid: {e}"))?;
        let tag = arr
            .as_array()
            .and_then(|a| a.first())
            .and_then(|t| t["name"].as_str())
            .map(|s| s.trim_start_matches(['v', 'V']).to_string());

        match tag {
            Some(latest_clean) => Ok(UpdateCheckResult {
                update_available: parse_semver(&latest_clean) > parse_semver(&current),
                current_version: current,
                latest_version: latest_clean,
                release_url: "https://github.com/mteguhfh/my-mole/releases".into(),
                release_notes: None,
                published_at: None,
            }),
            None => Ok(UpdateCheckResult {
                current_version: current.clone(),
                latest_version: current,
                update_available: false,
                release_url: "https://github.com/mteguhfh/my-mole/releases".into(),
                release_notes: None,
                published_at: None,
            }),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn build_app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let about = AboutMetadataBuilder::new()
        .name(Some("My Mole"))
        .short_version(Some(app.package_info().version.to_string()))
        .version(Some("3"))
        .credits(Some(
            "by mteguhfh\ngithub.com/mteguhfh/my-mole\n\nAlternative open-source macOS GUI for Mole (tw93/Mole)",
        ))
        .copyright(Some("© 2026 mteguhfh"))
        .build();

    let check_upd = MenuItem::with_id(app, "check-update", "Check for Updates…", true, None::<&str>)?;

    let app_menu = SubmenuBuilder::new(app, "My Mole")
        .item(&PredefinedMenuItem::about(app, Some("About My Mole"), Some(about))?)
        .item(&check_upd)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let window_menu = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .build()?;

    MenuBuilder::new(app)
        .items(&[&app_menu, &edit_menu, &window_menu])
        .build()
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let running = Arc::new(AtomicBool::new(true));
    let running_for_setup = running.clone();
    let running_for_exit = running.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(PtyState::default())
        .manage(TrayPrefs::default())
        .manage(screen_clean::ScreenCleanState::default())
        .manage(tools::CaffeinateState::default())
        .invoke_handler(tauri::generate_handler![
            run_mo,
            mo_info,
            reveal,
            open_file,
            trash,
            trash_many,
            pty_start,
            pty_write,
            pty_resize,
            pty_kill,
            fans,
            temps,
            monitor::live_metrics,
            fan_control,
            set_tray_metrics,
            show_main_tab,
            home_dir,
            app_version,
            check_update,
            screen_clean::accessibility_trusted,
            screen_clean::open_accessibility_settings,
            screen_clean::screen_clean_status,
            screen_clean::start_screen_clean,
            screen_clean::stop_screen_clean,
            tools::caffeinate_status,
            tools::caffeinate_start,
            tools::caffeinate_stop,
            tools::quick_action,
            sys_tools::list_startup_items,
            sys_tools::toggle_startup_item,
            sys_tools::list_listening_ports,
            sys_tools::kill_port_process,
            sys_tools::fetch_system_info
        ])
        .setup(move |app| {
            let menu = build_app_menu(app.handle())?;
            app.set_menu(menu)?;
            tray::build(app.handle())?;
            tray::spawn_sampler(app.handle().clone(), running_for_setup.clone());
            Ok(())
        })
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "check-update" {
                tray::show_main(app);
                let _ = app.emit("nav", "settings");
                let _ = app.emit("app:check-update", ());
            }
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                let _ = window.hide();
            }
            tauri::WindowEvent::Focused(false) if window.label() == "hud" => {
                let _ = window.hide();
                let _ = window.app_handle().emit("hud:visible", false);
            }
            tauri::WindowEvent::Focused(true) if window.label() == "hud" => {}
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(move |app, event| match event {
            tauri::RunEvent::Exit => {
                running_for_exit.store(false, Ordering::Relaxed);
                screen_clean::stop_internal(app);
                tools::stop_all(app);
                kill_all_ptys(app);
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } => {
                if !has_visible_windows {
                    tray::show_main(app);
                }
            }
            _ => {}
        });
}
