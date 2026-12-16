//! The Linux systems inside this computer (WSL): their X programs come here through the pipes of one
//! `wsl.exe`, so neither the network between the two nor a firewall has to be set up.
use crate::ssh::{admit, Notice, Refused, XServer};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpStream};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};

/// Runs inside Linux: takes X programs on a loopback port and passes their bytes on, numbered.
/// Each piece is: number, length (0 ends the connection), bytes.
const INSIDE: &str = r#"
import os,sys,socket,struct,threading,queue,tempfile
key=bytes.fromhex(sys.argv[1]); i=sys.stdin.buffer; o=sys.stdout.buffer; lock=threading.Lock()
for d in range(40,100):
    s=socket.socket()
    try: s.bind(("127.0.0.1",6000+d)); break
    except OSError: s.close()
else: sys.exit(1)
s.listen(64)
f,auth=tempfile.mkstemp(prefix="myx-auth-")
w=lambda b: struct.pack(">H",len(b))+b
os.write(f,struct.pack(">H",65535)+w(b"")+w(b"")+w(b"MIT-MAGIC-COOKIE-1")+w(key)); os.close(f)
def out(n,b):
    with lock: o.write(struct.pack("<II",n,len(b))+b); o.flush()
def give(q,c):
    while True:
        b=q.get()
        if not b: break
        try: c.sendall(b)
        except OSError: break
    try: c.shutdown(socket.SHUT_RDWR)
    except OSError: pass
def take(n,c):
    try:
        while True:
            b=c.recv(65536)
            if not b: break
            out(n,b)
    except OSError: pass
    out(n,b""); conns.pop(n,None)
conns={}
def door():
    n=0
    while True:
        c=s.accept()[0]; c.setsockopt(socket.IPPROTO_TCP,socket.TCP_NODELAY,1)
        n+=1; q=queue.Queue(); conns[n]=q
        threading.Thread(target=give,args=(q,c),daemon=True).start()
        threading.Thread(target=take,args=(n,c),daemon=True).start()
o.write(("%d %s\n"%(d,auth)).encode()); o.flush()
threading.Thread(target=door,daemon=True).start()
try:
    while True:
        h=i.read(8)
        if len(h)<8: break
        n,l=struct.unpack("<II",h); b=i.read(l) if l else b""
        q=conns.get(n)
        if q: q.put(b)
finally: os.unlink(auth)
"#;

pub struct Wsl {
    pub name: String,
    child: Mutex<Child>,
    display: u16,
    auth: String,
}

fn command(name: &str) -> Command {
    let mut c = Command::new("wsl.exe");
    c.args(["-d", name]);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    c
}

impl Wsl {
    /// Opens the way for the programs of one Linux system.
    pub fn connect(name: &str, x: XServer) -> Result<Wsl, Refused> {
        let failed = |e: std::io::Error| Refused::Failed(e.to_string());
        let mut key = [0u8; 16];
        getrandom::fill(&mut key).map_err(|e| Refused::Failed(e.to_string()))?;
        let hex: String = key.iter().map(|b| format!("{b:02x}")).collect();
        let mut child = command(name)
            .args(["-e", "python3", "-u", "-c", INSIDE, &hex])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(failed)?;
        let mut from = BufReader::with_capacity(1 << 16, child.stdout.take().expect("a pipe"));
        let to = Arc::new(Mutex::new(child.stdin.take().expect("a pipe")));
        let mut line = String::new();
        let _ = from.read_line(&mut line);
        let Some((display, auth)) = line.trim().split_once(' ').and_then(|(d, a)| Some((d.parse().ok()?, a.to_string()))) else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(Refused::Failed("python3".into()));
        };
        std::thread::Builder::new().name("wsl".into()).spawn(move || drop(carry(from, to, key, x))).map_err(failed)?;
        Ok(Wsl { name: name.into(), child: Mutex::new(child), display, auth })
    }

    pub fn is_closed(&self) -> bool {
        !matches!(self.child.lock().unwrap().try_wait(), Ok(None))
    }

    pub fn close(&self) {
        let mut c = self.child.lock().unwrap();
        let _ = c.kill();
        let _ = c.wait();
    }

    fn env(&self) -> String {
        format!("export DISPLAY=127.0.0.1:{} XAUTHORITY={} GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb; unset WAYLAND_DISPLAY; ", self.display, self.auth)
    }

    /// The program and arguments of a login shell whose X programs come here.
    pub fn shell(&self) -> (String, Vec<String>) {
        let inside = format!("{}exec \"${{SHELL:-/bin/sh}}\" -l", self.env());
        ("wsl.exe".into(), ["-d", &self.name, "--cd", "~", "-e", "sh", "-c", &inside].map(Into::into).into())
    }

    pub fn run(&self, what: &str, tell: impl Fn(Notice) + Send + 'static) {
        let script = format!("{}exec 2>&1; {what}", self.env());
        let started = command(&self.name).args(["--cd", "~", "-e", "sh", "-lc", &script]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn();
        std::thread::spawn(move || {
            let Ok(mut c) = started else { return tell(Notice::Ended(None)) };
            for l in BufReader::new(c.stdout.take().expect("a pipe")).split(b'\n').map_while(Result::ok) {
                let l = String::from_utf8_lossy(&l).trim_end().to_string();
                if !l.is_empty() {
                    tell(Notice::Output(l));
                }
            }
            tell(Notice::Ended(c.wait().ok().and_then(|s| s.code()).map(|c| c as u32)));
        });
    }

    /// Which of these programs there are; those of Windows itself (/mnt/…) are no X programs.
    pub fn has(&self, programs: &[&str]) -> Vec<String> {
        let ask = programs.iter().map(|p| format!("case \"$(command -v {p})\" in ''|/mnt/*) ;; *) echo {p};; esac; ")).collect::<String>();
        let Ok(o) = command(&self.name).args(["-e", "sh", "-lc", &ask]).stdin(Stdio::null()).output() else { return vec![] };
        let got = String::from_utf8_lossy(&o.stdout).into_owned();
        programs.iter().filter(|p| got.lines().any(|l| l.trim() == **p)).map(|p| p.to_string()).collect()
    }
}

