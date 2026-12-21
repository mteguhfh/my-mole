use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use sysinfo::{Disks, System};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub const TRAY_ID: &str = "mole-tray";

pub fn format_tray_title(cfg: crate::TrayMetricsConfig, m: &crate::LastTrayMetrics) -> Option<String> {
    if !cfg.enabled {
        return None;
    }
    let mut parts: Vec<String> = Vec::new();
    if cfg.cpu && cfg.cpu_temp {
        match m.cpu_temp {
            Some(t) => parts.push(format!("CPU {:.0}% {t:.0}°", m.cpu)),
            None => parts.push(format!("CPU {:.0}%", m.cpu)),
        }
    } else if cfg.cpu {
        parts.push(format!("CPU {:.0}%", m.cpu));
    } else if cfg.cpu_temp {
        match m.cpu_temp {
            Some(t) => parts.push(format!("CPU {t:.0}°C")),
            None => parts.push("CPU —".into()),
        }
    }
    if cfg.gpu_temp {
        match m.gpu_temp {
            Some(t) => parts.push(format!("GPU {t:.0}°C")),
            None => parts.push("GPU —".into()),
        }
    }
    if cfg.ram {
        parts.push(format!("RAM {:.0}%", m.mem));
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" · "))
    }
}

pub fn apply_tray_title(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let Some(prefs) = app.try_state::<crate::TrayPrefs>() else {
        return;
    };
    let cfg = *prefs.config.lock().unwrap_or_else(|e| e.into_inner());
    if !cfg.enabled {
        let _ = tray.set_title(None::<&str>);
        return;
    }
    let last = *prefs.last.lock().unwrap_or_else(|e| e.into_inner());
    let title = last.and_then(|m| format_tray_title(cfg, &m));
    let _ = tray.set_title(title.as_deref());
}

pub fn spawn_sampler(app: AppHandle, running: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        let mut sys = System::new().ok();
        let mut disks = Disks::new_with_refreshed_list().ok();
        let smc = crate::smc_raw::Smc::new().ok();
        if let Some(s) = sys.as_mut() {
            s.refresh_cpu_usage();
        }
        let mut first = true;
        while running.load(Ordering::Relaxed) {
            let wait = if first {
                first = false;
                Duration::from_millis(300)
            } else {
                Duration::from_secs(3)
            };
            std::thread::sleep(wait);
            if !running.load(Ordering::Relaxed) {
                break;
            }
            let (cpu, mem) = if let Some(s) = sys.as_mut() {
                s.refresh_cpu_usage();
                s.refresh_memory();
                let cpu = s.global_cpu_usage();
                let mem = if s.total_memory() > 0 {
                    s.used_memory() as f64 / s.total_memory() as f64 * 100.0
                } else {
                    0.0
                };
                (cpu, mem)
            } else {
                (0.0, 0.0)
            };

            let disk = if let Some(ds) = disks.as_mut() {
                ds.refresh(false);
                ds.iter()
                    .find(|d| d.mount_point() == std::path::Path::new("/"))
                    .map(|d| {
                        let total = d.total_space();
                        if total == 0 {
                            0.0
                        } else {
                            (total - d.available_space()) as f64 / total as f64 * 100.0
                        }
                    })
                    .unwrap_or(0.0)
            } else {
                0.0
            };

            let temps = smc.as_ref().map(|s| s.read_temps());
            let cpu_temp = temps.as_ref().and_then(|t| t.cpu_temp);
            let gpu_temp = temps.as_ref().and_then(|t| t.gpu_temp);

            let metrics = crate::LastTrayMetrics {
                cpu,
                mem,
                disk,
                cpu_temp,
                gpu_temp,
            };

            if let Some(prefs) = app.try_state::<crate::TrayPrefs>() {
                *prefs.last.lock().unwrap_or_else(|e| e.into_inner()) = Some(metrics);
            }

            let mut temp_parts = Vec::new();
            if let Some(t) = cpu_temp {
                temp_parts.push(format!("CPU {t:.0}°C"));
            }
            if let Some(t) = gpu_temp {
                temp_parts.push(format!("GPU {t:.0}°C"));
            }
            let tooltip = if temp_parts.is_empty() {
                format!("My Mole · CPU {cpu:.0}%  RAM {mem:.0}%  DSK {disk:.0}%")
            } else {
                format!(
                    "My Mole · CPU {cpu:.0}%  RAM {mem:.0}%  DSK {disk:.0}%  ·  {}",
                    temp_parts.join("  ")
                )
            };

            if let Some(tray) = app.tray_by_id(TRAY_ID) {
                let _ = tray.set_tooltip(Some(&tooltip));
            }
            apply_tray_title(&app);
        }
    });
}

