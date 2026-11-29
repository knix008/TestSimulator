//! Servers for the tests only: an SSH server (password `test`/`test` or the test key; an SFTP subsystem over a
//! folder; a shell that echoes and answers `echo …`), a small FTP server over a folder and a Telnet echo server.
//! Used by the Rust tests (remote/tests.rs) and, through `cargo run --example remote_servers`, by the desktop E2E.
//! They listen on 127.0.0.1 only.
#![allow(dead_code)]
use russh::server::{Auth, Msg, Server as _, Session};
use russh::{Channel, ChannelId};
use russh_sftp::protocol::{Attrs, Data, File, FileAttributes, Handle, Name, OpenFlags, SftpHandle, Status, StatusCode, Version};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::Mutex;

pub const HOST_KEY: &str = include_str!("testkeys/host_ed25519");
pub const USER_KEY_PUB: &str = include_str!("testkeys/user_ed25519.pub");
pub const USER: &str = "test";
pub const PASSWORD: &str = "test";

// ───────────────────────── SSH + SFTP

#[derive(Clone)]
struct SshServer {
    root: Arc<PathBuf>,
}

impl russh::server::Server for SshServer {
    type Handler = SshSession;
    fn new_client(&mut self, _: Option<std::net::SocketAddr>) -> SshSession {
        SshSession { root: self.root.clone(), channels: Arc::new(Mutex::new(HashMap::new())), lines: HashMap::new() }
    }
}

struct SshSession {
    root: Arc<PathBuf>,
    channels: Arc<Mutex<HashMap<ChannelId, Channel<Msg>>>>,
    lines: HashMap<ChannelId, Vec<u8>>,
}

impl russh::server::Handler for SshSession {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        Ok(if user == USER && password == PASSWORD { Auth::Accept } else { Auth::reject() })
    }

    async fn auth_publickey_offered(&mut self, _user: &str, _offer: russh::server::PublicKeyOffer<'_>) -> Result<Auth, Self::Error> {
        Ok(Auth::Accept)
    }

    async fn auth_publickey(&mut self, user: &str, key: russh::server::VerifiedPublicKey<'_>) -> Result<Auth, Self::Error> {
        let theirs = key.public_key.to_openssh().ok();
        let ok = user == USER && USER_KEY_PUB.split_whitespace().nth(1) == theirs.as_deref().and_then(|s| s.split_whitespace().nth(1));
        Ok(if ok { Auth::Accept } else { Auth::reject() })
    }

    async fn channel_open_session(&mut self, channel: Channel<Msg>, reply: russh::server::ChannelOpenHandle, _session: &mut Session) -> Result<(), Self::Error> {
        self.channels.lock().await.insert(channel.id(), channel);
        reply.accept().await;
        Ok(())
    }

    async fn pty_request(&mut self, channel: ChannelId, _term: &str, _c: u32, _r: u32, _pw: u32, _ph: u32, _modes: &[(russh::Pty, u32)], session: &mut Session) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        Ok(())
    }

    async fn shell_request(&mut self, channel: ChannelId, session: &mut Session) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        self.lines.insert(channel, Vec::new());
        session.data(channel, "Welcome to the test shell 한글\r\ntest$ ".as_bytes().to_vec())?;
        Ok(())
    }

    async fn data(&mut self, channel: ChannelId, data: &[u8], session: &mut Session) -> Result<(), Self::Error> {
        // only the shell's channel: SFTP data goes to its own stream
        let Some(line) = self.lines.get_mut(&channel) else { return Ok(()) };
        for &b in data {
            if b == b'\r' || b == b'\n' {
                let text = String::from_utf8_lossy(line).to_string();
                line.clear();
                session.data(channel, b"\r\n".to_vec())?;
                if text.trim() == "exit" {
                    session.data(channel, b"bye\r\n".to_vec())?;
                    session.eof(channel)?;
                    session.close(channel)?;
                    return Ok(());
                }
                if let Some(rest) = text.trim().strip_prefix("echo ") {
                    session.data(channel, format!("{rest}\r\n").into_bytes())?;
                }
                session.data(channel, b"test$ ".to_vec())?;
            } else {
                line.push(b);
                session.data(channel, vec![b])?;
            }
        }
        Ok(())
    }

    async fn subsystem_request(&mut self, channel_id: ChannelId, name: &str, session: &mut Session) -> Result<(), Self::Error> {
        if name == "sftp" {
            if let Some(channel) = self.channels.lock().await.remove(&channel_id) {
                session.channel_success(channel_id)?;
                let sftp = Sftp { root: self.root.clone(), handles: HashMap::new(), next: 0 };
                tokio::spawn(russh_sftp::server::run(channel.into_stream(), sftp));
                return Ok(());
            }
        }
        session.channel_failure(channel_id)?;
        Ok(())
    }
}

