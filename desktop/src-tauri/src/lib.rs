mod api;
mod magis;
mod providers;
mod proxy;
mod relay;

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, LogicalSize, Manager, State, WebviewWindow, WindowEvent};

fn data_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("SuperTV-Rust"))
}

fn ensure_dir(path: &PathBuf) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|e| format!("No se pudo crear {}: {e}", path.display()))
}

fn read_json_file(path: &PathBuf) -> Option<Value> {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
}

fn write_json_file(path: &PathBuf, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        ensure_dir(&parent.to_path_buf())?;
    }
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn read_window_config(app: &AppHandle) -> Value {
    let path = data_dir(app).join("window-settings.json");
    let cfg = read_json_file(&path).unwrap_or_else(|| json!({}));
    let width = cfg
        .get("width")
        .and_then(|v| v.as_u64())
        .unwrap_or(1600)
        .clamp(960, 7680) as f64;
    let height = cfg
        .get("height")
        .and_then(|v| v.as_u64())
        .unwrap_or(900)
        .clamp(540, 4320) as f64;
    let maximized = cfg
        .get("maximized")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    json!({ "width": width, "height": height, "maximized": maximized })
}

fn save_window_config(app: &AppHandle, patch: Value) {
    let path = data_dir(app).join("window-settings.json");
    let mut current = read_json_file(&path).unwrap_or_else(|| json!({}));
    if let (Some(dst), Some(src)) = (current.as_object_mut(), patch.as_object()) {
        for (k, v) in src {
            dst.insert(k.clone(), v.clone());
        }
    }
    let _ = write_json_file(&path, &current);
}

#[tauri::command]
fn window_toggle_fullscreen(window: WebviewWindow) -> Result<bool, String> {
    let current = window.is_fullscreen().map_err(|e| e.to_string())?;
    let next = !current;
    window.set_fullscreen(next).map_err(|e| e.to_string())?;
    Ok(next)
}

#[tauri::command]
fn window_is_fullscreen(window: WebviewWindow) -> Result<bool, String> {
    window.is_fullscreen().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_get_info(window: WebviewWindow) -> Result<Value, String> {
    let outer = window.outer_size().map_err(|e| e.to_string())?;
    let maximized = window.is_maximized().map_err(|e| e.to_string())?;
    let fullscreen = window.is_fullscreen().map_err(|e| e.to_string())?;
    let (screen_w, screen_h) = match window.current_monitor() {
        Ok(Some(mon)) => {
            let s = mon.size();
            let scale = mon.scale_factor();
            (
                (s.width as f64 / scale).round().max(960.0) as u32,
                (s.height as f64 / scale).round().max(540.0) as u32,
            )
        }
        _ => (1920, 1080),
    };
    let work_w = screen_w.saturating_sub(0);
    let work_h = screen_h.saturating_sub(48);
    Ok(json!({
        "width": outer.width,
        "height": outer.height,
        "maximized": maximized,
        "fullscreen": fullscreen,
        "workAreaWidth": work_w,
        "workAreaHeight": work_h,
        "maxWidth": work_w.saturating_sub(24).max(960),
        "maxHeight": work_h.saturating_sub(32).max(540)
    }))
}

#[tauri::command]
fn window_set_size(window: WebviewWindow, payload: Value) -> Result<Value, String> {
    let width = payload.get("width").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let height = payload.get("height").and_then(|v| v.as_f64()).unwrap_or(0.0);
    if !width.is_finite() || !height.is_finite() || width < 960.0 || height < 540.0 {
        return Ok(json!({ "ok": false }));
    }
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
    }
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }
    window
        .set_size(tauri::Size::Logical(LogicalSize::new(width, height)))
        .map_err(|e| e.to_string())?;
    let _ = window.center();
    Ok(json!({ "ok": true, "width": width, "height": height }))
}

#[tauri::command]
fn window_maximize(window: WebviewWindow) -> Result<Value, String> {
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
    }
    window.maximize().map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn video_profile_get(app: AppHandle) -> Result<Value, String> {
    let path = data_dir(&app).join("gpu-profile.json");
    let profile = read_json_file(&path)
        .and_then(|v| v.get("profile").and_then(|p| p.as_str()).map(String::from))
        .unwrap_or_else(|| "auto".to_string());
    Ok(json!({ "active": profile, "saved": profile }))
}

