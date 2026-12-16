//! An SSH connection: a shell for the terminal, and X programs whose windows come here through it.
use russh::client::{self, AuthResult, KeyboardInteractiveAuthResponse as Ask};
use russh::keys::ssh_key::{HashAlg, PublicKey};
use russh::keys::{agent::client::AgentClient, known_hosts, load_secret_key, PrivateKeyWithHashAlg};
use russh::{Channel, ChannelMsg, ChannelWriteHalf, Disconnect};
use std::collections::VecDeque;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc as std_mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::runtime::Handle as Rt;
use tokio::sync::mpsc;

const KEY_NAME: &[u8] = b"MIT-MAGIC-COOKIE-1";

#[derive(Clone, Debug, PartialEq)]
pub struct Target {
    pub host: String,
    pub port: u16,
    pub user: String,
}

#[derive(Clone, Default)]
pub struct Auth {
    pub password: Option<String>,
    /// Only this key file; without it the usual ones of `~/.ssh` are tried.
    pub key: Option<PathBuf>,
    pub passphrase: Option<String>,
    /// Ask the SSH agent and the usual key files.
    pub usual: bool,
}

/// Why there is no connection.
#[derive(Debug, Clone, PartialEq)]
pub enum Refused {
    /// Never met: the user compares the fingerprint and says yes.
    NewHost { fingerprint: String },
    /// Another key than the one known: someone may be in between.
    ChangedHost { fingerprint: String },
    NeedPassword,
    WrongPassword,
    NeedPassphrase,
    BadKey,
    Unreachable(String),
    Failed(String),
}

/// Where the X server of this program is now; None while it is stopped.
pub type XServer = Arc<dyn Fn() -> Option<(u16, Option<Vec<u8>>)> + Send + Sync>;

/// What a program started on the other system does.
#[derive(Debug, Clone, PartialEq)]
pub enum Notice {
    Output(String),
    /// Its end; None when the connection broke.
    Ended(Option<u32>),
    /// The other system does not let X programs through.
    NoX,
}

struct Guard {
    host: String,
    port: u16,
    accept: Option<String>,
    known: Vec<PathBuf>,
    verdict: Arc<Mutex<Option<Refused>>>,
    doors: Doors,
}

/// The X servers here and, for each, the key given to the other system instead of the server's own.
/// The first is the usual one; a whole desktop has one of its own.
type Doors = Arc<Mutex<Vec<([u8; 16], XServer)>>>;

fn new_key() -> Result<[u8; 16], Refused> {
    let mut k = [0u8; 16];
    getrandom::fill(&mut k).map_err(|e| Refused::Failed(e.to_string()))?;
    Ok(k)
}
fn hex(k: &[u8]) -> String {
    k.iter().map(|b| format!("{b:02x}")).collect()
}

impl client::Handler for Guard {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &russh::keys::PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let key: &PublicKey = match key {
            russh::keys::PublicKeyOrCertificate::PublicKey { key, .. } => key,
            _ => return Ok(false),
        };
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        for file in self.known.iter().filter(|f| f.exists()) {
            match known_hosts::check_known_hosts_path(&self.host, self.port, key, file) {
                Ok(true) => return Ok(true),
                Err(russh::keys::Error::KeyChanged { .. }) => {
                    *self.verdict.lock().unwrap() = Some(Refused::ChangedHost { fingerprint });
                    return Ok(false);
                }
                _ => {}
            }
        }
        if self.accept.as_deref() == Some(&fingerprint) {
            if let Some(own) = self.known.first() {
                let _ = known_hosts::learn_known_hosts_path(&self.host, self.port, key, own);
            }
            return Ok(true);
        }
        *self.verdict.lock().unwrap() = Some(Refused::NewHost { fingerprint });
        Ok(false)
    }

    async fn server_channel_open_x11(
        &mut self,
        channel: Channel<client::Msg>,
        _: &str,
        _: u32,
        reply: client::ChannelOpenHandle,
        _: &mut client::Session,
    ) -> Result<(), Self::Error> {
        // Not accepted when the server is stopped: `reply` refuses by itself.
        let doors: Vec<_> = self.doors.lock().unwrap().iter().filter_map(|(key, x)| Some((*key, x()?))).collect();
        if !doors.is_empty() {
            reply.accept().await;
            tokio::spawn(async move {
                let _ = x_program(channel, doors).await;
            });
        }
        Ok(())
    }
}

