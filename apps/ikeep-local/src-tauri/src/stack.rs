// Starts/stops the local stack: PostgreSQL -> prisma migrate -> NestJS backend (all from bundled runtime/).
use std::fs;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

pub const API_PORT: u16 = 38500;
pub const PG_PORT: u16 = 38501;
// Public half of the license signing key (output of backend `node scripts/gen-license-keys.js`). Safe to ship.
// License / cloud server: PRODUCTION. For staging use https://staging-api.ikeeperp.com/api
pub const LICENSE_API_URL: &str = "https://api.ikeeperp.com/api";
const LICENSE_PUBKEY_B64: &str = "EEu3NYkSMjscGBT0go4E9W6WA+5xS9RkB/yKqpel8Zc=";

#[derive(Default, Clone, Serialize)]
pub struct Status {
    pub step: String,
    pub msg: String,
    pub ready: bool,
    pub error: Option<String>,
}

#[derive(Clone)]
struct PgPaths {
    pg_ctl: PathBuf,
    data: PathBuf,
}

/// Paths/secrets of the running stack (kept so backup/restore can restart the backend).
#[derive(Clone)]
pub struct Ctx {
    pub data: PathBuf,
    pub pg_bin: PathBuf,
    pub node: PathBuf,
    pub backend: PathBuf,
    pub db_url: String,
    pub pg_password: String,
    pub jwt_secret: String,
}

#[derive(Default)]
pub struct Stack {
    pub ctx: Mutex<Option<Ctx>>,
    pub status: Mutex<Status>,
    backend: Mutex<Option<Child>>,
    pg: Mutex<Option<PgPaths>>,
}

#[derive(Serialize, Deserialize)]
struct Secrets {
    pg_password: String,
    jwt_secret: String,
}

