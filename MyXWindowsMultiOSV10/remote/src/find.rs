//! Which systems there are: those answering on the SSH port of this computer's networks, the ones of the
//! user's SSH settings, and the Linux systems inside this computer (WSL).
use std::collections::BTreeSet;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncReadExt;

#[derive(Clone, Debug, PartialEq)]
pub struct Found {
    pub ip: IpAddr,
    pub port: u16,
    /// What the name service calls it; empty when it does not know.
    pub name: String,
    /// The SSH program it runs ("OpenSSH_9.6p1 Ubuntu-3").
    pub version: String,
}

/// A network this computer is on: what can be searched.
#[derive(Clone, Debug, PartialEq)]
pub struct Net {
    pub interface: String,
    pub address: Ipv4Addr,
    /// Length of the network part, never less than 22 here: larger networks are searched around this computer.
    pub prefix: u8,
}

impl Net {
    pub fn cidr(&self) -> String {
        format!("{}/{}", Ipv4Addr::from(u32::from(self.address) & mask(self.prefix)), self.prefix)
    }
}

fn mask(prefix: u8) -> u32 {
    if prefix == 0 { 0 } else { u32::MAX << (32 - prefix.min(32)) }
}

/// The private networks of this computer. Public addresses are not searched: those computers are strangers'.
pub fn networks() -> Vec<Net> {
    let mut v: Vec<Net> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.addr {
            if_addrs::IfAddr::V4(a) if a.ip.is_private() => {
                Some(Net { interface: i.name, address: a.ip, prefix: (u32::from(a.netmask).leading_ones() as u8).clamp(22, 30) })
            }
            _ => None,
        })
        .collect();
    v.sort_by_key(|n| n.address);
    v.dedup_by_key(|n| n.cidr());
    v
}

/// "192.168.0.0/24", "192.168.0.7" or a range "192.168.0.10-40" as a list of addresses (at most 1024).
pub fn addresses(text: &str) -> Option<Vec<Ipv4Addr>> {
    let text = text.trim();
    if let Some((a, p)) = text.split_once('/') {
        let (a, p): (Ipv4Addr, u8) = (a.trim().parse().ok()?, p.trim().parse().ok()?);
        if !(22..=32).contains(&p) {
            return None;
        }
        let first = u32::from(a) & mask(p);
        let last = first | !mask(p);
        let edge = if p >= 31 { 0 } else { 1 };
        return Some((first + edge..=last - edge).map(Ipv4Addr::from).collect());
    }
    if let Some((a, b)) = text.split_once('-') {
        let a: Ipv4Addr = a.trim().parse().ok()?;
        let b: u8 = b.trim().parse().ok()?;
        let o = a.octets();
        return (b >= o[3]).then(|| (o[3]..=b).map(|x| Ipv4Addr::new(o[0], o[1], o[2], x)).collect());
    }
    Some(vec![text.parse().ok()?])
}

/// Asks every address for SSH, many at a time. `found` hears each as it answers, `done` how many were asked.
pub async fn search(all: Vec<SocketAddr>, stop: Arc<AtomicBool>, found: impl Fn(Found) + Send + Sync + 'static, done: impl Fn(usize) + Send + Sync + 'static) {
    let (found, done) = (Arc::new(found), Arc::new(done));
    let turn = Arc::new(tokio::sync::Semaphore::new(128));
    let asked = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let mut tasks = tokio::task::JoinSet::new();
    for a in all {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let turn = turn.clone().acquire_owned().await;
        let (found, done, asked, stop) = (found.clone(), done.clone(), asked.clone(), stop.clone());
        tasks.spawn(async move {
            let _turn = turn;
            if !stop.load(Ordering::Relaxed) {
                if let Some(version) = greeting(a).await {
                    let name = tokio::task::spawn_blocking(move || dns_lookup::lookup_addr(&a.ip()).unwrap_or_default()).await.unwrap_or_default();
                    let name = if name == a.ip().to_string() { String::new() } else { name };
                    found(Found { ip: a.ip(), port: a.port(), name, version });
                }
            }
            done(asked.fetch_add(1, Ordering::Relaxed) + 1);
        });
        while tasks.try_join_next().is_some() {}
    }
    while tasks.join_next().await.is_some() {}
}

/// The first words of an SSH server; None when there is none.
async fn greeting(a: SocketAddr) -> Option<String> {
    let mut s = tokio::time::timeout(Duration::from_millis(800), tokio::net::TcpStream::connect(a)).await.ok()?.ok()?;
    let mut b = [0u8; 255];
    let mut n = 0;
    while n < b.len() && !b[..n].contains(&b'\n') {
        match tokio::time::timeout(Duration::from_secs(3), s.read(&mut b[n..])).await.ok()?.ok()? {
            0 => break,
            k => n += k,
        }
    }
    let line = String::from_utf8_lossy(&b[..n]);
    let line = line.lines().next()?;
    line.strip_prefix("SSH-")?.split_once('-').map(|(_, v)| v.chars().filter(|c| !c.is_control()).collect())
}

/// One host of the user's SSH settings.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Named {
    pub name: String,
    pub host: String,
    pub user: String,
    pub port: u16,
    pub key: Option<PathBuf>,
}

