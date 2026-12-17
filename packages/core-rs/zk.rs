// ZKTeco attendance terminals: pull punch logs over TCP (default port 4370, no comm-key support).
// Protocol follows the widely used "pyzk" implementation. Included via #[path] in HRM apps only.
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

use serde::Serialize;

const CMD_CONNECT: u16 = 1000;
const CMD_EXIT: u16 = 1001;
const CMD_ENABLE_DEVICE: u16 = 1002;
const CMD_DISABLE_DEVICE: u16 = 1003;
const CMD_ACK_OK: u16 = 2000;
const CMD_ACK_UNAUTH: u16 = 2005;
const CMD_PREPARE_DATA: u16 = 1500;
const CMD_DATA: u16 = 1501;
const CMD_FREE_DATA: u16 = 1502;
const CMD_PREPARE_BUFFER: u16 = 1503;
const CMD_READ_BUFFER: u16 = 1504;
const CMD_GET_FREE_SIZES: u16 = 50;
const CMD_ATTLOG_RRQ: u16 = 13;
const MAX_CHUNK: u32 = 0xFFC0;

#[derive(Serialize)]
pub struct ZkPunch {
    pub user_id: String,
    pub time: String, // device local time, YYYY-MM-DDTHH:MM:SS
    pub status: u8,
    pub punch: u8,
}

struct Reply {
    code: u16,
    session: u16,
    reply_id: u16,
    data: Vec<u8>,
}

struct Zk {
    s: TcpStream,
    session: u16,
    reply: u16,
}

// same 16-bit checksum as pyzk (kept bit-for-bit)
fn checksum(p: &[u8]) -> u16 {
    let mut sum: u32 = 0;
    let mut i = 0;
    while i + 1 < p.len() {
        sum += u16::from_le_bytes([p[i], p[i + 1]]) as u32;
        if sum > 0xFFFF {
            sum -= 0xFFFF;
        }
        i += 2;
    }
    if i < p.len() {
        sum += p[i] as u32;
    }
    while sum > 0xFFFF {
        sum -= 0xFFFF;
    }
    if sum >= 0xFFFF { 0xFFFE } else { (0xFFFE - sum) as u16 }
}

impl Zk {
    fn send(&mut self, cmd: u16, data: &[u8]) -> Result<Reply, String> {
        let mut body = Vec::new();
        body.extend(cmd.to_le_bytes());
        body.extend(0u16.to_le_bytes());
        body.extend(self.session.to_le_bytes());
        body.extend(self.reply.to_le_bytes());
        body.extend(data);
        let ck = checksum(&body);
        self.reply = self.reply.wrapping_add(1);
        if self.reply == 0xFFFF {
            self.reply = 0;
        }
        body[2..4].copy_from_slice(&ck.to_le_bytes());
        body[6..8].copy_from_slice(&self.reply.to_le_bytes());
        let mut frame = vec![0x50, 0x50, 0x82, 0x7d];
        frame.extend((body.len() as u32).to_le_bytes());
        frame.extend(body);
        self.s.write_all(&frame).map_err(|e| e.to_string())?;
        let r = self.recv()?;
        self.reply = r.reply_id;
        Ok(r)
    }

    fn recv(&mut self) -> Result<Reply, String> {
        let mut h = [0u8; 8];
        self.s.read_exact(&mut h).map_err(|e| format!("Device did not answer: {}", e))?;
        if h[0..4] != [0x50, 0x50, 0x82, 0x7d] {
            return Err("Not a ZKTeco device (bad header)".into());
        }
        let len = u32::from_le_bytes([h[4], h[5], h[6], h[7]]) as usize;
        if len < 8 || len > 64 * 1024 * 1024 {
            return Err("Bad packet length from device".into());
        }
        let mut b = vec![0u8; len];
        self.s.read_exact(&mut b).map_err(|e| e.to_string())?;
        Ok(Reply {
            code: u16::from_le_bytes([b[0], b[1]]),
            session: u16::from_le_bytes([b[4], b[5]]),
            reply_id: u16::from_le_bytes([b[6], b[7]]),
            data: b[8..].to_vec(),
        })
    }

    fn read_chunk(&mut self, start: u32, n: u32) -> Result<Vec<u8>, String> {
        let mut arg = Vec::new();
        arg.extend((start as i32).to_le_bytes());
        arg.extend((n as i32).to_le_bytes());
        let mut r = self.send(CMD_READ_BUFFER, &arg)?;
        let mut got: Vec<u8> = Vec::new();
        loop {
            match r.code {
                CMD_DATA => got.extend(&r.data),
                CMD_PREPARE_DATA => {}
                CMD_ACK_OK => break,
                c => return Err(format!("Unexpected device reply {}", c)),
            }
            if got.len() as u32 >= n {
                // a trailing ACK_OK usually follows; consume it if it arrives
                let _ = self.s.set_read_timeout(Some(Duration::from_secs(1)));
                let _ = self.recv();
                let _ = self.s.set_read_timeout(Some(Duration::from_secs(8)));
                break;
            }
            r = self.recv()?;
        }
        Ok(got)
    }

