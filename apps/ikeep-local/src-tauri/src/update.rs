// Auto-update (release builds only). Feed + public key come from the build override (scripts/build-local.mjs).
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;

use crate::stack::{self, Stack};

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Value, String> {
    if cfg!(debug_assertions) {
        return Ok(json!({ "available": false }));
    }
    let up = app.updater().map_err(|e| e.to_string())?;
    match up.check().await.map_err(|e| e.to_string())? {
        Some(u) => Ok(json!({ "available": true, "version": u.version, "notes": u.body })),
        None => Ok(json!({ "available": false })),
    }
}

/// Backup -> download -> stop the local database/backend (installer must not find locked files) -> install (app exits).
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Err("Updates only work in a release build".into());
    }
    let up = app.updater().map_err(|e| e.to_string())?;
    let u = up.check().await.map_err(|e| e.to_string())?.ok_or("No new update available")?;
    // a second computer has no database to back up
    if crate::net::load(&app).server.is_none() {
        crate::backup::backup_create(app.clone()).await.map_err(|e| format!("Could not create a backup before the update: {e}"))?;
    }
    let bytes = u.download(|_, _| {}, || {}).await.map_err(|e| format!("Download failed: {e}"))?;
    stack::stop(&app);
    if let Err(e) = u.install(bytes) {
        let ctx = app.state::<Stack>().ctx.lock().unwrap().clone();
        if let Some(c) = ctx {
            let _ = stack::bring_up(&app, &c);
        }
        return Err(format!("Install failed (please reopen the app): {e}"));
    }
    Ok(())
}
