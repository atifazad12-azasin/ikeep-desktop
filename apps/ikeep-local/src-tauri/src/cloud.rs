// Cloud account link (desktop only). The cloud login token + sync cursors live in <appdata>/cloud.json.
// All cloud HTTP goes through here (Rust side), so the webview never hits CORS.
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use crate::stack::LICENSE_API_URL;

#[derive(Default, Serialize, Deserialize, Clone)]
struct Store {
    token: Option<String>,
    email: Option<String>,
    name: Option<String>,
    #[serde(default)]
    last_sync: Option<String>,
    #[serde(default)]
    cursors: Map<String, Value>,
}

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let d = PathBuf::from(d.to_string_lossy().trim_start_matches(r"\\?\").to_string());
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d.join("cloud.json"))
}

fn load(app: &AppHandle) -> Store {
    path(app).ok().and_then(|p| fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(app: &AppHandle, s: &Store) -> Result<(), String> {
    fs::write(path(app)?, serde_json::to_string(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn http() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder().timeout(Duration::from_secs(90)).build().map_err(|e| e.to_string())
}

fn msg(body: &Value, fallback: &str) -> String {
    match body.get("message") {
        Some(Value::String(s)) if !s.is_empty() => s.clone(),
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", "),
        _ => fallback.to_string(),
    }
}

fn status_json(s: &Store) -> Value {
    json!({ "linked": s.token.is_some(), "email": s.email, "name": s.name, "lastSync": s.last_sync, "apiBase": LICENSE_API_URL })
}

#[tauri::command]
pub async fn cloud_status(app: AppHandle) -> Result<Value, String> {
    Ok(status_json(&load(&app)))
}

#[tauri::command]
pub async fn cloud_login(app: AppHandle, email: String, password: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let email = email.trim().to_lowercase();
        let res = http()?
            .post(format!("{LICENSE_API_URL}/auth/login"))
            .json(&json!({ "email": email, "password": password }))
            .send()
            .map_err(|e| format!("Could not reach the cloud (check your internet connection): {e}"))?;
        let ok = res.status().is_success();
        let body: Value = res.json().unwrap_or(Value::Null);
        if !ok {
            return Err(msg(&body, "Cloud login fail"));
        }
        let token = body.get("accessToken").and_then(|t| t.as_str()).ok_or("The cloud did not return a token (2-step login is not supported yet)")?.to_string();
        let mut s = load(&app);
        if s.email.as_deref() != Some(email.as_str()) {
            s.cursors = Map::new(); // different account -> start sync from scratch
            s.last_sync = None;
        }
        s.token = Some(token);
        s.email = Some(email);
        s.name = body.pointer("/user/name").and_then(|n| n.as_str()).map(String::from);
        save(&app, &s)?;
        Ok(status_json(&s))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Sends the cloud "forgot / set password" email (also how Google-signup accounts get a first password).
#[tauri::command]
pub async fn cloud_forgot_password(email: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let email = email.trim().to_lowercase();
        if email.is_empty() {
            return Err("Enter your cloud email first.".to_string());
        }
        let res = http()?
            .post(format!("{LICENSE_API_URL}/auth/forgot-password"))
            .json(&json!({ "email": email }))
            .send()
            .map_err(|e| format!("Could not reach the cloud (check your internet connection): {e}"))?;
        let ok = res.status().is_success();
        let body: Value = res.json().unwrap_or(Value::Null);
        if !ok {
            return Err(msg(&body, "Could not send the email. Please try again."));
        }
        Ok(json!({ "ok": true }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn cloud_logout(app: AppHandle) -> Result<(), String> {
    let _ = fs::remove_file(path(&app)?);
    Ok(())
}

/// Proxy a request to the cloud API with the stored token. Returns { status, body }.
#[tauri::command]
pub async fn cloud_request(app: AppHandle, method: String, path: String, body: Option<Value>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !path.starts_with("/sync/") {
            return Err("Only /sync/ paths are allowed".to_string());
        }
        let token = load(&app).token.ok_or("No cloud account is linked")?;
        let c = http()?;
        let url = format!("{LICENSE_API_URL}{path}");
        let rb = match method.as_str() {
            "GET" => c.get(url),
            "POST" => c.post(url).json(&body.unwrap_or(Value::Null)),
            _ => return Err("Invalid method".to_string()),
        };
        let res = rb.bearer_auth(token).send().map_err(|e| format!("Could not reach the cloud: {e}"))?;
        let status = res.status().as_u16();
        let body: Value = res.json().unwrap_or(Value::Null);
        Ok(json!({ "status": status, "body": body }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn cloud_store_get(app: AppHandle) -> Result<Value, String> {
    let s = load(&app);
    Ok(json!({ "cursors": s.cursors, "lastSync": s.last_sync }))
}

#[tauri::command]
pub async fn cloud_store_set(app: AppHandle, cursors: Map<String, Value>, last_sync: Option<String>) -> Result<(), String> {
    let mut s = load(&app);
    s.cursors = cursors;
    if last_sync.is_some() {
        s.last_sync = last_sync;
    }
    save(&app, &s)
}