impl Drop for Wsl {
    fn drop(&mut self) {
        self.close();
    }
}

fn piece(to: &Mutex<ChildStdin>, n: u32, b: &[u8]) -> std::io::Result<()> {
    let mut t = to.lock().unwrap();
    t.write_all(&[&n.to_le_bytes()[..], &(b.len() as u32).to_le_bytes(), b].concat())?;
    t.flush()
}

/// One connection: first its greeting is gathered, then it is joined with the server.
enum One {
    Greeting(Vec<u8>),
    Open(TcpStream),
}

fn carry(mut from: impl Read, to: Arc<Mutex<ChildStdin>>, key: [u8; 16], x: XServer) -> std::io::Result<()> {
    let mut all: HashMap<u32, One> = HashMap::new();
    let mut head = [0u8; 8];
    let result = loop {
        if let Err(e) = from.read_exact(&mut head) {
            break Err(e);
        }
        let n = u32::from_le_bytes(head[..4].try_into().unwrap());
        let len = u32::from_le_bytes(head[4..].try_into().unwrap()) as usize;
        if len > 1 << 20 {
            break Err(std::io::ErrorKind::InvalidData.into());
        }
        let mut b = vec![0u8; len];
        if let Err(e) = from.read_exact(&mut b) {
            break Err(e);
        }
        if len == 0 {
            if let Some(One::Open(s)) = all.remove(&n) {
                let _ = s.shutdown(Shutdown::Both);
            }
            continue;
        }
        match all.entry(n).or_insert_with(|| One::Greeting(vec![])) {
            One::Open(s) => {
                if s.write_all(&b).is_err() {
                    let _ = s.shutdown(Shutdown::Both);
                }
            }
            One::Greeting(g) => {
                g.extend(b);
                let joined = match admit(g, &key, x().as_ref().and_then(|(_, k)| k.as_deref())) {
                    Ok(None) => continue,
                    Ok(Some(first)) => x().and_then(|(port, _)| {
                        let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).ok()?;
                        s.set_nodelay(true).ok()?;
                        s.write_all(&first).ok()?;
                        Some((s.try_clone().ok()?, s))
                    }),
                    Err(_) => None,
                };
                match joined {
                    Some((mut read, s)) => {
                        all.insert(n, One::Open(s));
                        let to = to.clone();
                        std::thread::spawn(move || {
                            let mut b = vec![0u8; 1 << 16];
                            while let Ok(k @ 1..) = read.read(&mut b) {
                                if piece(&to, n, &b[..k]).is_err() {
                                    return;
                                }
                            }
                            let _ = piece(&to, n, &[]);
                        });
                    }
                    None => {
                        all.remove(&n);
                        let _ = piece(&to, n, &[]);
                    }
                }
            }
        }
    };
    for one in all.into_values() {
        if let One::Open(s) = one {
            let _ = s.shutdown(Shutdown::Both);
        }
    }
    result
}