type Door = ([u8; 16], (u16, Option<Vec<u8>>));

/// Joins a program of the other system with the X server here whose stand-in key it shows; that key is
/// replaced by the server's own.
async fn x_program(channel: Channel<client::Msg>, doors: Vec<Door>) -> std::io::Result<()> {
    let mut far = channel.into_stream();
    let (port, first) = tokio::time::timeout(Duration::from_secs(20), greeting(&mut far, &doors)).await??;
    let mut near = tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port)).await?;
    near.set_nodelay(true)?;
    near.write_all(&first).await?;
    tokio::io::copy_bidirectional_with_sizes(&mut far, &mut near, 1 << 16, 1 << 16).await?;
    Ok(())
}

async fn greeting(far: &mut (impl AsyncRead + Unpin), doors: &[Door]) -> std::io::Result<(u16, Vec<u8>)> {
    let mut got = Vec::new();
    loop {
        if far.read_buf(&mut got).await? == 0 {
            return Err(std::io::ErrorKind::UnexpectedEof.into());
        }
        let mut no = None;
        for (stand_in, (port, key)) in doors {
            match admit(&got, stand_in, key.as_deref()) {
                Ok(Some(first)) => return Ok((*port, first)),
                Ok(None) => no = None,
                Err(e) => no = Some(e),
            }
        }
        if let Some(e) = no {
            return Err(e);
        }
    }
}

/// The first bytes of an X program, with the key it shows (`stand_in`) replaced by the server's own.
/// None while its greeting is not complete; an error when it shows another key.
pub(crate) fn admit(got: &[u8], stand_in: &[u8], key: Option<&[u8]>) -> std::io::Result<Option<Vec<u8>>> {
    let bad = || std::io::Error::from(std::io::ErrorKind::PermissionDenied);
    let Some(head) = got.get(..12) else { return Ok(None) };
    let big = match head[0] {
        b'B' => true,
        b'l' => false,
        _ => return Err(bad()),
    };
    let get = |at: usize| if big { u16::from_be_bytes([head[at], head[at + 1]]) } else { u16::from_le_bytes([head[at], head[at + 1]]) } as usize;
    let (n, d) = (get(6), get(8));
    let (data_at, end) = (12 + n.next_multiple_of(4), 12 + n.next_multiple_of(4) + d.next_multiple_of(4));
    if got.len() < end {
        return Ok(None);
    }
    if &got[12..12 + n] != KEY_NAME || &got[data_at..data_at + d] != stand_in {
        return Err(bad());
    }
    let (name, data) = match key {
        Some(k) => (KEY_NAME, k),
        None => (&[][..], &[][..]),
    };
    let put = |v: usize| if big { (v as u16).to_be_bytes() } else { (v as u16).to_le_bytes() };
    let mut out = head.to_vec();
    out[6..8].copy_from_slice(&put(name.len()));
    out[8..10].copy_from_slice(&put(data.len()));
    for part in [name, data] {
        out.extend(part);
        out.resize(out.len().next_multiple_of(4), 0);
    }
    out.extend(&got[end..]);
    Ok(Some(out))
}

pub struct Ssh {
    pub target: Target,
    rt: Rt,
    handle: Arc<client::Handle<Guard>>,
    stand_in: String,
    doors: Doors,
}

impl Ssh {
    /// Connects and logs in. `known[0]` is the program's own list of known systems (new ones are added
    /// there); the others are only read.
    pub fn connect(rt: &Rt, target: Target, auth: Auth, accept: Option<String>, known: Vec<PathBuf>, x: XServer) -> Result<Ssh, Refused> {
        rt.block_on(Self::log_in(rt.clone(), target, auth, accept, known, x))
    }

