// Local admin password reset (desktop only). Hashes with the bundled backend's bcrypt, then updates the local DB through psql.
// The ERP backend is not touched. Only reachable from the "Password bhool gaye?" button shown while nobody is logged in.
use std::io::Write;
use std::process::Stdio;

use tauri::{AppHandle, Manager};

use crate::stack::{command, Stack, PG_PORT};

#[tauri::command]
pub async fn admin_reset_password(app: AppHandle, email: String, password: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let email = email.trim().to_lowercase();
        if email.is_empty() {
            return Err("Enter the email".to_string());
        }
        if password.len() < 8 {
            return Err("The password must be at least 8 characters".to_string());
        }
        let ctx = app.state::<Stack>().ctx.lock().unwrap().clone().ok_or("The app is not ready yet, please try again in a moment")?;

        let out = command(&ctx.node)
            .current_dir(&ctx.backend)
            .args(["-e", "process.stdout.write(require('bcrypt').hashSync(process.env.NEWPW, 10))"])
            .env("NEWPW", &password)
            .output()
            .map_err(|e| format!("could not run node: {e}"))?;
        let hash = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !out.status.success() || !hash.starts_with("$2") {
            return Err(format!("Could not hash the password: {}", String::from_utf8_lossy(&out.stderr)));
        }

        let mut child = command(&ctx.pg_bin.join("psql.exe"))
            .args(["-h", "127.0.0.1", "-p", &PG_PORT.to_string(), "-U", "ikeep", "-d", "ikeep", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1"])
            .arg("-v")
            .arg(format!("h={hash}"))
            .arg("-v")
            .arg(format!("e={email}"))
            .args(["-f", "-"])
            .env("PGPASSWORD", &ctx.pg_password)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("could not run psql: {e}"))?;
        let sql = "UPDATE users SET \"passwordHash\" = :'h', \"resetToken\" = NULL, \"resetTokenExpiry\" = NULL WHERE lower(email) = :'e' RETURNING email;\n";
        child.stdin.take().ok_or("psql stdin unavailable")?.write_all(sql.as_bytes()).map_err(|e| e.to_string())?;
        let res = child.wait_with_output().map_err(|e| e.to_string())?;
        if !res.status.success() {
            return Err(format!("Database update fail: {}", String::from_utf8_lossy(&res.stderr)));
        }
        let done = String::from_utf8_lossy(&res.stdout).trim().to_string();
        if done.is_empty() {
            return Err("No user found with this email".to_string());
        }
        Ok(done)
    })
    .await
    .map_err(|e| e.to_string())?
}
