use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

struct CaffeinateSession {
    child: Child,
    expires_at_ms: Option<u64>,
    label: String,
}

#[derive(Default)]
pub struct CaffeinateState(Mutex<Option<CaffeinateSession>>);

#[derive(Serialize, Clone)]
pub struct CaffeinateStatus {
    pub active: bool,
    pub expires_at_ms: Option<u64>,
    pub label: Option<String>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn format_label(minutes: Option<u64>) -> String {
    match minutes {
        Some(m) if m > 0 && m % 60 == 0 => format!("{} jam", m / 60),
        Some(m) if m > 0 => format!("{m} menit"),
        _ => "Tanpa batas".into(),
    }
}

fn refresh_locked(guard: &mut Option<CaffeinateSession>) -> CaffeinateStatus {
    if let Some(session) = guard.as_mut() {
        match session.child.try_wait() {
            Ok(Some(_)) | Err(_) => {
                *guard = None;
            }
            Ok(None) => {
                return CaffeinateStatus {
                    active: true,
                    expires_at_ms: session.expires_at_ms,
                    label: Some(session.label.clone()),
                };
            }
        }
    }
    CaffeinateStatus {
        active: false,
        expires_at_ms: None,
        label: None,
    }
}

#[tauri::command]
pub fn caffeinate_status(state: State<'_, CaffeinateState>) -> CaffeinateStatus {
    let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    refresh_locked(&mut guard)
}

#[tauri::command]
pub fn caffeinate_start(
    app: AppHandle,
    state: State<'_, CaffeinateState>,
    minutes: Option<u64>,
) -> Result<CaffeinateStatus, String> {
    let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mut old) = guard.take() {
        let _ = old.child.kill();
        let _ = old.child.wait();
    }

    let mut cmd = Command::new("/usr/bin/caffeinate");
    cmd.arg("-di");
    let expires_at_ms = match minutes {
        Some(m) if m > 0 => {
            cmd.args(["-t", &(m * 60).to_string()]);
            Some(now_ms() + m * 60_000)
        }
        _ => None,
    };

    let child = cmd.spawn().map_err(|e| format!("gagal menjalankan caffeinate: {e}"))?;
    let label = format_label(minutes);
    *guard = Some(CaffeinateSession {
        child,
        expires_at_ms,
        label: label.clone(),
    });

    let status = CaffeinateStatus {
        active: true,
        expires_at_ms,
        label: Some(label),
    };
    let _ = app.emit("caffeinate:change", status.clone());
    Ok(status)
}

#[tauri::command]
pub fn caffeinate_stop(app: AppHandle, state: State<'_, CaffeinateState>) -> CaffeinateStatus {
    let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mut old) = guard.take() {
        let _ = old.child.kill();
        let _ = old.child.wait();
    }
    let status = CaffeinateStatus {
        active: false,
        expires_at_ms: None,
        label: None,
    };
    let _ = app.emit("caffeinate:change", status.clone());
    status
}

pub fn stop_all(app: &AppHandle) {
    if let Some(state) = app.try_state::<CaffeinateState>() {
        let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut old) = guard.take() {
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
    }
}

#[tauri::command]
pub async fn quick_action(action: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || match action.as_str() {
        "flush_dns" => {
            let script = "do shell script \"dscacheutil -flushcache && killall -HUP mDNSResponder\" with administrator privileges";
            let out = Command::new("osascript")
                .args(["-e", script])
                .output()
                .map_err(|e| e.to_string())?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr).to_string();
                if err.contains("-128") {
                    return Err("Dibatalkan.".into());
                }
                return Err(err.trim().to_string());
            }
            Ok("Cache DNS berhasil dibersihkan.".into())
        }
        "restart_finder" => {
            let out = Command::new("killall")
                .arg("Finder")
                .output()
                .map_err(|e| e.to_string())?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            Ok("Finder berhasil di-restart.".into())
        }
        "restart_dock" => {
            let out = Command::new("killall")
                .arg("Dock")
                .output()
                .map_err(|e| e.to_string())?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            Ok("Dock berhasil di-restart.".into())
        }
        "empty_trash" => {
            let out = Command::new("osascript")
                .args(["-e", "tell application \"Finder\" to empty trash"])
                .output()
                .map_err(|e| e.to_string())?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            Ok("Trash berhasil dikosongkan.".into())
        }
        other => Err(format!("Aksi tidak dikenal: {other}")),
    })
    .await
    .map_err(|e| e.to_string())?
}
