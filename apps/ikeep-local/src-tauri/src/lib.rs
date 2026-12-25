// iKeep desktop (standalone): runs PostgreSQL + the NestJS backend locally and shows the web app on top.
mod admin;
mod backup;
mod cloud;
mod net;
mod stack;
mod update;

use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn stack_status(state: tauri::State<'_, stack::Stack>) -> stack::Status {
    state.status.lock().unwrap().clone()
}

#[tauri::command]
fn stack_info(app: tauri::AppHandle) -> serde_json::Value {
    let data = app.path().app_data_dir().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    serde_json::json!({ "dataDir": data, "logsDir": format!("{data}\\logs"), "apiBase": format!("http://127.0.0.1:{}/api", stack::API_PORT) })
}

// Opens WhatsApp / email links in the PC's default browser (the app window cannot open new tabs).
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !["https://wa.me/", "https://mail.google.com/", "mailto:"].iter().any(|p| url.starts_with(p)) {
        return Err("Link not allowed.".into());
    }
    std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url.as_str()])
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

// Puts the shared PDF / image on the Windows clipboard so it can be pasted (Ctrl+V) into WhatsApp or an email.
#[tauri::command]
fn share_copy(app: tauri::AppHandle, name: String, data: Vec<u8>) -> Result<(), String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("share");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = std::path::Path::new(&name).file_name().ok_or("Bad file name.")?;
    let path = dir.join(file);
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    let mut cmd = std::process::Command::new("powershell");
    // The path goes through an environment variable, never into the command text.
    cmd.args(["-NoProfile", "-NonInteractive", "-STA", "-Command", "Set-Clipboard -LiteralPath $env:IKEEP_SHARE_FILE"])
        .env("IKEEP_SHARE_FILE", &path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window
    }
    let status = cmd.status().map_err(|e| e.to_string())?;
    if status.success() { Ok(()) } else { Err("Clipboard copy failed.".into()) }
}

// Shows a downloaded file in the Downloads folder (used by the "Downloaded" popup).
#[tauri::command]
fn show_download(app: tauri::AppHandle, name: String) -> Result<(), String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let path = dir.join(std::path::Path::new(&name).file_name().ok_or("Bad file name.")?);
    let mut cmd = std::process::Command::new("explorer");
    if path.exists() {
        cmd.arg("/select,").arg(&path);
    } else {
        cmd.arg(&dir);
    }
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    if !cfg!(debug_assertions) {
        // needs plugins.updater (pubkey/endpoints) from the release override - see scripts/build-local.mjs
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .manage(stack::Stack::default())
        .invoke_handler(tauri::generate_handler![
            stack_status,
            stack_info,
            net::network_status,
            net::network_save,
            open_external,
            share_copy,
            show_download,
            admin::admin_reset_password,
            backup::backup_create,
            backup::backup_list,
            backup::backup_restore,
            backup::backup_open_folder,
            cloud::cloud_status,
            cloud::cloud_login,
            cloud::cloud_forgot_password,
            cloud::cloud_logout,
            cloud::cloud_request,
            cloud::cloud_store_get,
            cloud::cloud_store_set,
            update::update_check,
            update::update_install
        ])
        .setup(|app| {
            // Window is created here (not in tauri.conf.json) so desktop-only UI (shell.js) is injected into every page
            // without touching the ERP web app itself.
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("launcher.html".into()))
                .title("iKeep ERP")
                .inner_size(1366.0, 850.0)
                .min_inner_size(1024.0, 640.0)
                .initialization_script(include_str!("../shell.js"))
                .on_download(|webview, event| {
                    if let tauri::webview::DownloadEvent::Finished { path, success, .. } = event {
                        let name = path.and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned())).unwrap_or_default();
                        let name = serde_json::to_string(&name).unwrap_or_else(|_| "\"\"".into());
                        let _ = webview.eval(&format!("window.__ikeepDownloaded && window.__ikeepDownloaded({name}, {success})"));
                    }
                    true // keep the default: save to Downloads
                })
                .build()?;
            let handle = app.handle().clone();
            std::thread::spawn(move || stack::start(handle));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building iKeep ERP")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                stack::stop(app);
            }
        });
}