fn show_hud_default(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }
    let Some(win) = app.get_webview_window("hud") else {
        return;
    };
    if let Ok(Some(mon)) = win.primary_monitor() {
        let scale = mon.scale_factor();
        let w = win.outer_size().map(|s| s.width as i32).unwrap_or(320);
        let x = (mon.size().width as f64 / scale) as i32 - w - 12;
        let _ = win.set_position(tauri::PhysicalPosition::new(
            (x as f64 * scale) as i32,
            (34.0 * scale) as i32,
        ));
    }
    let _ = win.show();
    let _ = win.set_focus();
    let _ = app.emit("hud:visible", true);
    let _ = app.emit("hud:refresh", ());
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Buka My Mole", true, None::<&str>)?;
    let screen_clean = MenuItem::with_id(app, "screen-clean", "Bersih Layar & Keyboard", true, None::<&str>)?;
    let clean = MenuItem::with_id(app, "clean", "Clean", true, None::<&str>)?;
    let status = MenuItem::with_id(app, "status", "Status", true, None::<&str>)?;
    let check_upd = MenuItem::with_id(app, "check-update", "Cek Pembaruan…", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Keluar", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &screen_clean, &clean, &status, &check_upd, &quit])?;

    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .icon_as_template(true)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "screen-clean" => {
                let _ = crate::screen_clean::start_screen_clean_from_app(app);
            }
            "clean" => {
                show_main(app);
                let _ = app.emit("nav", "clean");
            }
            "status" => {
                show_main(app);
                let _ = app.emit("nav", "status");
            }
            "check-update" => {
                show_main(app);
                let _ = app.emit("nav", "settings");
                let _ = app.emit("app:check-update", ());
            }
            "quit" => {
                crate::screen_clean::stop_internal(app);
                crate::tools::stop_all(app);
                crate::kill_all_ptys(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                toggle_hud(tray.app_handle(), rect);
            }
        })
        .build(app)?;

    if std::env::var("MOLE_HUD_OPEN").is_ok() {
        show_hud_default(app);
    }

    Ok(())
}

fn activate_app() {
    #[cfg(target_os = "macos")]
    {
        use objc2::MainThreadMarker;
        use objc2_app_kit::NSApplication;
        match MainThreadMarker::new() {
            Some(mtm) => {
                let ns_app = NSApplication::sharedApplication(mtm);
                #[allow(deprecated)]
                ns_app.activateIgnoringOtherApps(true);
                ns_app.activate();
            }
            None => {}
        }
    }
}

fn toggle_hud(app: &AppHandle, rect: tauri::Rect) {
    let Some(win) = app.get_webview_window("hud") else {
        return;
    };
    if win.is_visible().unwrap_or(false) {
        let _ = win.hide();
        let _ = app.emit("hud:visible", false);
        return;
    }

    let scale = win.scale_factor().unwrap_or(1.0);
    let size = win
        .outer_size()
        .unwrap_or(tauri::PhysicalSize::new(320, 640));

    let anchor = rect.position.to_physical::<i32>(scale);
    let anchor_size = rect.size.to_physical::<u32>(scale);

    let mut x = anchor.x + anchor_size.width as i32 / 2 - size.width as i32 / 2;
    let y = anchor.y + anchor_size.height as i32 + 6;

    let mon = app
        .monitor_from_point(
            (anchor.x + anchor_size.width as i32 / 2) as f64,
            (anchor.y + anchor_size.height as i32 / 2) as f64,
        )
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten());
    if let Some(mon) = mon {
        let m_pos = mon.position();
        let m_size = mon.size();
        let margin = (8.0 * scale) as i32;
        let min_x = m_pos.x + margin;
        let max_x = (m_pos.x + m_size.width as i32 - size.width as i32 - margin).max(min_x);
        x = x.clamp(min_x, max_x);
    }

    let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    let _ = win.show();
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = handle.get_webview_window("hud") {
            activate_app();
            let _ = w.set_focus();
            #[cfg(target_os = "macos")]
            {
                use objc2::MainThreadMarker;
                use objc2_app_kit::{NSFloatingWindowLevel, NSWindow, NSWindowCollectionBehavior};
                if let Ok(ptr) = w.ns_window() {
                    if let Some(_mtm) = MainThreadMarker::new() {
                        let ns_win: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
                        ns_win.setLevel(NSFloatingWindowLevel);
                        ns_win.setCollectionBehavior(
                            NSWindowCollectionBehavior::CanJoinAllSpaces
                                | NSWindowCollectionBehavior::FullScreenAuxiliary,
                        );
                        ns_win.makeKeyAndOrderFront(None);
                        ns_win.orderFrontRegardless();
                    }
                }
            }
        }
    });
    let _ = app.emit("hud:visible", true);
    let _ = app.emit("hud:refresh", ());
}

pub fn show_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}