fn hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    OsRng.fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn s(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

fn clean(p: PathBuf) -> PathBuf {
    PathBuf::from(p.to_string_lossy().trim_start_matches(r"\\?\").to_string())
}

pub fn command(p: &Path) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(p);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

fn tcp_open(port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(400)).is_ok()
}

fn set(app: &AppHandle, step: &str, msg: &str) {
    let st = app.state::<Stack>();
    *st.status.lock().unwrap() = Status { step: step.into(), msg: msg.into(), ready: false, error: None };
}

fn fail(app: &AppHandle, msg: &str) {
    let st = app.state::<Stack>();
    let mut g = st.status.lock().unwrap();
    g.error = Some(msg.to_string());
    g.ready = false;
}

fn runtime_dir(app: &AppHandle) -> PathBuf {
    if let Ok(p) = std::env::var("IKEEP_RUNTIME") {
        return PathBuf::from(p);
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("runtime");
    if cfg!(debug_assertions) && dev.exists() {
        return dev;
    }
    // Installed build: Tauri's resource layout can differ (runtime/, runtime/runtime/, ...), so pick the folder that really holds pg.
    let base = clean(app.path().resource_dir().unwrap_or_else(|_| dev.clone()));
    for c in [base.join("runtime"), base.join("runtime").join("runtime"), base.clone(), base.join("_up_").join("runtime")] {
        if c.join("pg").join("bin").join("pg_ctl.exe").exists() {
            return c;
        }
    }
    base.join("runtime")
}

pub fn start(app: AppHandle) {
    if let Err(e) = run_start(&app) {
        fail(&app, &e);
    }
}

fn run_start(app: &AppHandle) -> Result<(), String> {
    // second computer on the LAN: no local database or backend, only a connection to the main computer
    if let Some(server) = crate::net::load(app).server {
        crate::net::start_proxy(server)?;
        mark_ready(app);
        return Ok(());
    }
    let rt = runtime_dir(app);
    let pg_bin = rt.join("pg").join("bin");
    let node = rt.join("node").join("node.exe");
    let backend = rt.join("backend");
    for (p, what) in [(pg_bin.join("pg_ctl.exe"), "PostgreSQL"), (node.clone(), "Node"), (backend.join("dist").join("main.js"), "Backend")] {
        if !p.exists() {
            return Err(format!("{what} runtime not found ({}). Run `pnpm prepare:local` first.", p.display()));
        }
    }

    let data = clean(app.path().app_data_dir().map_err(|e| e.to_string())?);
    let pgdata = data.join("pgdata");
    let logs = data.join("logs");
    let work = data.join("work");
    for d in [&data, &logs, &work, &data.join("uploads")] {
        fs::create_dir_all(d).map_err(|e| format!("could not create folder {}: {e}", d.display()))?;
    }

    // per-install secrets (DB password, JWT key)
    let sp = data.join("secrets.json");
    let secrets: Secrets = match fs::read_to_string(&sp).ok().and_then(|t| serde_json::from_str(&t).ok()) {
        Some(x) => x,
        None => {
            let x = Secrets { pg_password: hex(16), jwt_secret: hex(32) };
            fs::write(&sp, serde_json::to_string(&x).unwrap()).map_err(|e| e.to_string())?;
            x
        }
    };

    // ---- PostgreSQL ----
    set(app, "db", "Preparing database...");
    let pg_ctl = pg_bin.join("pg_ctl.exe");
    if !pgdata.join("PG_VERSION").exists() {
        let pw = data.join("pg.pw");
        fs::write(&pw, &secrets.pg_password).map_err(|e| e.to_string())?;
        let out = command(&pg_bin.join("initdb.exe"))
            .args(["-D", &s(&pgdata), "-U", "ikeep", "-E", "UTF8", "--locale=C", "-A", "scram-sha-256"])
            .arg(format!("--pwfile={}", s(&pw)))
            .output()
            .map_err(|e| format!("could not run initdb: {e}"))?;
        let _ = fs::remove_file(&pw);
        if !out.status.success() {
            return Err(format!("initdb fail: {}", String::from_utf8_lossy(&out.stderr)));
        }
    }
    let running = command(&pg_ctl).args(["status", "-D", &s(&pgdata)]).stdout(Stdio::null()).stderr(Stdio::null()).status().map(|x| x.success()).unwrap_or(false);
    if !running {
        let ok = command(&pg_ctl)
            .args(["start", "-D", &s(&pgdata), "-w", "-t", "90", "-l", &s(&logs.join("postgres.log")), "-o", &format!("-p {PG_PORT} -c listen_addresses=127.0.0.1")])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| format!("pg_ctl start fail: {e}"))?
            .success();
        if !ok {
            return Err(format!("PostgreSQL failed to start. See log: {}", logs.join("postgres.log").display()));
        }
    }
    *app.state::<Stack>().pg.lock().unwrap() = Some(PgPaths { pg_ctl: pg_ctl.clone(), data: pgdata.clone() });

    let created = command(&pg_bin.join("createdb.exe"))
        .args(["-h", "127.0.0.1", "-p", &PG_PORT.to_string(), "-U", "ikeep", "ikeep"])
        .env("PGPASSWORD", &secrets.pg_password)
        .output()
        .map_err(|e| format!("createdb fail: {e}"))?;
    if !created.status.success() {
        let e = String::from_utf8_lossy(&created.stderr).to_string();
        if !e.contains("already exists") {
            return Err(format!("could not create database: {e}"));
        }
    }
    let db_url = format!("postgresql://ikeep:{}@127.0.0.1:{PG_PORT}/ikeep?schema=public", secrets.pg_password);

    let ctx = Ctx {
        data: data.clone(),
        pg_bin: pg_bin.clone(),
        node: node.clone(),
        backend: backend.clone(),
        db_url,
        pg_password: secrets.pg_password.clone(),
        jwt_secret: secrets.jwt_secret.clone(),
    };
    *app.state::<Stack>().ctx.lock().unwrap() = Some(ctx.clone());
    bring_up(app, &ctx)?;
    mark_ready(app);
    let h = app.clone();
    std::thread::spawn(move || crate::backup::auto_if_due(&h));
    Ok(())
}

pub fn mark_ready(app: &AppHandle) {
    let st = app.state::<Stack>();
    *st.status.lock().unwrap() = Status { step: "ready".into(), msg: "Ready".into(), ready: true, error: None };
}

pub fn kill_backend(app: &AppHandle) {
    let st = app.state::<Stack>();
    let child = st.backend.lock().unwrap().take();
    if let Some(mut c) = child {
        let _ = c.kill();
        let _ = c.wait();
    }
}

/// prisma migrate + start the NestJS backend (also used after a restore).
pub fn bring_up(app: &AppHandle, c: &Ctx) -> Result<(), String> {
    let (node, backend, db_url, logs, work, data) = (&c.node, &c.backend, &c.db_url, c.data.join("logs"), c.data.join("work"), &c.data);
    let secrets = Secrets { pg_password: c.pg_password.clone(), jwt_secret: c.jwt_secret.clone() };
    // ---- schema migrations ----
    set(app, "migrate", "Updating database (the first run can take a few minutes)...");
    // 32-bit build ships migrate.js (Prisma CLI has no 32-bit engine)
    let own = backend.join("migrate.js");
    let mut cmd = command(node);
    if own.exists() {
        cmd.arg(&own);
    } else {
        cmd.arg(backend.join("node_modules").join("prisma").join("build").join("index.js")).args(["migrate", "deploy"]);
    }
    let mig = cmd
        .current_dir(backend)
        .env("DATABASE_URL", db_url)
        .env("CHECKPOINT_DISABLE", "1")
        .env("PRISMA_HIDE_UPDATE_MESSAGE", "1")
        .output()
        .map_err(|e| format!("could not run migrations: {e}"))?;
    if !mig.status.success() {
        return Err(format!("Migration fail: {}{}", String::from_utf8_lossy(&mig.stdout), String::from_utf8_lossy(&mig.stderr)));
    }

    // ---- backend ----
    set(app, "backend", "Starting server...");
    if !tcp_open(API_PORT) {
        let log_path = logs.join("backend.log");
        let log = fs::OpenOptions::new().create(true).append(true).open(&log_path).map_err(|e| e.to_string())?;
        let child = command(node)
            .arg(backend.join("dist").join("main.js"))
            .current_dir(&work)
            .env("DATABASE_URL", db_url)
            .env("JWT_SECRET", &secrets.jwt_secret)
            .env("PORT", API_PORT.to_string())
            .env("IKEEP_HOST", if crate::net::load(app).share { "0.0.0.0" } else { "127.0.0.1" })
            .env("NODE_ENV", "production")
            .env("LOCAL_MODE", "on")
            .env("HRM_ENABLED", "true")
            .env("PLAN_ENFORCEMENT", "on") // 15-day trial -> locked until an activation key is entered
            .env("LICENSE_PUBKEY_B64", LICENSE_PUBKEY_B64)
            .env("LICENSE_API_URL", LICENSE_API_URL)
            .env("UPLOADS_DIR", s(&data.join("uploads")))
            .env_remove("CORS_ORIGINS") // local only (127.0.0.1): allow whatever origin the WebView uses
            .stdout(Stdio::from(log.try_clone().map_err(|e| e.to_string())?))
            .stderr(Stdio::from(log))
            .spawn()
            .map_err(|e| format!("backend failed to start: {e}"))?;
        *app.state::<Stack>().backend.lock().unwrap() = Some(child);

        let deadline = Instant::now() + Duration::from_secs(600);
        loop {
            if tcp_open(API_PORT) {
                break;
            }
            if let Some(c) = app.state::<Stack>().backend.lock().unwrap().as_mut() {
                if let Ok(Some(code)) = c.try_wait() {
                    let tail = fs::read_to_string(&log_path).unwrap_or_default();
                    let tail: String = tail.chars().rev().take(1200).collect::<Vec<_>>().into_iter().rev().collect();
                    return Err(format!("Backend band ho gaya (code {code}):\n{tail}"));
                }
            }
            if Instant::now() > deadline {
                return Err(format!("Backend was not ready within 10 minutes. Log: {}", log_path.display()));
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    }

    Ok(())
}

pub fn stop(app: &AppHandle) {
    let st = app.state::<Stack>();
    if let Some(mut c) = st.backend.lock().unwrap().take() {
        let _ = c.kill();
        let _ = c.wait();
    }
    if let Some(p) = st.pg.lock().unwrap().take() {
        let _ = command(&p.pg_ctl)
            .args(["stop", "-D", &s(&p.data), "-m", "fast", "-w", "-t", "30"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    };
}
