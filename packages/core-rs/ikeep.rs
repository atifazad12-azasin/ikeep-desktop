// Shared native layer for every iKeep desktop app (included via #[path] from each app's lib.rs).
//  - SQLCipher database (key kept in Windows Credential Manager, never on disk)
//  - secret store (Credential Manager) for the access token etc.
//  - license signature verification (Ed25519)
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use rand::{rngs::OsRng, RngCore};
use rusqlite::{params_from_iter, types::Value, types::ValueRef, Connection};
use serde_json::{Map, Value as J};
use tauri::{AppHandle, Manager, State};

// Output of `node scripts/gen-license-keys.js` (backend). Public key only - safe to ship.
pub const LICENSE_PUBKEY_B64: &str = "REPLACE_WITH_LICENSE_PUBKEY_B64";

#[derive(Default)]
pub struct DbState(pub Mutex<Option<Connection>>);

fn entry(app: &AppHandle, name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(&app.config().identifier, name).map_err(|e| e.to_string())
}

// Windows Credential Manager limits one secret to 2560 bytes (= 1280 UTF-16 chars). A JWT with many
// permissions can exceed that, so long values are split: "name" = "chunks:N", pieces in "name#0".."name#N-1".
const SECRET_CHUNK: usize = 1000;

fn secret_read(app: &AppHandle, name: &str) -> Result<Option<String>, String> {
    let first = match entry(app, name)?.get_password() {
        Ok(v) => v,
        Err(keyring::Error::NoEntry) => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if let Some(n) = first.strip_prefix("chunks:").and_then(|n| n.parse::<usize>().ok()) {
        let mut out = String::new();
        for i in 0..n {
            match entry(app, &format!("{}#{}", name, i))?.get_password() {
                Ok(v) => out.push_str(&v),
                Err(keyring::Error::NoEntry) => return Ok(None),
                Err(e) => return Err(e.to_string()),
            }
        }
        return Ok(Some(out));
    }
    Ok(Some(first))
}

fn secret_remove(app: &AppHandle, name: &str) -> Result<(), String> {
    let first = match entry(app, name)?.get_password() {
        Ok(v) => Some(v),
        Err(keyring::Error::NoEntry) => None,
        Err(e) => return Err(e.to_string()),
    };
    if let Some(n) = first.as_deref().and_then(|f| f.strip_prefix("chunks:")).and_then(|n| n.parse::<usize>().ok()) {
        for i in 0..n {
            let _ = entry(app, &format!("{}#{}", name, i))?.delete_credential();
        }
    }
    match entry(app, name)?.delete_credential() {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn secret_write(app: &AppHandle, name: &str, value: &str) -> Result<(), String> {
    secret_remove(app, name)?;
    let chars: Vec<char> = value.chars().collect();
    if chars.len() <= SECRET_CHUNK {
        return entry(app, name)?.set_password(value).map_err(|e| e.to_string());
    }
    let pieces: Vec<String> = chars.chunks(SECRET_CHUNK).map(|c| c.iter().collect()).collect();
    for (i, p) in pieces.iter().enumerate() {
        entry(app, &format!("{}#{}", name, i))?.set_password(p).map_err(|e| e.to_string())?;
    }
    entry(app, name)?.set_password(&format!("chunks:{}", pieces.len())).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn secret_get(app: AppHandle, name: String) -> Result<Option<String>, String> {
    secret_read(&app, &name)
}

#[tauri::command]
pub fn secret_set(app: AppHandle, name: String, value: String) -> Result<(), String> {
    secret_write(&app, &name, &value)
}

#[tauri::command]
pub fn secret_delete(app: AppHandle, name: String) -> Result<(), String> {
    secret_remove(&app, &name)
}

#[tauri::command]
pub fn device_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows PC".into())
}

fn db_key(app: &AppHandle) -> Result<String, String> {
    if let Some(k) = secret_read(app, "db_key")? {
        return Ok(k);
    }
    let mut buf = [0u8; 32];
    OsRng.fill_bytes(&mut buf);
    let hex: String = buf.iter().map(|b| format!("{:02x}", b)).collect();
    entry(app, "db_key")?.set_password(&hex).map_err(|e| e.to_string())?;
    Ok(hex)
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("ikeep-secure.db"))
}

fn open_conn(app: &AppHandle) -> Result<Connection, String> {
    let path = db_path(app)?;
    let existed = path.exists();
    let key = db_key(app)?;
    if existed && secret_read(app, "db_key")?.is_none() {
        return Err("Database key missing from Credential Manager".into());
    }
    let conn = Connection::open(&path).map_err(|e| e.to_string())?;
    conn.execute_batch(&format!("PRAGMA key = \"x'{}'\";", key)).map_err(|e| e.to_string())?;
    // wrong key / corrupt file fails here
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0))
        .map_err(|e| format!("Cannot open encrypted database: {}", e))?;
    Ok(conn)
}

#[tauri::command]
pub async fn db_open(app: AppHandle, state: State<'_, DbState>) -> Result<(), String> {
    let mut g = state.0.lock().map_err(|e| e.to_string())?;
    if g.is_some() {
        return Ok(());
    }
    *g = Some(open_conn(&app)?);
    Ok(())
}