/// The hosts of `~/.ssh/config` that are named in full (patterns are not hosts). The file is only read.
pub fn ssh_config(path: &Path) -> Vec<Named> {
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let mut out: Vec<Named> = Vec::new();
    let mut now: Vec<usize> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once(|c: char| c.is_whitespace() || c == '=') else { continue };
        let value = value.trim_start_matches(|c: char| c.is_whitespace() || c == '=').trim().trim_matches('"');
        match key.to_ascii_lowercase().as_str() {
            "host" => {
                now.clear();
                for n in value.split_whitespace().filter(|n| !n.contains(['*', '?', '!'])) {
                    now.push(out.len());
                    out.push(Named { name: n.into(), host: n.into(), port: 22, ..Default::default() });
                }
            }
            "match" => now.clear(),
            k => {
                for i in &now {
                    let h = &mut out[*i];
                    match k {
                        "hostname" => h.host = value.replace("%h", &h.name),
                        "user" => h.user = value.into(),
                        "port" => h.port = value.parse().unwrap_or(22),
                        "identityfile" if h.key.is_none() => {
                            let rest = value.strip_prefix("~/").or(value.strip_prefix("%d/"));
                            h.key = match (rest, dirs::home_dir()) {
                                (Some(r), Some(home)) => Some(home.join(r)),
                                _ => Some(value.into()),
                            };
                        }
                        _ => {}
                    }
                }
            }
        }
    }
    let mut seen = BTreeSet::new();
    out.retain(|h| seen.insert(h.name.clone()));
    out
}

/// The Linux systems of WSL, without the ones that only serve container tools.
#[cfg(windows)]
pub fn wsl() -> Vec<String> {
    use std::os::windows::process::CommandExt;
    let Ok(o) = std::process::Command::new("wsl.exe").args(["--list", "--quiet"]).env_remove("WSL_UTF8").creation_flags(0x0800_0000).output() else { return vec![] };
    if !o.status.success() {
        return vec![];
    }
    wsl_names(&o.stdout)
}
#[cfg(not(windows))]
pub fn wsl() -> Vec<String> {
    vec![]
}

#[cfg_attr(not(windows), allow(dead_code))]
fn wsl_names(out: &[u8]) -> Vec<String> {
    let wide: Vec<u16> = out.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
    String::from_utf16_lossy(&wide)
        .lines()
        .map(|l| l.trim_matches(|c: char| c.is_whitespace() || c == '\0' || c == '\u{feff}').to_string())
        .filter(|l| !l.is_empty() && !l.starts_with("docker-desktop") && !l.starts_with("podman-"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::sync::Mutex;

    #[test]
    fn ranges_of_addresses() {
        assert_eq!(addresses("192.168.0.0/24").unwrap().len(), 254);
        assert_eq!(addresses("10.1.2.3/22").unwrap().len(), 1022);
        assert_eq!(addresses("10.1.2.3").unwrap(), [Ipv4Addr::new(10, 1, 2, 3)]);
        assert_eq!(addresses("10.1.2.250-252").unwrap().len(), 3);
        for bad in ["10.0.0.0/8", "10.0.0.9-3", "host", "", "1.2.3.4/33"] {
            assert_eq!(addresses(bad), None, "{bad}");
        }
        assert_eq!(Net { interface: "x".into(), address: Ipv4Addr::new(192, 168, 3, 77), prefix: 24 }.cidr(), "192.168.3.0/24");
    }

    #[test]
    fn hosts_of_the_ssh_settings() {
        let p = std::env::temp_dir().join(format!("myx-config-{}", std::process::id()));
        std::fs::write(&p, "User all\nHost *\n  User nobody\nHost lab lab2 *.net\n  HostName 10.0.0.5\n  User kim\n Port=2222\n  IdentityFile \"C:/keys/a\"\n  IdentityFile other\nHost web\nHost lab\n HostName no\n").unwrap();
        let v = ssh_config(&p);
        std::fs::remove_file(&p).unwrap();
        assert_eq!(v.iter().map(|h| h.name.as_str()).collect::<Vec<_>>(), ["lab", "lab2", "web"]);
        assert_eq!(v[0], Named { name: "lab".into(), host: "10.0.0.5".into(), user: "kim".into(), port: 2222, key: Some("C:/keys/a".into()) });
        assert_eq!((v[2].host.as_str(), v[2].port), ("web", 22));
    }

    #[test]
    fn names_of_wsl() {
        let wide: Vec<u8> = "Ubuntu\r\ndocker-desktop\r\npodman-machine-default\r\n".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(wsl_names(&wide), ["Ubuntu"]);
    }

    #[test]
    fn the_search_finds_only_ssh() {
        let serve = |text: &'static str| {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let a = l.local_addr().unwrap();
            std::thread::spawn(move || {
                for s in l.incoming().flatten().take(1) {
                    let mut s = s;
                    let _ = s.write_all(text.as_bytes());
                    std::thread::sleep(Duration::from_millis(200));
                }
            });
            a
        };
        let (ssh, web) = (serve("SSH-2.0-OpenSSH_9.6p1 Test\r\n"), serve("HTTP/1.1 400 no\r\n\r\n"));
        let got = Arc::new(Mutex::new(vec![]));
        let count = Arc::new(Mutex::new(0));
        let (g, c) = (got.clone(), count.clone());
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(search(vec![ssh, web, "127.0.0.1:1".parse().unwrap()], Default::default(), move |f| g.lock().unwrap().push(f), move |n| {
            let mut c = c.lock().unwrap();
            *c = n.max(*c);
        }));
        let got = got.lock().unwrap();
        assert_eq!((got.len(), got[0].port, got[0].version.as_str()), (1, ssh.port(), "OpenSSH_9.6p1 Test"));
        assert_eq!(*count.lock().unwrap(), 3);
    }
}