enum Open {
    File(std::fs::File),
    Dir(Option<Vec<File>>),
}

struct Sftp {
    root: Arc<PathBuf>,
    handles: HashMap<Vec<u8>, Open>,
    next: u32,
}

fn ok(id: u32) -> Status {
    Status { id, status_code: StatusCode::Ok, error_message: "Ok".into(), language_tag: "en-US".into() }
}

impl Sftp {
    fn real(&self, path: &str) -> PathBuf {
        let p = path.to_string();
        let mut out = (*self.root).clone();
        for part in p.split('/') {
            match part {
                "" | "." => {}
                ".." => {
                    if out != *self.root {
                        out.pop();
                    }
                }
                x => out.push(x),
            }
        }
        out
    }
    fn handle(&mut self, open: Open) -> SftpHandle {
        self.next += 1;
        let h = format!("h{}", self.next).into_bytes();
        self.handles.insert(h.clone(), open);
        SftpHandle::from(&h)
    }
}

fn io(e: std::io::Error) -> StatusCode {
    match e.kind() {
        std::io::ErrorKind::NotFound => StatusCode::NoSuchFile,
        std::io::ErrorKind::PermissionDenied => StatusCode::PermissionDenied,
        _ => StatusCode::Failure,
    }
}

impl russh_sftp::server::Handler for Sftp {
    type Error = StatusCode;

    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported
    }

    async fn init(&mut self, _version: u32, _ext: HashMap<String, String>) -> Result<Version, Self::Error> {
        Ok(Version::new())
    }

    async fn realpath(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Name, Self::Error> {
        let real = self.real(&path);
        let rel = real.strip_prefix(&*self.root).unwrap_or(Path::new("")).to_string_lossy().replace('\\', "/");
        Ok(Name { id, files: vec![File::dummy(format!("/{rel}"))] })
    }

    async fn opendir(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Handle, Self::Error> {
        let dir = self.real(&path);
        let mut files = Vec::new();
        for e in std::fs::read_dir(&dir).map_err(io)?.flatten() {
            if let Ok(m) = e.metadata() {
                files.push(File::new(e.file_name().to_string_lossy().to_string(), FileAttributes::from(&m)));
            }
        }
        let handle = self.handle(Open::Dir(Some(files)));
        Ok(Handle { id, handle })
    }

    async fn readdir(&mut self, id: u32, handle: SftpHandle) -> Result<Name, Self::Error> {
        match self.handles.get_mut(handle.as_bytes()) {
            Some(Open::Dir(files)) => match files.take() {
                Some(files) if !files.is_empty() => Ok(Name { id, files }),
                _ => Err(StatusCode::Eof),
            },
            _ => Err(StatusCode::Failure),
        }
    }

    async fn open(&mut self, id: u32, filename: russh_sftp::protocol::SftpString, flags: OpenFlags, _attrs: FileAttributes) -> Result<Handle, Self::Error> {
        let path = self.real(&filename);
        let file = std::fs::OpenOptions::new()
            .read(flags.contains(OpenFlags::READ))
            .write(flags.contains(OpenFlags::WRITE) || flags.contains(OpenFlags::APPEND))
            .append(flags.contains(OpenFlags::APPEND))
            .create(flags.contains(OpenFlags::CREATE))
            .truncate(flags.contains(OpenFlags::TRUNCATE))
            .open(path)
            .map_err(io)?;
        let handle = self.handle(Open::File(file));
        Ok(Handle { id, handle })
    }

    async fn read(&mut self, id: u32, handle: SftpHandle, offset: u64, len: u32) -> Result<Data, Self::Error> {
        use std::io::Seek;
        let Some(Open::File(f)) = self.handles.get_mut(handle.as_bytes()) else { return Err(StatusCode::Failure) };
        f.seek(std::io::SeekFrom::Start(offset)).map_err(io)?;
        let mut buf = vec![0u8; len.min(65536) as usize];
        let n = f.read(&mut buf).map_err(io)?;
        if n == 0 {
            return Err(StatusCode::Eof);
        }
        buf.truncate(n);
        Ok(Data { id, data: buf })
    }

    async fn write(&mut self, id: u32, handle: SftpHandle, offset: u64, data: Vec<u8>) -> Result<Status, Self::Error> {
        use std::io::Seek;
        let Some(Open::File(f)) = self.handles.get_mut(handle.as_bytes()) else { return Err(StatusCode::Failure) };
        f.seek(std::io::SeekFrom::Start(offset)).map_err(io)?;
        f.write_all(&data).map_err(io)?;
        Ok(ok(id))
    }

    async fn close(&mut self, id: u32, handle: SftpHandle) -> Result<Status, Self::Error> {
        self.handles.remove(handle.as_bytes());
        Ok(ok(id))
    }

    async fn stat(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Attrs, Self::Error> {
        let m = std::fs::metadata(self.real(&path)).map_err(io)?;
        Ok(Attrs { id, attrs: FileAttributes::from(&m) })
    }

    async fn lstat(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Attrs, Self::Error> {
        self.stat(id, path).await
    }

    async fn fstat(&mut self, id: u32, handle: SftpHandle) -> Result<Attrs, Self::Error> {
        let Some(Open::File(f)) = self.handles.get(handle.as_bytes()) else { return Err(StatusCode::Failure) };
        Ok(Attrs { id, attrs: FileAttributes::from(&f.metadata().map_err(io)?) })
    }

    async fn setstat(&mut self, id: u32, _path: russh_sftp::protocol::SftpString, _attrs: FileAttributes) -> Result<Status, Self::Error> {
        Ok(ok(id))
    }

    async fn fsetstat(&mut self, id: u32, _handle: SftpHandle, _attrs: FileAttributes) -> Result<Status, Self::Error> {
        Ok(ok(id))
    }

    async fn remove(&mut self, id: u32, filename: russh_sftp::protocol::SftpString) -> Result<Status, Self::Error> {
        std::fs::remove_file(self.real(&filename)).map_err(io)?;
        Ok(ok(id))
    }

    async fn mkdir(&mut self, id: u32, path: russh_sftp::protocol::SftpString, _attrs: FileAttributes) -> Result<Status, Self::Error> {
        std::fs::create_dir(self.real(&path)).map_err(io)?;
        Ok(ok(id))
    }

    async fn rmdir(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Status, Self::Error> {
        std::fs::remove_dir(self.real(&path)).map_err(io)?;
        Ok(ok(id))
    }

    async fn rename(&mut self, id: u32, old: russh_sftp::protocol::SftpString, new: russh_sftp::protocol::SftpString) -> Result<Status, Self::Error> {
        let to = self.real(&new);
        if to.exists() {
            return Err(StatusCode::Failure); // SFTP v3: rename does not overwrite
        }
        std::fs::rename(self.real(&old), to).map_err(io)?;
        Ok(ok(id))
    }
}

/// Starts the SSH server on 127.0.0.1 (port 0 = any); returns the port. Runs on the current tokio runtime.
pub async fn start_ssh(root: PathBuf, port: u16) -> u16 {
    let key = russh::keys::decode_secret_key(HOST_KEY, None).expect("host key");
    let config = Arc::new(russh::server::Config { keys: vec![key], auth_rejection_time: std::time::Duration::from_millis(50), auth_rejection_time_initial: Some(std::time::Duration::from_millis(0)), ..Default::default() });
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await.expect("bind ssh");
    let port = listener.local_addr().expect("addr").port();
    let mut server = SshServer { root: Arc::new(root) };
    tokio::spawn(async move {
        let _ = server.run_on_socket(config, &listener).await;
    });
    port
}

// ───────────────────────── FTP (enough for a client: login, PWD/CWD, PASV/EPSV, MLSD/LIST, RETR/STOR, SIZE/MDTM,
// DELE/MKD/RMD/RNFR/RNTO)

pub fn start_ftp(root: PathBuf, port: u16) -> u16 {
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("bind ftp");
    let port = listener.local_addr().expect("addr").port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let root = root.clone();
            std::thread::spawn(move || {
                let _ = ftp_session(stream, root);
            });
        }
    });
    port
}

fn ftp_session(stream: TcpStream, root: PathBuf) -> std::io::Result<()> {
    let mut out = stream.try_clone()?;
    let mut reader = BufReader::new(stream);
    let send = |out: &mut TcpStream, s: &str| out.write_all(format!("{s}\r\n").as_bytes());
    send(&mut out, "220 MySourceEditor test FTP")?;
    let mut cwd = String::from("/");
    let mut user = String::new();
    let mut logged = false;
    let mut pasv: Option<TcpListener> = None;
    let mut rename_from: Option<PathBuf> = None;
    let real = |cwd: &str, p: &str| -> PathBuf {
        let full = if p.starts_with('/') { p.to_string() } else { format!("{}/{}", cwd.trim_end_matches('/'), p) };
        let mut out = root.clone();
        for part in full.split('/') {
            match part {
                "" | "." => {}
                ".." => {
                    if out != root {
                        out.pop();
                    }
                }
                x => out.push(x),
            }
        }
        out
    };
    let accept = |pasv: &mut Option<TcpListener>| -> Option<TcpStream> { pasv.take().and_then(|l| l.accept().ok()).map(|(s, _)| s) };
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            return Ok(());
        }
        let line = line.trim_end();
        let (cmd, arg) = match line.split_once(' ') {
            Some((c, a)) => (c.to_uppercase(), a.to_string()),
            None => (line.to_uppercase(), String::new()),
        };
        if !logged && !matches!(cmd.as_str(), "USER" | "PASS" | "QUIT" | "FEAT" | "SYST" | "AUTH") {
            send(&mut out, "530 Please login")?;
            continue;
        }
        match cmd.as_str() {
            "USER" => {
                user = arg;
                send(&mut out, "331 Password required")?;
            }
            "PASS" => {
                if user == USER && arg == PASSWORD {
                    logged = true;
                    send(&mut out, "230 Logged in")?;
                } else {
                    send(&mut out, "530 Login incorrect")?;
                }
            }
            "AUTH" => send(&mut out, "502 TLS not available")?,
            "SYST" => send(&mut out, "215 UNIX Type: L8")?,
            "FEAT" => send(&mut out, "211-Features:\r\n MLSD\r\n SIZE\r\n MDTM\r\n EPSV\r\n UTF8\r\n211 End")?,
            "OPTS" => send(&mut out, "200 OK")?,
            "NOOP" => send(&mut out, "200 OK")?,
            "TYPE" => send(&mut out, "200 Type set")?,
            "PWD" | "XPWD" => send(&mut out, &format!("257 \"{cwd}\" is the current directory"))?,
            "CWD" => {
                let p = real(&cwd, &arg);
                if p.is_dir() {
                    let rel = p.strip_prefix(&root).unwrap_or(Path::new("")).to_string_lossy().replace('\\', "/");
                    cwd = format!("/{rel}");
                    send(&mut out, "250 OK")?;
                } else {
                    send(&mut out, "550 No such directory")?;
                }
            }
            "CDUP" => {
                cwd = cwd.trim_end_matches('/').rsplit_once('/').map(|(a, _)| if a.is_empty() { "/".to_string() } else { a.to_string() }).unwrap_or("/".into());
                send(&mut out, "250 OK")?;
            }
            "PASV" => {
                let l = TcpListener::bind("127.0.0.1:0")?;
                let p = l.local_addr()?.port();
                pasv = Some(l);
                send(&mut out, &format!("227 Entering Passive Mode (127,0,0,1,{},{})", p >> 8, p & 255))?;
            }
            "EPSV" => {
                let l = TcpListener::bind("127.0.0.1:0")?;
                let p = l.local_addr()?.port();
                pasv = Some(l);
                send(&mut out, &format!("229 Entering Extended Passive Mode (|||{p}|)"))?;
            }
            "MLSD" | "LIST" | "NLST" => {
                let dir = real(&cwd, if arg.starts_with('-') { "" } else { &arg });
                let Ok(entries) = std::fs::read_dir(&dir) else {
                    send(&mut out, "550 No such directory")?;
                    continue;
                };
                send(&mut out, "150 Here comes the listing")?;
                let mut text = String::new();
                for e in entries.flatten() {
                    let m = e.metadata()?;
                    let name = e.file_name().to_string_lossy().to_string();
                    let secs = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
                    if cmd == "MLSD" {
                        let ts = jiff_like(secs);
                        text.push_str(&format!("type={};size={};modify={ts}; {name}\r\n", if m.is_dir() { "dir" } else { "file" }, m.len()));
                    } else if cmd == "NLST" {
                        text.push_str(&format!("{name}\r\n"));
                    } else {
                        text.push_str(&format!("{}rw-r--r-- 1 test test {} Jan 01 2024 {name}\r\n", if m.is_dir() { 'd' } else { '-' }, m.len()));
                    }
                }
                if let Some(mut data) = accept(&mut pasv) {
                    data.write_all(text.as_bytes())?;
                }
                send(&mut out, "226 Done")?;
            }
            "RETR" => match std::fs::read(real(&cwd, &arg)) {
                Ok(bytes) => {
                    send(&mut out, "150 Opening data connection")?;
                    if let Some(mut data) = accept(&mut pasv) {
                        data.write_all(&bytes)?;
                    }
                    send(&mut out, "226 Done")?;
                }
                Err(_) => send(&mut out, "550 No such file")?,
            },
            "STOR" => {
                send(&mut out, "150 Ready")?;
                let mut bytes = Vec::new();
                if let Some(mut data) = accept(&mut pasv) {
                    data.read_to_end(&mut bytes)?;
                }
                match std::fs::write(real(&cwd, &arg), bytes) {
                    Ok(_) => send(&mut out, "226 Stored")?,
                    Err(_) => send(&mut out, "550 Cannot store")?,
                }
            }
            "SIZE" => match std::fs::metadata(real(&cwd, &arg)) {
                Ok(m) if m.is_file() => send(&mut out, &format!("213 {}", m.len()))?,
                _ => send(&mut out, "550 No such file")?,
            },
            "MDTM" => match std::fs::metadata(real(&cwd, &arg)) {
                Ok(m) => {
                    let secs = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
                    send(&mut out, &format!("213 {}", jiff_like(secs)))?
                }
                _ => send(&mut out, "550 No such file")?,
            },
            "DELE" => match std::fs::remove_file(real(&cwd, &arg)) {
                Ok(_) => send(&mut out, "250 Deleted")?,
                Err(_) => send(&mut out, "550 Cannot delete")?,
            },
            "MKD" => match std::fs::create_dir(real(&cwd, &arg)) {
                Ok(_) => send(&mut out, &format!("257 \"{arg}\" created"))?,
                Err(_) => send(&mut out, "550 Cannot create")?,
            },
            "RMD" => match std::fs::remove_dir(real(&cwd, &arg)) {
                Ok(_) => send(&mut out, "250 Removed")?,
                Err(_) => send(&mut out, "550 Cannot remove")?,
            },
            "RNFR" => {
                rename_from = Some(real(&cwd, &arg));
                send(&mut out, "350 Ready for RNTO")?;
            }
            "RNTO" => match rename_from.take().map(|from| std::fs::rename(from, real(&cwd, &arg))) {
                Some(Ok(_)) => send(&mut out, "250 Renamed")?,
                _ => send(&mut out, "550 Cannot rename")?,
            },
            "QUIT" => {
                send(&mut out, "221 Bye")?;
                return Ok(());
            }
            _ => send(&mut out, "502 Not implemented")?,
        }
    }
}