    fn read_buffer(&mut self, what: u16) -> Result<Vec<u8>, String> {
        let mut arg = vec![1u8];
        arg.extend(what.to_le_bytes());
        arg.extend(0i32.to_le_bytes());
        arg.extend(0i32.to_le_bytes());
        let r = self.send(CMD_PREPARE_BUFFER, &arg)?;
        if r.code == CMD_DATA {
            return Ok(r.data); // small payload came inline
        }
        if r.code != CMD_ACK_OK || r.data.len() < 5 {
            return Err(format!("Device refused log read (code {})", r.code));
        }
        let size = u32::from_le_bytes([r.data[1], r.data[2], r.data[3], r.data[4]]);
        let mut out = Vec::with_capacity(size as usize);
        let mut start = 0;
        while start < size {
            let n = (size - start).min(MAX_CHUNK);
            out.extend(self.read_chunk(start, n)?);
            start += n;
        }
        let _ = self.send(CMD_FREE_DATA, &[]);
        Ok(out)
    }
}

impl Drop for Zk {
    fn drop(&mut self) {
        let _ = self.send(CMD_EXIT, &[]);
    }
}

fn decode_time(mut t: u32) -> String {
    let sec = t % 60; t /= 60;
    let min = t % 60; t /= 60;
    let hour = t % 24; t /= 24;
    let day = t % 31 + 1; t /= 31;
    let month = t % 12 + 1; t /= 12;
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}", t + 2000, month, day, hour, min, sec)
}

fn pull(host: &str, port: u16) -> Result<Vec<ZkPunch>, String> {
    let addr = format!("{}:{}", host.trim(), port)
        .to_socket_addrs()
        .map_err(|e| format!("Bad device address: {}", e))?
        .next()
        .ok_or("Bad device address")?;
    let s = TcpStream::connect_timeout(&addr, Duration::from_secs(5)).map_err(|e| format!("Cannot reach device: {}", e))?;
    s.set_read_timeout(Some(Duration::from_secs(8))).ok();
    s.set_write_timeout(Some(Duration::from_secs(8))).ok();
    let mut z = Zk { s, session: 0, reply: 0xFFFE };
    let r = z.send(CMD_CONNECT, &[])?;
    if r.code == CMD_ACK_UNAUTH {
        return Err("Device is password protected (comm key not supported yet)".into());
    }
    if r.code != CMD_ACK_OK {
        return Err(format!("Device refused connection (code {})", r.code));
    }
    z.session = r.session;
    let _ = z.send(CMD_DISABLE_DEVICE, &[]);
    let result = (|| {
        let sz = z.send(CMD_GET_FREE_SIZES, &[])?;
        if sz.data.len() < 36 {
            return Err("Cannot read record count from device".to_string());
        }
        let records = i32::from_le_bytes([sz.data[32], sz.data[33], sz.data[34], sz.data[35]]).max(0) as usize;
        if records == 0 {
            return Ok(vec![]);
        }
        let raw = z.read_buffer(CMD_ATTLOG_RRQ)?;
        if raw.len() < 4 {
            return Ok(vec![]);
        }
        let body = &raw[4..];
        let rs = body.len() / records;
        let mut out = Vec::with_capacity(records);
        match rs {
            40 => {
                for c in body.chunks_exact(40) {
                    let end = c[2..26].iter().position(|&b| b == 0).unwrap_or(24);
                    out.push(ZkPunch {
                        user_id: String::from_utf8_lossy(&c[2..2 + end]).trim().to_string(),
                        status: c[26],
                        time: decode_time(u32::from_le_bytes([c[27], c[28], c[29], c[30]])),
                        punch: c[31],
                    });
                }
            }
            8 => {
                for c in body.chunks_exact(8) {
                    out.push(ZkPunch {
                        user_id: u16::from_le_bytes([c[0], c[1]]).to_string(),
                        status: c[2],
                        time: decode_time(u32::from_le_bytes([c[3], c[4], c[5], c[6]])),
                        punch: c[7],
                    });
                }
            }
            n => return Err(format!("Unsupported log record size {} (firmware)", n)),
        }
        Ok(out)
    })();
    let _ = z.send(CMD_ENABLE_DEVICE, &[]);
    result
}

#[tauri::command]
pub async fn zk_pull(host: String, port: Option<u16>) -> Result<Vec<ZkPunch>, String> {
    tauri::async_runtime::spawn_blocking(move || pull(&host, port.unwrap_or(4370)))
        .await
        .map_err(|e| e.to_string())?
}