    async fn log_in(rt: Rt, target: Target, auth: Auth, accept: Option<String>, known: Vec<PathBuf>, x: XServer) -> Result<Ssh, Refused> {
        let stand_in = new_key()?;
        let doors: Doors = Arc::new(Mutex::new(vec![(stand_in, x)]));
        let verdict = Arc::new(Mutex::new(None));
        let guard = Guard { host: target.host.clone(), port: target.port, accept, known, verdict: verdict.clone(), doors: doors.clone() };
        let sock = tokio::time::timeout(Duration::from_secs(10), tokio::net::TcpStream::connect((target.host.as_str(), target.port)))
            .await
            .map_err(|_| Refused::Unreachable("timeout".into()))?
            .map_err(|e| Refused::Unreachable(e.to_string()))?;
        let config = client::Config { keepalive_interval: Some(Duration::from_secs(30)), nodelay: true, ..Default::default() };
        let _ = sock.set_nodelay(true);
        let joined = tokio::time::timeout(Duration::from_secs(20), client::connect_stream(Arc::new(config), sock, guard)).await;
        let mut handle = match joined {
            Ok(Ok(h)) => h,
            Ok(Err(e)) => return Err(verdict.lock().unwrap().take().unwrap_or_else(|| Refused::Failed(e.to_string()))),
            Err(_) => return Err(Refused::Unreachable("timeout".into())),
        };
        sign_in(&mut handle, &target.user, &auth).await?;
        Ok(Ssh { target, rt, handle: Arc::new(handle), stand_in: hex(&stand_in), doors })
    }

    pub fn is_closed(&self) -> bool {
        self.handle.is_closed()
    }

    pub fn close(&self) {
        let h = self.handle.clone();
        self.rt.spawn(async move {
            let _ = h.disconnect(Disconnect::ByApplication, "", "en").await;
        });
    }

    /// A login shell: the ends the terminal reads and writes, and the size it tells.
    #[allow(clippy::type_complexity)]
    pub fn shell(&self, size: (u16, u16)) -> Result<(Box<dyn Read + Send>, Box<dyn Write + Send>, Box<dyn FnMut(u16, u16) + Send>), Refused> {
        let channel = self.rt.block_on(async {
            let c = self.handle.channel_open_session().await?;
            c.request_x11(false, false, "MIT-MAGIC-COOKIE-1", self.stand_in.clone(), 0).await?;
            c.request_pty(true, "xterm-256color", size.0 as u32, size.1 as u32, 0, 0, &[]).await?;
            c.request_shell(true).await?;
            Ok::<_, russh::Error>(c)
        });
        let (mut from, to) = channel.map_err(|e| Refused::Failed(e.to_string()))?.split();
        let (tx, rx) = std_mpsc::sync_channel::<Vec<u8>>(64);
        self.rt.spawn(async move {
            while let Some(m) = from.wait().await {
                let data = match m {
                    ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => data.to_vec(),
                    ChannelMsg::Close | ChannelMsg::ExitStatus { .. } => break,
                    _ => continue,
                };
                // Waiting here holds the other system back when the terminal is behind.
                let tx = tx.clone();
                if !tokio::task::spawn_blocking(move || tx.send(data).is_ok()).await.unwrap_or(false) {
                    break;
                }
            }
        });
        let (ask, mut asks) = mpsc::unbounded_channel::<Order>();
        let handle = self.handle.clone();
        self.rt.spawn(async move {
            while let Some(o) = asks.recv().await {
                let ok = match o {
                    Order::Data(d) => to.data_bytes(d).await,
                    Order::Size(c, r) => to.window_change(c as u32, r as u32, 0, 0).await,
                };
                if ok.is_err() {
                    break;
                }
            }
            let _ = to.close().await;
            drop(handle);
        });
        Ok((Box::new(Near { rx, left: VecDeque::new() }), Box::new(Far(ask.clone())), Box::new(move |c, r| drop(ask.send(Order::Size(c, r))))))
    }

