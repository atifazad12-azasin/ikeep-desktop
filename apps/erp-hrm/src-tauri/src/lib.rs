// Shared native layer (SQLCipher, Credential Manager, license verify, backups)
#[path = "../../../../packages/core-rs/ikeep.rs"]
mod ikeep;
#[path = "../../../../packages/core-rs/zk.rs"]
mod zk;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(ikeep::DbState::default())
        .invoke_handler(tauri::generate_handler![
            ikeep::db_open,
            ikeep::db_execute,
            ikeep::db_select,
            ikeep::db_backup,
            ikeep::db_backup_list,
            ikeep::db_restore,
            ikeep::update_marker_set,
            ikeep::update_marker_get,
            ikeep::update_marker_clear,
            ikeep::secret_get,
            ikeep::secret_set,
            ikeep::secret_delete,
            ikeep::device_name,
            ikeep::google_id_token,
            ikeep::license_verify,
            zk::zk_pull
        ])
        .run(tauri::generate_context!())
        .expect("error while running iKeep ERP+HRM");
}
