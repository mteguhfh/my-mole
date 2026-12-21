use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindowBuilder};

const HOLD_UNLOCK_MS: u64 = 2000;

#[derive(Clone, Copy)]
struct SendPtr(*mut c_void);
unsafe impl Send for SendPtr {}
unsafe impl Sync for SendPtr {}

#[derive(Serialize, Clone)]
pub struct ScreenCleanStatus {
    pub active: bool,
    pub locked: bool,
    pub trusted: bool,
}

#[derive(Serialize, Clone)]
struct EscProgress {
    held: bool,
    progress: u8,
}

#[derive(Serialize, Clone)]
struct StateEvent {
    active: bool,
    locked: bool,
}

#[derive(Default)]
pub struct ScreenCleanState {
    active: AtomicBool,
    locked: AtomicBool,
    run_loop: Mutex<Option<SendPtr>>,
    window_labels: Mutex<Vec<String>>,
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;

    type CGEventTapCallBack = unsafe extern "C" fn(
        proxy: *mut c_void,
        event_type: u32,
        event: *mut c_void,
        user_info: *mut c_void,
    ) -> *mut c_void;

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        fn AXIsProcessTrusted() -> bool;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventTapCreate(
            tap: u32,
            place: u32,
            options: u32,
            events_of_interest: u64,
            callback: CGEventTapCallBack,
            user_info: *mut c_void,
        ) -> *mut c_void;
        fn CGEventTapEnable(tap: *mut c_void, enable: bool);
        fn CGEventGetType(event: *mut c_void) -> u32;
        fn CGEventGetIntegerValueField(event: *mut c_void, field: u32) -> i64;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFRunLoopCommonModes: *const c_void;
        fn CFMachPortCreateRunLoopSource(
            allocator: *const c_void,
            port: *mut c_void,
            order: isize,
        ) -> *mut c_void;
        fn CFRunLoopGetCurrent() -> *mut c_void;
        fn CFRunLoopAddSource(rl: *mut c_void, source: *mut c_void, mode: *const c_void);
        fn CFRunLoopRun();
        fn CFRunLoopStop(rl: *mut c_void);
        fn CFRelease(cf: *const c_void);
    }

    const K_CG_HID_EVENT_TAP: u32 = 0;
    const K_CG_HEAD_INSERT_EVENT_TAP: u32 = 0;
    const K_CG_EVENT_TAP_OPTION_DEFAULT: u32 = 0;
    const K_CG_EVENT_KEY_DOWN: u32 = 10;
    const K_CG_EVENT_KEY_UP: u32 = 11;
    const K_CG_EVENT_FLAGS_CHANGED: u32 = 12;
    const K_NX_SYSDEFINED: u32 = 14;
    const K_CG_EVENT_TAP_DISABLED_BY_TIMEOUT: u32 = 0xFFFFFFFE;
    const K_CG_EVENT_TAP_DISABLED_BY_USER_INPUT: u32 = 0xFFFFFFFF;
    const K_CG_KEYBOARD_EVENT_KEYCODE: u32 = 9;
    const KEYCODE_ESCAPE: i64 = 53;

    struct TapContext {
        app: AppHandle,
        esc_down_since: Mutex<Option<Instant>>,
        tap_port: Mutex<Option<SendPtr>>,
    }

    unsafe extern "C" fn tap_callback(
        _proxy: *mut c_void,
        event_type: u32,
        event: *mut c_void,
        user_info: *mut c_void,
    ) -> *mut c_void {
        if user_info.is_null() {
            return event;
        }
        let ctx = unsafe { &*(user_info as *const TapContext) };
        let actual_type = if event.is_null() {
            event_type
        } else {
            unsafe { CGEventGetType(event) }
        };

        if event_type == K_CG_EVENT_TAP_DISABLED_BY_TIMEOUT
            || event_type == K_CG_EVENT_TAP_DISABLED_BY_USER_INPUT
            || actual_type == K_CG_EVENT_TAP_DISABLED_BY_TIMEOUT
            || actual_type == K_CG_EVENT_TAP_DISABLED_BY_USER_INPUT
        {
            if let Some(port) = *ctx.tap_port.lock().unwrap_or_else(|e| e.into_inner()) {
                unsafe { CGEventTapEnable(port.0, true) };
            }
            return event;
        }

        match event_type {
            K_CG_EVENT_KEY_DOWN => {
                let code = unsafe { CGEventGetIntegerValueField(event, K_CG_KEYBOARD_EVENT_KEYCODE) };
                if code == KEYCODE_ESCAPE {
                    let mut guard = ctx.esc_down_since.lock().unwrap_or_else(|e| e.into_inner());
                    if guard.is_none() {
                        *guard = Some(Instant::now());
                    }
                }
                std::ptr::null_mut()
            }
            K_CG_EVENT_KEY_UP => {
                let code = unsafe { CGEventGetIntegerValueField(event, K_CG_KEYBOARD_EVENT_KEYCODE) };
                if code == KEYCODE_ESCAPE {
                    *ctx.esc_down_since.lock().unwrap_or_else(|e| e.into_inner()) = None;
                    let _ = ctx.app.emit(
                        "clean-screen:esc",
                        EscProgress {
                            held: false,
                            progress: 0,
                        },
                    );
                }
                std::ptr::null_mut()
            }
            K_CG_EVENT_FLAGS_CHANGED | K_NX_SYSDEFINED => std::ptr::null_mut(),
            _ => event,
        }
    }

    pub fn is_trusted() -> bool {
        unsafe { AXIsProcessTrusted() }
    }

    pub fn stop_run_loop(rl: SendPtr) {
        unsafe { CFRunLoopStop(rl.0) };
    }

    pub fn start_tap(app: AppHandle) -> bool {
        if !is_trusted() {
            return false;
        }
        let (tx, rx) = mpsc::sync_channel::<bool>(1);
        std::thread::spawn(move || {
            let mask: u64 = (1u64 << K_CG_EVENT_KEY_DOWN)
                | (1u64 << K_CG_EVENT_KEY_UP)
                | (1u64 << K_CG_EVENT_FLAGS_CHANGED)
                | (1u64 << K_NX_SYSDEFINED);

            let ctx = Arc::new(TapContext {
                app: app.clone(),
                esc_down_since: Mutex::new(None),
                tap_port: Mutex::new(None),
            });
            let user_info = Arc::into_raw(ctx.clone()) as *mut c_void;

            let tap = unsafe {
                CGEventTapCreate(
                    K_CG_HID_EVENT_TAP,
                    K_CG_HEAD_INSERT_EVENT_TAP,
                    K_CG_EVENT_TAP_OPTION_DEFAULT,
                    mask,
                    tap_callback,
                    user_info,
                )
            };

            if tap.is_null() {
                unsafe {
                    drop(Arc::from_raw(user_info as *const TapContext));
                }
                let _ = tx.send(false);
                return;
            }

            *ctx.tap_port.lock().unwrap_or_else(|e| e.into_inner()) = Some(SendPtr(tap));

            let source = unsafe { CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0) };
            if source.is_null() {
                unsafe {
                    CFRelease(tap);
                    drop(Arc::from_raw(user_info as *const TapContext));
                }
                let _ = tx.send(false);
                return;
            }

            let rl = unsafe { CFRunLoopGetCurrent() };
            unsafe {
                CFRunLoopAddSource(rl, source, kCFRunLoopCommonModes);
                CGEventTapEnable(tap, true);
            }

            if let Some(state) = app.try_state::<ScreenCleanState>() {
                *state.run_loop.lock().unwrap_or_else(|e| e.into_inner()) = Some(SendPtr(rl));
            }

            // Spawn a lightweight ticker to track 2s Escape hold for unlocking.
            let tick_ctx = ctx.clone();
            let tick_app = app.clone();
            std::thread::spawn(move || {
                while tick_app
                    .try_state::<ScreenCleanState>()
                    .map(|s| s.active.load(Ordering::Relaxed))
                    .unwrap_or(false)
                {
                    let held_since = *tick_ctx
                        .esc_down_since
                        .lock()
                        .unwrap_or_else(|e| e.into_inner());
                    if let Some(started) = held_since {
                        let elapsed = started.elapsed().as_millis() as u64;
                        let pct = ((elapsed as f64 / HOLD_UNLOCK_MS as f64) * 100.0).min(100.0) as u8;
                        let _ = tick_app.emit(
                            "clean-screen:esc",
                            EscProgress {
                                held: true,
                                progress: pct,
                            },
                        );
                        if elapsed >= HOLD_UNLOCK_MS {
                            stop_internal(&tick_app);
                            break;
                        }
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
            });

            let _ = tx.send(true);
            unsafe {
                CFRunLoopRun();
            }

            if let Some(state) = app.try_state::<ScreenCleanState>() {
                *state.run_loop.lock().unwrap_or_else(|e| e.into_inner()) = None;
            }
            unsafe {
                CGEventTapEnable(tap, false);
                CFRelease(source);
                CFRelease(tap);
                drop(Arc::from_raw(user_info as *const TapContext));
            }
        });

        rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
    }

    pub fn elevate_window(w: &tauri::WebviewWindow) {
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSApplication, NSWindow, NSWindowCollectionBehavior};
        if let Some(mtm) = MainThreadMarker::new() {
            let ns_app = NSApplication::sharedApplication(mtm);
            #[allow(deprecated)]
            ns_app.activateIgnoringOtherApps(true);
            ns_app.activate();
            if let Ok(ptr) = w.ns_window() {
                let ns_win: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
                // NSScreenSaverWindowLevel = 1000
                ns_win.setLevel(1000);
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

#[cfg(not(target_os = "macos"))]
mod mac {
    use super::*;
    pub fn is_trusted() -> bool {
        false
    }
    pub fn stop_run_loop(_rl: SendPtr) {}
    pub fn start_tap(_app: AppHandle) -> bool {
        false
    }
    pub fn elevate_window(_w: &tauri::WebviewWindow) {}
}

#[tauri::command]
pub fn accessibility_trusted() -> bool {
    mac::is_trusted()
}

#[tauri::command]
pub async fn open_accessibility_settings() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
            .status()
            .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn screen_clean_status(state: State<'_, ScreenCleanState>) -> ScreenCleanStatus {
    ScreenCleanStatus {
        active: state.active.load(Ordering::Relaxed),
        locked: state.locked.load(Ordering::Relaxed),
        trusted: mac::is_trusted(),
    }
}

pub fn start_screen_clean_from_app(app: &AppHandle) -> Result<ScreenCleanStatus, String> {
    let state = app.state::<ScreenCleanState>();
    if state.active.load(Ordering::Relaxed) {
        return Ok(ScreenCleanStatus {
            active: true,
            locked: state.locked.load(Ordering::Relaxed),
            trusted: mac::is_trusted(),
        });
    }

    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
        let _ = app.emit("hud:visible", false);
    }

    state.active.store(true, Ordering::Relaxed);
    let locked = mac::start_tap(app.clone());
    state.locked.store(locked, Ordering::Relaxed);

    let monitors: Vec<(i32, i32, u32, u32)> = app
        .available_monitors()
        .ok()
        .filter(|m| !m.is_empty())
        .map(|list| {
            list.into_iter()
                .map(|m| {
                    let p = m.position();
                    let s = m.size();
                    (p.x, p.y, s.width, s.height)
                })
                .collect()
        })
        .unwrap_or_else(|| vec![(0, 0, 1440, 900)]);

    let mut created = Vec::new();
    for (idx, (mx, my, mw, mh)) in monitors.into_iter().enumerate() {
        let label = format!("screen-clean-{idx}");
        let url = format!("index.html?clean_screen={idx}&locked={}", if locked { 1 } else { 0 });
        if let Some(existing) = app.get_webview_window(&label) {
            let _ = existing.destroy();
        }
        let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
            .title("My Mole Screen Clean")
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .focused(idx == 0)
            .visible(true)
            .build()
            .map_err(|e| e.to_string())?;

        let _ = win.set_position(PhysicalPosition::new(mx, my));
        let _ = win.set_size(PhysicalSize::new(mw, mh));
        created.push(label.clone());

        let app_for_main = app.clone();
        let label_for_main = label.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(w) = app_for_main.get_webview_window(&label_for_main) {
                mac::elevate_window(&w);
            }
        });
    }

    *state
        .window_labels
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = created;

    let _ = app.emit("clean-screen:state", StateEvent { active: true, locked });
    Ok(ScreenCleanStatus {
        active: true,
        locked,
        trusted: mac::is_trusted(),
    })
}

#[tauri::command]
pub fn start_screen_clean(app: AppHandle) -> Result<ScreenCleanStatus, String> {
    start_screen_clean_from_app(&app)
}

pub fn stop_internal(app: &AppHandle) -> ScreenCleanStatus {
    let state = app.state::<ScreenCleanState>();
    state.active.store(false, Ordering::Relaxed);
    state.locked.store(false, Ordering::Relaxed);

    let rl_opt = state
        .run_loop
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    if let Some(rl) = rl_opt {
        mac::stop_run_loop(rl);
    }

    let labels: Vec<String> = state
        .window_labels
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .drain(..)
        .collect();
    for label in labels {
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.destroy();
        }
    }

    let _ = app.emit(
        "clean-screen:state",
        StateEvent {
            active: false,
            locked: false,
        },
    );

    ScreenCleanStatus {
        active: false,
        locked: false,
        trusted: mac::is_trusted(),
    }
}

#[tauri::command]
pub fn stop_screen_clean(app: AppHandle) -> ScreenCleanStatus {
    stop_internal(&app)
}