/// YYYYMMDDHHMMSS (UTC) from Unix seconds.
fn jiff_like(secs: u64) -> String {
    let days = (secs / 86400) as i64;
    let rem = secs % 86400;
    // civil from days (Howard Hinnant)
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}{m:02}{d:02}{:02}{:02}{:02}", rem / 3600, rem % 3600 / 60, rem % 60)
}

// ───────────────────────── Telnet: negotiates (WILL ECHO, DO NAWS), then echoes lines with a prompt

pub fn start_telnet(port: u16) -> u16 {
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("bind telnet");
    let port = listener.local_addr().expect("addr").port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || {
                let mut s = stream;
                let _ = s.write_all(&[255, 251, 1, 255, 253, 31]);
                let _ = s.write_all("Telnet test 한글\r\n> ".as_bytes());
                let mut buf = [0u8; 1024];
                let mut line = Vec::new();
                let mut parser = super::Telnet::default();
                while let Ok(n) = s.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    let (data, _) = parser.feed(&buf[..n]);
                    for &b in &data {
                        if b == b'\r' || b == b'\n' {
                            if line.is_empty() && b == b'\n' {
                                continue;
                            }
                            let text = String::from_utf8_lossy(&line).to_string();
                            line.clear();
                            let _ = s.write_all(format!("\r\nyou said: {text}\r\n> ").as_bytes());
                        } else {
                            line.push(b);
                        }
                    }
                }
            });
        }
    });
    port
}