    /// Runs a command whose windows open here. `tell` hears what it writes and how it ends.
    pub fn run(&self, command: &str, tell: impl Fn(Notice) + Send + 'static) {
        self.start(command, self.stand_in.clone(), tell);
    }

    /// The same with an X server of its own for this command (a whole desktop in one window).
    pub fn run_on(&self, x: XServer, command: &str, tell: impl Fn(Notice) + Send + 'static) -> Result<(), Refused> {
        let key = new_key()?;
        let doors = self.doors.clone();
        doors.lock().unwrap().push((key, x));
        self.start(command, hex(&key), move |n| {
            if matches!(n, Notice::Ended(_)) {
                doors.lock().unwrap().retain(|d| d.0 != key);
            }
            tell(n);
        });
        Ok(())
    }

    fn start(&self, command: &str, stand_in: String, tell: impl Fn(Notice) + Send + 'static) {
        let (handle, command) = (self.handle.clone(), command.to_string());
        self.rt.spawn(async move {
            let started = async {
                let c = handle.channel_open_session().await?;
                c.request_x11(true, false, "MIT-MAGIC-COOKIE-1", stand_in, 0).await?;
                c.exec(true, command).await?;
                Ok::<_, russh::Error>(c)
            };
            let Ok(mut c) = started.await else { return tell(Notice::Ended(None)) };
            let (mut code, mut first) = (None, true);
            while let Some(m) = c.wait().await {
                match m {
                    // Two answers come: one for X, one for the command.
                    ChannelMsg::Failure if first => {
                        first = false;
                        tell(Notice::NoX);
                    }
                    ChannelMsg::Success => first = false,
                    ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                        let s = String::from_utf8_lossy(&data);
                        s.lines().map(str::trim_end).filter(|l| !l.is_empty()).for_each(|l| tell(Notice::Output(l.into())));
                    }
                    ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                    ChannelMsg::ExitSignal { .. } => code = Some(255),
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
            tell(Notice::Ended(code));
        });
    }

    /// What a short command writes.
    pub fn output(&self, command: &str) -> Option<String> {
        self.rt.block_on(async {
            let mut c = self.handle.channel_open_session().await.ok()?;
            c.exec(false, command).await.ok()?;
            let mut all = Vec::new();
            let read = async {
                while let Some(m) = c.wait().await {
                    match m {
                        ChannelMsg::Data { data } => all.extend_from_slice(&data),
                        ChannelMsg::Close => break,
                        _ => {}
                    }
                }
            };
            tokio::time::timeout(Duration::from_secs(15), read).await.ok()?;
            Some(String::from_utf8_lossy(&all).into_owned())
        })
    }

    /// Which of these programs the other system has.
    pub fn has(&self, programs: &[&str]) -> Vec<String> {
        let ask = programs.iter().map(|p| format!("command -v {p} >/dev/null 2>&1 && echo {p}; ")).collect::<String>();
        let got = self.output(&format!("sh -c '{ask}true'")).unwrap_or_default();
        programs.iter().filter(|p| got.lines().any(|l| l.trim() == **p)).map(|p| p.to_string()).collect()
    }
}

enum Order {
    Data(Vec<u8>),
    Size(u16, u16),
}

struct Near {
    rx: std_mpsc::Receiver<Vec<u8>>,
    left: VecDeque<u8>,
}
impl Read for Near {
    fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> {
        if self.left.is_empty() {
            match self.rx.recv() {
                Ok(d) => self.left = d.into(),
                Err(_) => return Ok(0),
            }
        }
        self.left.read(b)
    }
}

struct Far(mpsc::UnboundedSender<Order>);
impl Write for Far {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.send(Order::Data(b.to_vec())).map_err(|_| std::io::ErrorKind::BrokenPipe)?;
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

// The halves of a channel may be used from any thread.
const _: fn() = || {
    fn send<T: Send>() {}
    send::<ChannelWriteHalf<client::Msg>>();
};

async fn sign_in(h: &mut client::Handle<Guard>, user: &str, auth: &Auth) -> Result<(), Refused> {
    let failed = |e: russh::Error| Refused::Failed(e.to_string());
    let methods = match h.authenticate_none(user).await.map_err(failed)? {
        AuthResult::Success => return Ok(()),
        AuthResult::Failure { remaining_methods, .. } => remaining_methods,
    };
    let can = |m: russh::MethodKind| methods.contains(&m);
    let hash = h.best_supported_rsa_hash().await.ok().flatten().flatten();
    if can(russh::MethodKind::PublicKey) {
        if let Some(file) = &auth.key {
            let key = match load_secret_key(file, auth.passphrase.as_deref()) {
                Ok(k) => k,
                Err(russh::keys::Error::KeyIsEncrypted) => return Err(Refused::NeedPassphrase),
                Err(_) if auth.passphrase.is_some() => return Err(Refused::NeedPassphrase),
                Err(_) => return Err(Refused::BadKey),
            };
            let r = h.authenticate_publickey(user, PrivateKeyWithHashAlg::new(Arc::new(key), hash)).await.map_err(failed)?;
            if r.success() {
                return Ok(());
            }
        }
        if auth.usual && (by_agent(h, user, hash).await || by_files(h, user, hash).await) {
            return Ok(());
        }
    }
    let Some(password) = &auth.password else {
        return Err(Refused::NeedPassword);
    };
    if can(russh::MethodKind::Password) && h.authenticate_password(user, password).await.map_err(failed)?.success() {
        return Ok(());
    }
    if can(russh::MethodKind::KeyboardInteractive) {
        let mut a = h.authenticate_keyboard_interactive_start(user, None).await.map_err(failed)?;
        for _ in 0..5 {
            match a {
                Ask::Success => return Ok(()),
                Ask::Failure { .. } => break,
                Ask::InfoRequest { prompts, .. } => {
                    let answers = prompts.iter().map(|_| password.clone()).collect();
                    a = h.authenticate_keyboard_interactive_respond(answers).await.map_err(failed)?;
                }
            }
        }
    }
    Err(Refused::WrongPassword)
}

/// The keys of the running SSH agent.
async fn by_agent(h: &mut client::Handle<Guard>, user: &str, hash: Option<HashAlg>) -> bool {
    #[cfg(windows)]
    let agent = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await;
    #[cfg(unix)]
    let agent = AgentClient::connect_env().await;
    let Ok(mut agent) = agent else { return false };
    // A server gives up after a few keys.
    for id in agent.request_identities().await.unwrap_or_default().into_iter().take(4) {
        let key = id.public_key().into_owned();
        let hash = if key.algorithm().is_rsa() { hash } else { None };
        if matches!(h.authenticate_publickey_with(user, key, hash, &mut agent).await, Ok(r) if r.success()) {
            return true;
        }
    }
    false
}

/// The usual key files without a passphrase.
async fn by_files(h: &mut client::Handle<Guard>, user: &str, hash: Option<HashAlg>) -> bool {
    let Some(dir) = dirs::home_dir().map(|d| d.join(".ssh")) else { return false };
    for name in ["id_ed25519", "id_ecdsa", "id_rsa"] {
        let Ok(key) = load_secret_key(Path::new(&dir).join(name), None) else { continue };
        if matches!(h.authenticate_publickey(user, PrivateKeyWithHashAlg::new(Arc::new(key), hash)).await, Ok(r) if r.success()) {
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh::keys::{Algorithm, PrivateKey};
    use russh::server::{self, Server as _};
    use russh::ChannelId;

    /// An SSH server that knows one user and, for the command "draw", opens an X program of its own.
    #[derive(Clone, Default)]
    struct Far2 {
        cookie: Option<String>,
        size: Arc<Mutex<(u32, u32)>>,
    }
    impl server::Server for Far2 {
        type Handler = Far2;
        fn new_client(&mut self, _: Option<std::net::SocketAddr>) -> Far2 {
            self.clone()
        }
    }
    impl server::Handler for Far2 {
        type Error = russh::Error;
        async fn auth_password(&mut self, user: &str, password: &str) -> Result<server::Auth, Self::Error> {
            Ok(if (user, password) == ("kim", "secret") { server::Auth::Accept } else { server::Auth::reject() })
        }
        async fn channel_open_session(&mut self, _: Channel<server::Msg>, reply: server::ChannelOpenHandle, _: &mut server::Session) -> Result<(), Self::Error> {
            reply.accept().await;
            Ok(())
        }
        async fn x11_request(&mut self, c: ChannelId, _: bool, _: &str, cookie: &str, _: u32, s: &mut server::Session) -> Result<(), Self::Error> {
            self.cookie = Some(cookie.into());
            s.channel_success(c)
        }
        async fn pty_request(&mut self, c: ChannelId, _: &str, w: u32, h: u32, _: u32, _: u32, _: &[(russh::Pty, u32)], s: &mut server::Session) -> Result<(), Self::Error> {
            *self.size.lock().unwrap() = (w, h);
            s.channel_success(c)
        }
        async fn window_change_request(&mut self, _: ChannelId, w: u32, h: u32, _: u32, _: u32, _: &mut server::Session) -> Result<(), Self::Error> {
            *self.size.lock().unwrap() = (w, h);
            Ok(())
        }
        async fn shell_request(&mut self, c: ChannelId, s: &mut server::Session) -> Result<(), Self::Error> {
            s.channel_success(c)?;
            s.data(c, &b"$ "[..])
        }
        async fn data(&mut self, c: ChannelId, d: &[u8], s: &mut server::Session) -> Result<(), Self::Error> {
            if d == b"\x04" {
                return s.close(c);
            }
            s.data(c, d.to_vec())
        }
        async fn exec_request(&mut self, c: ChannelId, command: &[u8], s: &mut server::Session) -> Result<(), Self::Error> {
            s.channel_success(c)?;
            let (h, cookie) = (s.handle(), self.cookie.clone());
            let command = String::from_utf8_lossy(command).into_owned();
            tokio::spawn(async move {
                if command == "draw" || command == "steal" {
                    let x = h.channel_open_x11("127.0.0.1", 5000).await.unwrap();
                    let hex = cookie.unwrap();
                    let mut key: Vec<u8> = (0..16).map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap()).collect();
                    if command == "steal" {
                        key[0] ^= 1;
                    }
                    let mut m = vec![b'l', 0, 11, 0, 0, 0, 18, 0, 16, 0, 0, 0];
                    m.extend(KEY_NAME);
                    m.extend([0, 0]);
                    m.extend(key);
                    m.extend(b"next");
                    let mut x = x.into_stream();
                    x.write_all(&m).await.unwrap();
                    let mut back = [0u8; 5];
                    let got = x.read_exact(&mut back).await.is_ok();
                    let _ = h.data(c, if got { back.to_vec() } else { b"refused".to_vec() }).await;
                } else if command.starts_with("sh -c") {
                    let _ = h.data(c, "xterm\nxclock\n").await;
                }
                let _ = h.exit_status_request(c, 7).await;
                let _ = h.close(c).await;
            });
            Ok(())
        }
    }

    #[test]
    fn the_whole_way() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let far = Far2::default();
        let key = PrivateKey::random(&mut russh::keys::key::safe_rng(), Algorithm::Ed25519).unwrap();
        let print = key.public_key().fingerprint(HashAlg::Sha256).to_string();
        let port = rt.block_on(async {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = l.local_addr().unwrap().port();
            let config = Arc::new(server::Config { keys: vec![key], auth_rejection_time: Duration::ZERO, ..Default::default() });
            let mut f = far.clone();
            tokio::spawn(async move { f.run_on_socket(config, &l).await });
            port
        });
        // An X server that answers what it was given with the last four letters and one more.
        let xs = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let xport = xs.local_addr().unwrap().port();
        let (seen_tx, seen) = std_mpsc::channel();
        std::thread::spawn(move || {
            for mut s in xs.incoming().flatten() {
                let mut b = vec![0u8; 12 + 20 + 16 + 4];
                if s.read_exact(&mut b).is_ok() {
                    seen_tx.send(b.clone()).unwrap();
                    let _ = s.write_all(&[&b[48..], b"!"].concat());
                }
            }
        });
        let dir = std::env::temp_dir().join(format!("myx-known-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let own = dir.join("known_hosts");
        let real = vec![9u8; 16];
        let x: XServer = Arc::new(move || Some((xport, Some(vec![9u8; 16]))));
        let go = |password: Option<&str>, accept: Option<String>| {
            let t = Target { host: "127.0.0.1".into(), port, user: "kim".into() };
            Ssh::connect(rt.handle(), t, Auth { password: password.map(Into::into), ..Default::default() }, accept, vec![own.clone()], x.clone())
        };
        assert_eq!(go(Some("secret"), None).err(), Some(Refused::NewHost { fingerprint: print.clone() }));
        assert_eq!(go(Some("wrong"), Some(print.clone())).err(), Some(Refused::WrongPassword));
        // Now it is known.
        assert_eq!(go(None, None).err(), Some(Refused::NeedPassword));
        let s = go(Some("secret"), None).unwrap_or_else(|e| panic!("{e:?}"));

        assert_eq!(s.has(&["xterm", "gedit", "xclock"]), ["xterm", "xclock"]);
        let run = |command: &str| {
            let (tx, rx) = std_mpsc::channel();
            s.run(command, move |n| drop(tx.send(n)));
            rx.iter().collect::<Vec<_>>()
        };
        assert_eq!(run("draw"), [Notice::Output("next!".into()), Notice::Ended(Some(7))]);
        let b = seen.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(&b[32..48], &real[..], "the server's own key is shown to it, the stand-in never");
        // A desktop has a server of its own: the same command shows that one its key.
        let (tx, rx) = std_mpsc::channel();
        s.run_on(Arc::new(move || Some((xport, Some(vec![8u8; 16])))), "draw", move |n| drop(tx.send(n))).unwrap();
        assert_eq!(rx.iter().last(), Some(Notice::Ended(Some(7))));
        assert_eq!(&seen.recv_timeout(Duration::from_secs(5)).unwrap()[32..48], &[8u8; 16]);
        assert_eq!(run("steal"), [Notice::Output("refused".into()), Notice::Ended(Some(7))]);
        assert!(seen.try_recv().is_err(), "a wrong key does not reach the server");

        let (mut r, mut w, mut size) = s.shell((90, 28)).unwrap();
        let mut b = [0u8; 64];
        assert_eq!(r.read(&mut b).unwrap(), 2);
        assert_eq!(*far.size.lock().unwrap(), (90, 28));
        size(100, 30);
        w.write_all(b"hello").unwrap();
        assert_eq!(r.read(&mut b).unwrap(), 5);
        assert_eq!(*far.size.lock().unwrap(), (100, 30));
        w.write_all(b"\x04").unwrap();
        assert_eq!(r.read(&mut b).unwrap(), 0, "the shell's end ends the terminal");

        // Another system under the same name is refused, also when the user would say yes.
        let text = std::fs::read_to_string(&own).unwrap();
        let other = PrivateKey::random(&mut russh::keys::key::safe_rng(), Algorithm::Ed25519).unwrap();
        std::fs::write(&own, format!("{} {}\n", text.split_whitespace().next().unwrap(), other.public_key().to_openssh().unwrap())).unwrap();
        assert_eq!(go(Some("secret"), Some(print.clone())).err(), Some(Refused::ChangedHost { fingerprint: print }));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