#[tauri::command]
fn video_profile_set(app: AppHandle, payload: Value) -> Result<Value, String> {
    let allowed = ["auto", "nvidia", "amd_intel", "opengl", "low_end"];
    let requested = payload
        .get("profile")
        .and_then(|v| v.as_str())
        .unwrap_or("auto");
    let profile = if allowed.contains(&requested) {
        requested
    } else {
        "auto"
    };
    let path = data_dir(&app).join("gpu-profile.json");
    let current = read_json_file(&path)
        .and_then(|v| v.get("profile").and_then(|p| p.as_str()).map(String::from))
        .unwrap_or_else(|| "auto".to_string());
    write_json_file(&path, &json!({ "profile": profile }))?;
    Ok(json!({
        "ok": true,
        "active": current,
        "saved": profile,
        "needsRestart": current != profile
    }))
}

#[tauri::command]
fn m3u_save(app: AppHandle, content: String) -> Result<Value, String> {
    if content.len() > 5 * 1024 * 1024 {
        return Err("La lista M3U supera el límite de 5 MB.".into());
    }
    let dir = data_dir(&app);
    ensure_dir(&dir)?;
    let path = dir.join("custom-playlist.m3u");
    let tmp = dir.join("custom-playlist.m3u.tmp");
    fs::write(&tmp, content.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "bytes": content.len() }))
}

#[tauri::command]
fn m3u_clear(app: AppHandle) -> Result<Value, String> {
    let path = data_dir(&app).join("custom-playlist.m3u");
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn dlna_discover() -> Result<Value, String> {
    Ok(json!([]))
}

#[tauri::command]
fn dlna_cast(_payload: Value) -> Result<Value, String> {
    Err("DLNA todavía no está portado a Rust en esta fase.".into())
}

#[tauri::command]
fn dlna_stop() -> Result<Value, String> {
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn tv_lan_info() -> Result<Value, String> {
    Ok(json!({
        "ok": false,
        "error": "Ver en mi TV todavía no está portado a Rust en esta fase."
    }))
}

#[tauri::command]
fn external_player_info() -> Result<Value, String> {
    Ok(json!({ "available": false, "name": "", "path": "" }))
}

#[tauri::command]
fn external_player_open(_payload: Value) -> Result<Value, String> {
    Err("El reproductor externo todavía no está portado a Rust en esta fase.".into())
}

#[tauri::command]
fn relaunch_app(app: AppHandle) -> Result<(), String> {
    app.restart();
}

#[tauri::command]
fn service_url(state: State<'_, Arc<api::Backend>>) -> String {
    state.service_url.clone()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            window_toggle_fullscreen,
            window_is_fullscreen,
            window_get_info,
            window_set_size,
            window_maximize,
            video_profile_get,
            video_profile_set,
            m3u_save,
            m3u_clear,
            dlna_discover,
            dlna_cast,
            dlna_stop,
            tv_lan_info,
            external_player_info,
            external_player_open,
            relaunch_app,
            service_url
        ])
        .setup(|app| {
            let handle = app.handle();
            let cfg = read_window_config(handle);
            let width = cfg.get("width").and_then(|v| v.as_f64()).unwrap_or(1600.0);
            let height = cfg.get("height").and_then(|v| v.as_f64()).unwrap_or(900.0);
            let maximized = cfg.get("maximized").and_then(|v| v.as_bool()).unwrap_or(true);

            let backend = tauri::async_runtime::block_on(api::Backend::start())
                .map_err(|e| Box::<dyn std::error::Error>::from(e))?;
            app.manage(backend.clone());

            let shim = include_str!("shim.js");
            let service_url_json = serde_json::to_string(&backend.service_url)
                .unwrap_or_else(|_| "\"http://127.0.0.1:8915\"".to_string());
            let init_script = format!(
                "window.__XUPER_SERVICE_URL__ = {};\n{}",
                service_url_json, shim
            );

            let builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Super TV para Windows")
            .inner_size(width, height)
            .min_inner_size(960.0, 540.0)
            .resizable(true)
            .maximized(maximized)
            .initialization_script(init_script);

            let _window = builder.build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                WindowEvent::CloseRequested { .. } => {
                    if !window.is_maximized().unwrap_or(false)
                        && !window.is_fullscreen().unwrap_or(false)
                    {
                        if let Ok(size) = window.outer_size() {
                            save_window_config(
                                app,
                                json!({
                                    "width": size.width,
                                    "height": size.height,
                                    "maximized": false
                                }),
                            );
                        }
                    } else {
                        save_window_config(app, json!({ "maximized": true }));
                    }
                }
                WindowEvent::Resized(_) => {
                    if window.is_maximized().unwrap_or(false) {
                        save_window_config(app, json!({ "maximized": true }));
                    }
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Super TV (Tauri)");
}