// ---------- P5: local backups + update marker ----------
#[derive(serde::Serialize)]
pub struct BackupInfo {
    pub name: String,
    pub size: u64,
    pub modified: u64,
}

fn backups_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = data_dir(app)?.join("backups");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn list_backups(app: &AppHandle) -> Result<Vec<BackupInfo>, String> {
    let mut v: Vec<BackupInfo> = std::fs::read_dir(backups_dir(app)?)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().ends_with(".db"))
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let modified = m.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_secs();
            Some(BackupInfo { name: e.file_name().to_string_lossy().to_string(), size: m.len(), modified })
        })
        .collect();
    v.sort_by(|a, b| b.name.cmp(&a.name)); // names start with unix seconds -> newest first
    Ok(v)
}

// Copies the encrypted DB file while the single connection is locked (no writer can interleave).
#[tauri::command]
pub async fn db_backup(app: AppHandle, state: State<'_, DbState>, label: String) -> Result<String, String> {
    let g = state.0.lock().map_err(|e| e.to_string())?;
    let c = g.as_ref().ok_or("Database not open")?;
    let _ = c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
    let clean: String = label.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '-' || ch == '.' { ch } else { '_' }).take(40).collect();
    let name = format!("{}-{}.db", secs, clean);
    std::fs::copy(db_path(&app)?, backups_dir(&app)?.join(&name)).map_err(|e| e.to_string())?;
    // keep newest 10 + newest 3 pre-update backups
    let all = list_backups(&app)?;
    let mut keep: Vec<String> = all.iter().take(10).map(|b| b.name.clone()).collect();
    keep.extend(all.iter().filter(|b| b.name.contains("pre-update")).take(3).map(|b| b.name.clone()));
    for b in all.iter().filter(|b| !keep.contains(&b.name)) {
        let _ = std::fs::remove_file(backups_dir(&app)?.join(&b.name));
    }
    Ok(name)
}

#[tauri::command]
pub fn db_backup_list(app: AppHandle) -> Result<Vec<BackupInfo>, String> {
    list_backups(&app)
}

// Replaces the live DB with a backup (current file is kept as ikeep-secure.db.before-restore) and reopens it.
#[tauri::command]
pub async fn db_restore(app: AppHandle, state: State<'_, DbState>, name: String) -> Result<(), String> {
    if name.contains('/') || name.contains('\\') || name.contains("..") || !name.ends_with(".db") {
        return Err("Invalid backup name".into());
    }
    let src = backups_dir(&app)?.join(&name);
    if !src.exists() {
        return Err("Backup not found".into());
    }
    let mut g = state.0.lock().map_err(|e| e.to_string())?;
    *g = None; // closes the connection
    let dst = db_path(&app)?;
    if dst.exists() {
        let _ = std::fs::copy(&dst, data_dir(&app)?.join("ikeep-secure.db.before-restore"));
    }
    std::fs::copy(&src, &dst).map_err(|e| e.to_string())?;
    for ext in ["-wal", "-shm", "-journal"] {
        let _ = std::fs::remove_file(data_dir(&app)?.join(format!("ikeep-secure.db{}", ext)));
    }
    *g = Some(open_conn(&app)?);
    Ok(())
}

fn marker_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("update-marker.json"))
}

#[tauri::command]
pub fn update_marker_set(app: AppHandle, version: String, backup: String) -> Result<(), String> {
    let v = serde_json::json!({ "version": version, "backup": backup });
    std::fs::write(marker_path(&app)?, v.to_string()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_marker_get(app: AppHandle) -> Result<Option<J>, String> {
    let p = marker_path(&app)?;
    if !p.exists() {
        return Ok(None);
    }
    let t = std::fs::read_to_string(p).map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&t).ok())
}

