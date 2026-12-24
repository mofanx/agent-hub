use std::{fs, path::PathBuf};
use tauri::{Manager, WindowEvent};
use tauri_plugin_notification::NotificationExt;

mod ws_transport;
use ws_transport::{ws_close, ws_connect, ws_send, WsState};

type PendingFiles = std::sync::Mutex<Option<(std::time::Instant, Vec<PathBuf>)>>;

#[derive(serde::Deserialize)]
struct AttachmentLimits {
    #[serde(rename = "fileMiB")]
    file_mib: u64,
    #[serde(rename = "imageReadMiB")]
    image_read_mib: u64,
}

impl AttachmentLimits {
    fn read_bytes(image: bool) -> Result<u64, serde_json::Error> {
        let limits: Self = serde_json::from_str(include_str!("../attachment-limits.json"))?;
        let mib = if image {
            limits.image_read_mib
        } else {
            limits.file_mib
        };
        Ok(mib * 1024 * 1024)
    }
}

#[cfg(test)]
#[test]
fn attachment_limits_use_shared_configuration() {
    let file = AttachmentLimits::read_bytes(false).unwrap();
    let image = AttachmentLimits::read_bytes(true).unwrap();
    assert!(file > 0 && image > file);
}

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

#[tauri::command]
fn load_config(app: tauri::AppHandle) -> Result<String, String> {
    let path = config_path(&app)?;
    match fs::read_to_string(path) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok("{}".into()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn save_config(app: tauri::AppHandle, config: String) -> Result<(), String> {
    let path = config_path(&app)?;
    fs::write(path, config).map_err(|e| e.to_string())
}

const CLIPBOARD_IMAGE_LIMIT: usize = 32 * 1024 * 1024;

fn check_clipboard_dimensions(width: usize, height: usize) -> Result<(), String> {
    match width.checked_mul(height) {
        Some(pixels) if pixels > 0 && pixels <= CLIPBOARD_IMAGE_LIMIT => Ok(()),
        _ => Err("clipboard image exceeds pixel limit".into()),
    }
}

#[cfg(target_os = "linux")]
async fn clipboard_png(app: &tauri::AppHandle) -> Result<Vec<u8>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    app.run_on_main_thread(move || {
        let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
        clipboard.request_image(move |_, pixbuf| {
            let result = pixbuf.map_or_else(
                || Ok(Vec::new()),
                |image| {
                    check_clipboard_dimensions(image.width() as usize, image.height() as usize)?;
                    image
                        .save_to_bufferv("png", &[])
                        .map_err(|err| err.to_string())
                },
            );
            let _ = tx.try_send(result);
        });
    })
    .map_err(|err| err.to_string())?;
    rx.recv()
        .await
        .ok_or_else(|| "clipboard read cancelled".to_string())?
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
async fn clipboard_png(_: &tauri::AppHandle) -> Result<Vec<u8>, String> {
    use image::{codecs::png::PngEncoder, ExtendedColorType, ImageEncoder};
    tauri::async_runtime::spawn_blocking(|| {
        let mut clipboard = arboard::Clipboard::new().map_err(|err| err.to_string())?;
        let image = match clipboard.get_image() {
            Ok(image) => image,
            Err(arboard::Error::ContentNotAvailable) => return Ok(Vec::new()),
            Err(err) => return Err(err.to_string()),
        };
        check_clipboard_dimensions(image.width, image.height)?;
        let mut png = Vec::new();
        PngEncoder::new(&mut png)
            .write_image(
                &image.bytes,
                image.width as u32,
                image.height as u32,
                ExtendedColorType::Rgba8,
            )
            .map_err(|err| err.to_string())?;
        Ok(png)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn read_clipboard_png(window: tauri::WebviewWindow) -> Result<tauri::ipc::Response, String> {
    if window.label() != "main" || !window.is_focused().map_err(|err| err.to_string())? {
        return Err("clipboard is only available in the focused main window".into());
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    let png: Vec<u8> = Vec::new();
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    let png = clipboard_png(window.app_handle()).await?;
    if png.len() > CLIPBOARD_IMAGE_LIMIT {
        return Err("clipboard PNG exceeds size limit".into());
    }
    Ok(tauri::ipc::Response::new(png))
}

#[tauri::command]
async fn clipboard_file_paths(window: tauri::WebviewWindow) -> Result<Vec<PathBuf>, String> {
    if window.label() != "main" || !window.is_focused().map_err(|err| err.to_string())? {
        return Err("clipboard is only available in the focused main window".into());
    }
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    let paths = tauri::async_runtime::spawn_blocking(|| {
        let mut clipboard = arboard::Clipboard::new().map_err(|err| err.to_string())?;
        match clipboard.get().file_list() {
            Ok(files) => Ok(files),
            Err(arboard::Error::ContentNotAvailable) => Ok(Vec::new()),
            Err(err) => Err(err.to_string()),
        }
    })
    .await
    .map_err(|err| err.to_string())??;
    #[cfg(target_os = "linux")]
    let paths = {
        let (tx, mut rx) = tauri::async_runtime::channel(1);
        window.run_on_main_thread(move || {
            let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            let files = clipboard
                .wait_for_uris()
                .iter()
                .filter_map(|uri| tauri::Url::parse(uri).ok()?.to_file_path().ok())
                .collect::<Vec<_>>();
            let _ = tx.try_send(files);
        })
        .map_err(|err| err.to_string())?;
        rx.recv().await.ok_or("clipboard read cancelled")?
    };
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    let paths: Vec<PathBuf> = Vec::new();
    let files: Vec<_> = paths.into_iter().filter(|p| p.is_absolute()).take(13).collect();
    if !files.is_empty() {
        let state = window.state::<PendingFiles>();
        *state.lock().map_err(|err| err.to_string())? =
            Some((std::time::Instant::now(), files.clone()));
    }
    Ok(files)
}

#[tauri::command]
async fn read_dropped_attachment(
    window: tauri::WebviewWindow,
    path: PathBuf,
    image: bool,
) -> Result<tauri::ipc::Response, String> {
    {
        use std::io::Read;
        if window.label() != "main" {
            return Err("native drop only available in main".into());
        }
        {
            let state = window.state::<PendingFiles>();
            let mut guard = state.lock().map_err(|err| err.to_string())?;
            let (_, paths) = guard
                .as_mut()
                .filter(|(at, _)| at.elapsed().as_secs() < 15)
                .ok_or("no recent file selection")?;
            let index = paths
                .iter()
                .position(|candidate| *candidate == path)
                .ok_or("file was not selected")?;
            paths.swap_remove(index);
        }
        let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
            let max_file_bytes =
                AttachmentLimits::read_bytes(image).map_err(|err| err.to_string())?;
            let file_type = fs::symlink_metadata(&path).map_err(|err| err.to_string())?;
            if !file_type.is_file() || file_type.len() > max_file_bytes {
                return Err("invalid dropped file".into());
            }
            let file = fs::File::open(path).map_err(|err| err.to_string())?;
            let mut bytes = Vec::new();
            file.take(max_file_bytes + 1)
                .read_to_end(&mut bytes)
                .map_err(|err| err.to_string())?;
            if bytes.len() as u64 > max_file_bytes {
                return Err("dropped file exceeds size limit".into());
            }
            Ok(bytes)
        })
        .await
        .map_err(|err| err.to_string())??;
        Ok(tauri::ipc::Response::new(bytes))
    }
}

#[tauri::command]
fn show_notification(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn is_notification_permission_granted(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_notification::PermissionState;
    let state = app
        .notification()
        .permission_state()
        .map_err(|e| e.to_string())?;
    Ok(matches!(state, PermissionState::Granted))
}

#[tauri::command]
fn request_notification_permission(app: tauri::AppHandle) -> Result<String, String> {
    let state = app
        .notification()
        .request_permission()
        .map_err(|e| e.to_string())?;
    Ok(format!("{:?}", state).to_lowercase())
}

#[tauri::command]
fn show_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        w.show().map_err(|e| e.to_string())?;
        w.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn hide_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        w.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn toggle_window(app: tauri::AppHandle) -> Result<bool, String> {
    if let Some(w) = app.get_webview_window("main") {
        if w.is_visible().map_err(|e| e.to_string())? {
            w.hide().map_err(|e| e.to_string())?;
            Ok(false)
        } else {
            w.show().map_err(|e| e.to_string())?;
            w.set_focus().map_err(|e| e.to_string())?;
            Ok(true)
        }
    } else {
        Ok(false)
    }
}

#[tauri::command]
fn set_tray_tooltip(app: tauri::AppHandle, tooltip: String) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("main-tray") {
        tray.set_tooltip(Some(&tooltip)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn set_tray_title(app: tauri::AppHandle, title: String) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("main-tray") {
        tray.set_title(Some(&title)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn set_tray_menu(app: tauri::AppHandle, show: String, hide: String, quit: String) -> Result<(), String> {
    let menu = tauri::menu::MenuBuilder::new(&app)
        .text("show", show)
        .text("hide", hide)
        .separator()
        .text("quit", quit)
        .build()
        .map_err(|e| e.to_string())?;
    if let Some(tray) = app.tray_by_id("main-tray") {
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            load_config,
            save_config,
            read_clipboard_png,
            clipboard_file_paths,
            read_dropped_attachment,
            show_notification,
            is_notification_permission_granted,
            request_notification_permission,
            show_window,
            hide_window,
            toggle_window,
            set_tray_tooltip,
            set_tray_title,
            set_tray_menu,
            ws_connect,
            ws_send,
            ws_close
        ])
        .setup(|app| {
            app.manage(PendingFiles::default());
            app.manage(WsState::default());
            #[cfg(desktop)]
            {
                let menu = tauri::menu::MenuBuilder::new(app)
                    .text("show", "显示窗口")
                    .text("hide", "隐藏窗口")
                    .separator()
                    .text("quit", "退出")
                    .build()?;

                let _ = tauri::tray::TrayIconBuilder::with_id("main-tray")
                    .icon(
                        app.default_window_icon()
                            .expect("no default window icon")
                            .clone(),
                    )
                    .tooltip("Agent Hub - 未连接")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "show" => {
                            if let Some(w) = app.get_webview_window("main") {
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                        "hide" => {
                            if let Some(w) = app.get_webview_window("main") {
                                let _ = w.hide();
                            }
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let tauri::tray::TrayIconEvent::Click {
                            button: tauri::tray::MouseButton::Left,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            if let Some(w) = app.get_webview_window("main") {
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                    })
                    .build(app)?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(target_os = "linux")]
            if window.label() == "main" {
                if let WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                    if let Ok(mut pending) = window.state::<PendingFiles>().lock() {
                        *pending = Some((std::time::Instant::now(), paths.clone()));
                    }
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
