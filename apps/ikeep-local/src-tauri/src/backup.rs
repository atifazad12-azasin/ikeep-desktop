// Local backup / restore (desktop only): pg_dump + uploads.tar under %APPDATA%/<id>/backups/<unix>-<label>/
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::stack::{self, Ctx, Stack, PG_PORT};

static LOCK: Mutex<()> = Mutex::new(());
const KEEP_AUTO: usize = 7;
const KEEP_PRERESTORE: usize = 3;

#[derive(Serialize, Clone)]
pub struct BackupInfo {
    pub name: String,
    pub label: String,
    pub created: u64,
    pub size: u64,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn ctx(app: &AppHandle) -> Result<Ctx, String> {
    app.state::<Stack>().ctx.lock().unwrap().clone().ok_or_else(|| "The app is not ready yet".to_string())
}

fn backups_dir(c: &Ctx) -> PathBuf {
    c.data.join("backups")
}

fn valid_name(n: &str) -> bool {
    !n.is_empty() && n.len() < 64 && n.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
}

fn dir_size(p: &Path) -> u64 {
    fs::read_dir(p).map(|rd| rd.flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum()).unwrap_or(0)
}

fn info(dir: &Path) -> Option<BackupInfo> {
    let name = dir.file_name()?.to_string_lossy().to_string();
    if name.ends_with(".part") || !dir.join("db.dump").exists() {
        return None;
    }
    let (ts, label) = name.split_once('-')?;
    Some(BackupInfo { created: ts.parse().ok()?, label: label.to_string(), size: dir_size(dir), name })
}

fn list_all(c: &Ctx) -> Vec<BackupInfo> {
    let mut v: Vec<BackupInfo> = fs::read_dir(backups_dir(c)).map(|rd| rd.flatten().filter_map(|e| info(&e.path())).collect()).unwrap_or_default();
    v.sort_by(|a, b| b.created.cmp(&a.created));
    v
}

fn pg(c: &Ctx, exe: &str) -> Command {
    let mut cmd = stack::command(&c.pg_bin.join(exe));
    cmd.env("PGPASSWORD", &c.pg_password);
    cmd
}

fn run(mut cmd: Command, what: &str) -> Result<(), String> {
    let out = cmd.output().map_err(|e| format!("could not run {what}: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!("{what} failed: {}", String::from_utf8_lossy(&out.stderr).trim()))
    }
}

fn pg_args(cmd: &mut Command) {
    cmd.args(["-h", "127.0.0.1", "-p", &PG_PORT.to_string(), "-U", "ikeep"]);
}

/// Closes other connections and drops the database (works on PostgreSQL 10 as well as 16).
fn drop_db(c: &Ctx, db: &str) -> Result<(), String> {
    let kill = format!("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{db}' AND pid <> pg_backend_pid()");
    for sql in [kill, format!("DROP DATABASE IF EXISTS {db}")] {
        let mut x = pg(c, "psql.exe");
        pg_args(&mut x);
        x.args(["-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", &sql]);
        run(x, "psql")?;
    }
    Ok(())
}

fn prune(c: &Ctx) {
    for (label, keep) in [("auto", KEEP_AUTO), ("prerestore", KEEP_PRERESTORE)] {
        for b in list_all(c).into_iter().filter(|b| b.label == label).skip(keep) {
            let _ = fs::remove_dir_all(backups_dir(c).join(&b.name));
        }
    }
}

fn create(c: &Ctx, label: &str) -> Result<BackupInfo, String> {
    let name = format!("{}-{label}", now());
    let root = backups_dir(c);
    let tmp = root.join(format!("{name}.part"));
    let fin = root.join(&name);
    fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let res = (|| -> Result<(), String> {
        let mut d = pg(c, "pg_dump.exe");
        pg_args(&mut d);
        d.args(["-Fc", "-f", &stack::s(&tmp.join("db.dump")), "ikeep"]);
        run(d, "pg_dump")?;
        let up = c.data.join("uploads");
        fs::create_dir_all(&up).map_err(|e| e.to_string())?;
        let mut t = Command::new("tar");
        t.args(["-cf", &stack::s(&tmp.join("uploads.tar")), "-C", &stack::s(&up), "."]);
        run(t, "tar (uploads)")
    })();
    if let Err(e) = res {
        let _ = fs::remove_dir_all(&tmp);
        return Err(e);
    }
    fs::rename(&tmp, &fin).map_err(|e| e.to_string())?;
    prune(c);
    info(&fin).ok_or_else(|| "backup was created but could not be read".to_string())
}

/// Daily automatic backup (called in the background after startup).
pub fn auto_if_due(app: &AppHandle) {
    let Ok(c) = ctx(app) else { return };
    let _g = LOCK.lock().unwrap();
    let due = list_all(&c).first().map(|b| now().saturating_sub(b.created) > 24 * 3600).unwrap_or(true);
    if due {
        let _ = create(&c, "auto");
    }
}

fn restore_blocking(app: &AppHandle, name: &str) -> Result<(), String> {
    let _g = LOCK.lock().unwrap();
    let c = ctx(app)?;
    if !valid_name(name) {
        return Err("Invalid backup name".into());
    }
    let dir = backups_dir(&c).join(name);
    if !dir.join("db.dump").exists() {
        return Err("Backup not found".into());
    }
    create(&c, "prerestore").map_err(|e| format!("Could not create the safety backup before restore: {e}"))?;
    stack::kill_backend(app);

    // restore into a scratch database first; the live one is replaced only if this succeeds
    let res = (|| -> Result<(), String> {
        drop_db(&c, "ikeep_restore")?;
        let mut x = pg(&c, "createdb.exe");
        pg_args(&mut x);
        x.arg("ikeep_restore");
        run(x, "createdb")?;
        let mut x = pg(&c, "pg_restore.exe");
        pg_args(&mut x);
        x.args(["--no-owner", "--no-privileges", "-d", "ikeep_restore", &stack::s(&dir.join("db.dump"))]);
        run(x, "pg_restore")?;
        drop_db(&c, "ikeep")?;
        let mut x = pg(&c, "psql.exe");
        pg_args(&mut x);
        x.args(["-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", "ALTER DATABASE ikeep_restore RENAME TO ikeep"]);
        run(x, "psql")?;
        Ok(())
    })();
    if let Err(e) = res {
        let _ = drop_db(&c, "ikeep_restore");
        let _ = stack::bring_up(app, &c);
        stack::mark_ready(app);
        return Err(format!("Restore failed (your previous data is safe): {e}"));
    }

    // uploads
    let tar_path = dir.join("uploads.tar");
    let up = c.data.join("uploads");
    let up_res = if tar_path.exists() {
        let _ = fs::remove_dir_all(&up);
        fs::create_dir_all(&up).map_err(|e| e.to_string()).and_then(|_| {
            let mut t = Command::new("tar");
            t.args(["-xf", &stack::s(&tar_path), "-C", &stack::s(&up)]);
            run(t, "tar (uploads restore)")
        })
    } else {
        Ok(())
    };

    stack::bring_up(app, &c)?;
    stack::mark_ready(app);
    up_res
}

#[tauri::command]
pub async fn backup_create(app: AppHandle) -> Result<BackupInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _g = LOCK.lock().unwrap();
        create(&ctx(&app)?, "manual")
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn backup_list(app: AppHandle) -> Result<Vec<BackupInfo>, String> {
    Ok(list_all(&ctx(&app)?))
}

#[tauri::command]
pub async fn backup_restore(app: AppHandle, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || restore_blocking(&app, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn backup_open_folder(app: AppHandle) -> Result<(), String> {
    let dir = backups_dir(&ctx(&app)?);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Command::new("explorer").arg(&dir).spawn().map_err(|e| e.to_string())?;
    Ok(())
}