#[tauri::command]
pub fn update_marker_clear(app: AppHandle) -> Result<(), String> {
    let p = marker_path(&app)?;
    if p.exists() {
        std::fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// JS side uses $1,$2 placeholders (tauri-plugin-sql style); SQLite needs ?1,?2 for index-based binding.
fn to_qmark(sql: &str) -> String {
    let c: Vec<char> = sql.chars().collect();
    let mut out = String::with_capacity(sql.len());
    for i in 0..c.len() {
        if c[i] == '$' && c.get(i + 1).map_or(false, |n| n.is_ascii_digit()) {
            out.push('?');
        } else {
            out.push(c[i]);
        }
    }
    out
}

fn to_values(params: Vec<J>) -> Vec<Value> {
    params
        .into_iter()
        .map(|p| match p {
            J::Null => Value::Null,
            J::Bool(b) => Value::Integer(b as i64),
            J::Number(n) => n.as_i64().map(Value::Integer).unwrap_or_else(|| Value::Real(n.as_f64().unwrap_or(0.0))),
            J::String(s) => Value::Text(s),
            other => Value::Text(other.to_string()),
        })
        .collect()
}

#[tauri::command]
pub async fn db_execute(state: State<'_, DbState>, sql: String, params: Option<Vec<J>>) -> Result<usize, String> {
    let g = state.0.lock().map_err(|e| e.to_string())?;
    let c = g.as_ref().ok_or("Database not open")?;
    c.execute(&to_qmark(&sql), params_from_iter(to_values(params.unwrap_or_default())))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn db_select(state: State<'_, DbState>, sql: String, params: Option<Vec<J>>) -> Result<Vec<J>, String> {
    let g = state.0.lock().map_err(|e| e.to_string())?;
    let c = g.as_ref().ok_or("Database not open")?;
    let mut stmt = c.prepare(&to_qmark(&sql)).map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let rows = stmt
        .query_map(params_from_iter(to_values(params.unwrap_or_default())), |row| {
            let mut m = Map::new();
            for (i, n) in names.iter().enumerate() {
                let v = match row.get_ref(i)? {
                    ValueRef::Null | ValueRef::Blob(_) => J::Null,
                    ValueRef::Integer(v) => J::from(v),
                    ValueRef::Real(v) => J::from(v),
                    ValueRef::Text(t) => J::from(String::from_utf8_lossy(t).to_string()),
                };
                m.insert(n.clone(), v);
            }
            Ok(J::Object(m))
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn license_verify(payload: String, signature: String) -> Result<bool, String> {
    let pk = B64.decode(LICENSE_PUBKEY_B64).map_err(|_| "License public key is not configured in the app".to_string())?;
    let arr: [u8; 32] = pk.try_into().map_err(|_| "License public key has wrong length".to_string())?;
    let vk = VerifyingKey::from_bytes(&arr).map_err(|e| e.to_string())?;
    let sig_bytes = B64.decode(signature).map_err(|e| e.to_string())?;
    let sig = Signature::from_slice(&sig_bytes).map_err(|e| e.to_string())?;
    Ok(vk.verify(payload.as_bytes(), &sig).is_ok())
}

// ---- Google sign-in (system browser + loopback redirect, implicit id_token flow) ----
// Google console mein Authorized redirect URI add karni hai: http://127.0.0.1:53682
const GOOGLE_PORT: u16 = 53682;

fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(windows)]
    let r = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(url).spawn();
    r.map(|_| ()).map_err(|e| format!("Browser nahi khula: {e}"))
}

fn google_flow(client_id: &str) -> Result<String, String> {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::time::{Duration, Instant};

    let mut nb = [0u8; 16];
    OsRng.fill_bytes(&mut nb);
    let nonce: String = nb.iter().map(|b| format!("{:02x}", b)).collect();

    let listener = TcpListener::bind(("127.0.0.1", GOOGLE_PORT)).map_err(|e| format!("Port {GOOGLE_PORT} busy hai: {e}"))?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={client_id}&redirect_uri=http%3A%2F%2F127.0.0.1%3A{GOOGLE_PORT}&response_type=id_token&scope=openid%20email%20profile&nonce={nonce}&prompt=select_account"
    );
    open_browser(&url)?;

    let deadline = Instant::now() + Duration::from_secs(180);
    let page = "<html><body style=\"font-family:sans-serif;padding:40px\"><p id=m>Signing in...</p><script>var h=location.hash.slice(1);var m=document.getElementById('m');if(h){fetch('/cb?'+h).then(function(){m.textContent='Login ho gaya. Ye tab band kar dein aur iKeep par wapas jayen.'})}else{m.textContent='Google se token nahi mila.'}</script></body></html>";
    loop {
        if Instant::now() > deadline {
            return Err("Google login ka time khatam ho gaya".into());
        }
        let mut s = match listener.accept() {
            Ok((s, _)) => s,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        s.set_nonblocking(false).ok();
        s.set_read_timeout(Some(Duration::from_secs(5))).ok();
        let mut buf = [0u8; 8192];
        let n = s.read(&mut buf).unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]).to_string();
        let path = req.lines().next().and_then(|l| l.split_whitespace().nth(1)).unwrap_or("/").to_string();
        let reply = |s: &mut std::net::TcpStream, code: &str, ct: &str, body: &str| {
            let _ = write!(s, "HTTP/1.1 {code}\r\nContent-Type: {ct}; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        };
        if let Some(q) = path.strip_prefix("/cb?") {
            reply(&mut s, "200 OK", "text/plain", "ok");
            if let Some(tok) = q.split('&').find_map(|p| p.strip_prefix("id_token=")) {
                let ok = tok
                    .split('.')
                    .nth(1)
                    .and_then(|p| base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(p).ok())
                    .and_then(|b| serde_json::from_slice::<J>(&b).ok())
                    .map(|j| j["nonce"].as_str() == Some(nonce.as_str()))
                    .unwrap_or(false);
                if !ok {
                    return Err("Google response verify nahi hua (nonce)".into());
                }
                return Ok(tok.to_string());
            }
            return Err("Google ne login mana kar diya".into());
        } else if path == "/" || path.starts_with("/?") {
            reply(&mut s, "200 OK", "text/html", page);
        } else {
            reply(&mut s, "404 Not Found", "text/plain", "");
        }
    }
}

#[tauri::command]
pub async fn google_id_token(client_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || google_flow(&client_id))
        .await
        .map_err(|e| e.to_string())?
}
