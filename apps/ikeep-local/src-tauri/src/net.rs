// LAN mode. Main computer: database + backend (optionally open to the office network).
// Second computer: no database; 127.0.0.1:38500 is forwarded to the main computer, so the web app needs no change.
use std::fs;
use std::io;
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::stack::{self, API_PORT};

#[derive(Default, Clone, Serialize, Deserialize)]
pub struct Config {
    /// Set on a second computer: name or IP of the main computer.
    pub server: Option<String>,
    /// Set on the main computer: allow other computers to connect.
    #[serde(default)]
    pub share: bool,
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("network.json"))
}

pub fn load(app: &AppHandle) -> Config {
    file(app).ok().and_then(|f| fs::read_to_string(f).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// Only addresses of the local network are accepted (the traffic is not encrypted).
fn resolve(server: &str) -> Result<SocketAddr, String> {
    (server, API_PORT)
        .to_socket_addrs()
        .map_err(|_| format!("Computer \"{server}\" was not found on the network"))?
        .find(|a| matches!(a, SocketAddr::V4(v) if v.ip().is_private() || v.ip().is_link_local()))
        .ok_or_else(|| format!("\"{server}\" is not an address on your local network"))
}

fn connect(server: &str) -> Result<TcpStream, String> {
    TcpStream::connect_timeout(&resolve(server)?, Duration::from_secs(5))
        .map_err(|_| format!("Could not connect to \"{server}\". Check that iKeep is open there, sharing is on and Windows Firewall allows it."))
}

fn pipe(mut from: TcpStream, mut to: TcpStream) {
    let _ = io::copy(&mut from, &mut to);
    let _ = to.shutdown(Shutdown::Write);
}

fn forward(client: TcpStream, server: &str) {
    let Ok(up) = connect(server) else { return };
    let (Ok(c), Ok(u)) = (client.try_clone(), up.try_clone()) else { return };
    std::thread::spawn(move || pipe(c, u));
    pipe(up, client);
}

pub fn start_proxy(server: String) -> Result<(), String> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, API_PORT)).map_err(|e| format!("Port {API_PORT} is busy: {e}"))?;
    std::thread::spawn(move || {
        for client in listener.incoming().flatten() {
            let server = server.clone();
            std::thread::spawn(move || forward(client, &server));
        }
    });
    Ok(())
}

fn lan_ip() -> Option<String> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("10.255.255.255:1").ok()?; // picks the network card, sends nothing
    s.local_addr().ok().map(|a| a.ip().to_string())
}

#[tauri::command]
pub fn network_status(app: AppHandle) -> Value {
    let c = load(&app);
    json!({ "server": c.server, "share": c.share, "name": std::env::var("COMPUTERNAME").ok(), "ip": lan_ip() })
}

/// Saves the setting and restarts the app. A second computer is saved only if the main computer answers.
#[tauri::command]
pub async fn network_save(app: AppHandle, server: Option<String>, share: bool) -> Result<(), String> {
    let server = server.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(s) = &server {
            connect(s)?;
        }
        let f = file(&handle)?;
        if let Some(dir) = f.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let cfg = Config { share: share && server.is_none(), server };
        fs::write(f, serde_json::to_string(&cfg).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        stack::stop(&handle);
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())??;
    app.restart();
}
