// iKeep desktop (standalone): runs PostgreSQL + the NestJS backend locally and shows the web app on top.
mod admin;
mod backup;
mod cloud;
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
            open_external,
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
