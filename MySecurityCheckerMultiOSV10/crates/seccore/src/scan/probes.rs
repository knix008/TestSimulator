//! What answers at an open port, and whether it lets anyone in. Every probe only asks; none changes
//! anything, and none guesses a password.
use super::tls::{self, dial, read_some};
use crate::model::Finding;
use regex::Regex;
use std::io::{Read, Write};
use std::net::{SocketAddr, UdpSocket};
use std::sync::OnceLock;
use std::time::Duration;

#[derive(Default, Debug)]
pub struct Service {
    pub name: String,
    /// Product and version as announced.
    pub products: Vec<(String, String)>,
    pub banner: String,
    pub tls: bool,
    pub http: bool,
}

pub fn usual(port: u16) -> &'static str {
    match port {
        21 => "ftp", 22 => "ssh", 23 => "telnet", 25 | 465 | 587 => "smtp", 53 => "dns", 80 | 8000 | 8008 | 8080 | 8888 => "http", 110 | 995 => "pop3", 111 => "rpcbind",
        135 => "msrpc", 139 => "netbios", 143 | 993 => "imap", 161 => "snmp", 389 | 636 => "ldap", 443 | 8443 => "https", 445 => "smb", 512..=514 => "rsh", 548 => "afp", 554 => "rtsp", 631 => "ipp", 873 => "rsync",
        1433 => "mssql", 1521 => "oracle", 1883 | 8883 => "mqtt", 2049 => "nfs", 2375 | 2376 => "docker", 2379 | 2380 => "etcd", 3306 => "mysql", 3389 => "rdp", 5432 => "postgresql", 5601 => "kibana", 5672 => "amqp",
        5900..=5903 => "vnc", 5984 => "couchdb", 5985 | 5986 => "winrm", 6379 => "redis", 6443 => "kubernetes", 9042 => "cassandra", 9200 => "elasticsearch", 9092 => "kafka", 10250 | 10255 => "kubelet", 102 => "s7", 502 => "modbus", 1080 => "socks", 2181 => "zookeeper", 5005 => "jdwp", 5555 => "adb", 6000 => "x11", 8009 => "ajp", 44818 => "enip", 11211 => "memcached", 27017 => "mongodb", 50000 => "db2",
        _ => "",
    }
}
/// Databases that should not be reachable over the network.
pub fn database(service: &str) -> Option<&'static str> {
    Some(match service {
        "mysql" => "MySQL/MariaDB", "postgresql" => "PostgreSQL", "mssql" => "SQL Server", "oracle" => "Oracle Database", "mongodb" => "MongoDB", "redis" => "Redis", "memcached" => "Memcached", "elasticsearch" => "Elasticsearch", "couchdb" => "CouchDB", "cassandra" => "Cassandra", "db2" => "Db2",
        _ => return None,
    })
}

/// Products with versions in a banner or a Server header: "Apache/2.4.49 (Unix) OpenSSL/1.1.1".
pub fn products(text: &str) -> Vec<(String, String)> {
    static P: OnceLock<Regex> = OnceLock::new();
    let p = P.get_or_init(|| Regex::new(r"(?i)\b(openssh|apache-coyote|apache|nginx|openresty|php|openssl|microsoft-iis|jetty|lighttpd|caddy|tomcat|vsftpd|proftpd|exim|postfix|dropbear|dovecot|werkzeug|gunicorn|express|litespeed|envoy|squid|varnish|haproxy|node\.js|python|wordpress|drupal|joomla!?|pure-ftpd|filezilla server)[/_ -]v?(\d+(?:\.\d+)+(?:p\d+|[a-z])?)").unwrap());
    p.captures_iter(text).map(|c| (c[1].to_lowercase(), c[2].to_string())).collect()
}

pub fn clean(b: &[u8]) -> String {
    crate::util::clip(&String::from_utf8_lossy(b).chars().map(|c| if c.is_control() && c != '\n' { ' ' } else { c }).collect::<String>().replace('\u{fffd}', "").trim().to_string(), 300)
}
/// Sends (nothing: only listens) and reads until quiet.
pub fn ask(to: SocketAddr, text: &[u8], wait: Duration, most: usize) -> Vec<u8> {
    let Some(mut s) = dial(to, wait) else { return vec![] };
    if !text.is_empty() && s.write_all(text).is_err() { return vec![] }
    let mut b = vec![0u8; most];
    let n = s.read(&mut b).unwrap_or(0);
    b.truncate(n);
    if n > 0 && n < most && text.starts_with(b"GET ") { b.extend(read_some(&mut s, most - n)) }
    b
}
/// A conversation line by line.
pub fn talk(to: SocketAddr, lines: &[&str], wait: Duration) -> Vec<String> {
    let mut out = Vec::new();
    let Some(mut s) = dial(to, wait) else { return out };
    let read = |s: &mut std::net::TcpStream| {
        let mut b = [0u8; 4096];
        let n = s.read(&mut b).unwrap_or(0);
        String::from_utf8_lossy(&b[..n]).into_owned()
    };
    out.push(read(&mut s));
    for l in lines {
        if s.write_all(l.as_bytes()).is_err() { break }
        out.push(read(&mut s));
    }
    out
}

/// Who answers at a port.
pub fn identify(to: SocketAddr, host: &str, wait: Duration) -> Service {
    let mut s = Service { name: usual(to.port()).into(), ..Default::default() };
    let quick = Duration::from_millis(1200).min(wait);
    let web = matches!(s.name.as_str(), "http" | "https" | "elasticsearch" | "docker" | "etcd" | "kubelet" | "kubernetes" | "kibana" | "couchdb" | "winrm") || s.name.is_empty();
    let secure = matches!(to.port(), 443 | 465 | 636 | 993 | 995 | 2376 | 5986 | 6443 | 8443 | 8883 | 10250);
    let mut b = if web || secure { vec![] } else { ask(to, b"", quick, 1024) };
    if s.name.is_empty() { b = ask(to, b"", quick, 1024) }
    if !b.is_empty() {
        let t = clean(&b);
        let named = match &b[..] {
            x if x.starts_with(b"SSH-") => "ssh",
            x if x.starts_with(b"RFB ") => "vnc",
            x if x.starts_with(b"@RSYNCD") => "rsync",
            x if x.starts_with(b"* OK") => "imap",
            x if x.starts_with(b"+OK") => "pop3",
            x if x.starts_with(b"220") && t.to_lowercase().contains("ftp") => "ftp",
            x if x.starts_with(b"220") => if to.port() == 21 { "ftp" } else { "smtp" },
            x if x[0] == 0xff && x.len() >= 3 && (0xfb..=0xfe).contains(&x[1]) => "telnet",
            x if x.len() > 6 && x[4] == 10 && x[3] == 0 && x[5].is_ascii_digit() => {
                let version = String::from_utf8_lossy(x[5..].split(|c| *c == 0).next().unwrap_or(b"")).into_owned();
                let maria = version.to_lowercase().contains("mariadb");
                let number = version.trim_start_matches("5.5.5-").split('-').next().unwrap_or("").to_string();
                s.products.push((if maria { "mariadb" } else { "mysql" }.into(), number));
                "mysql"
            }
            _ => "",
        };
        if !named.is_empty() { s.name = named.into() }
        s.products.extend(products(&t));
        s.banner = t;
        return s;
    }
    if !(web || secure) {
        s.products.extend(super::probes_more::version(to, &s.name, wait));
        return s;
    }
    let request = format!("GET / HTTP/1.1\r\nHost: {host}\r\nUser-Agent: {}\r\nAccept: */*\r\nConnection: close\r\n\r\n", crate::http::AGENT);
    let mut answer = if secure { vec![] } else { ask(to, request.as_bytes(), wait, 65536) };
    let refused_plain = String::from_utf8_lossy(&answer).to_lowercase();
    if !answer.starts_with(b"HTTP/") || refused_plain.contains("plain http request") || refused_plain.contains("https port") || refused_plain.contains("http request to an https server") {
        if let Some(mut t) = tls::open(to, host, wait) {
            s.tls = true;
            answer = t.ask(request.as_bytes(), 65536);
        }
    }
    if answer.starts_with(b"HTTP/") {
        s.http = true;
        let text = String::from_utf8_lossy(&answer).into_owned();
        let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
        let keep: Vec<&str> = head.lines().enumerate().filter(|(i, l)| *i == 0 || ["server:", "x-powered-by:"].iter().any(|h| l.to_lowercase().starts_with(h))).map(|l| l.1).collect();
        s.banner = keep.join("\n");
        s.products = products(&s.banner);
        if body.contains("\"cluster_name\"") && body.contains("\"lucene_version\"") {
            s.name = "elasticsearch".into();
            if let Some(v) = after(body, "\"number\"") { s.products.push(("elasticsearch".into(), v)) }
            s.banner.push_str("\ncluster_name");
        } else if s.name.is_empty() {
            s.name = if s.tls { "https" } else { "http" }.into();
        }
    }
    s
}
/// The JSON string after a key, without parsing a page that may be cut off.
fn after(text: &str, key: &str) -> Option<String> {
    text.split_once(key)?.1.split('"').nth(1).map(String::from)
}

/// What is wrong with the service at a port.
pub fn check(to: SocketAddr, host: &str, place: &str, s: &Service, active: bool, wait: Duration) -> Vec<Finding> {
    let mut out = Vec::new();
    let get = |path: &str| -> String {
        let r = format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: {}\r\nConnection: close\r\n\r\n", crate::http::AGENT);
        let b = if s.tls { tls::open(to, host, wait).map(|mut t| t.ask(r.as_bytes(), 65536)).unwrap_or_default() } else { ask(to, r.as_bytes(), wait, 65536) };
        String::from_utf8_lossy(&b).into_owned()
    };
    let good = |t: &str| t.starts_with("HTTP/1.1 200") || t.starts_with("HTTP/1.0 200");
    match s.name.as_str() {
        "telnet" => out.push(Finding::of("net.telnet", place).evidence(&s.banner)),
        "rsh" => out.push(Finding::of("net.rsh", place)),
        "ftp" => {
            let t = talk(to, &["AUTH TLS\r\n"], wait);
            if t.get(1).is_some_and(|a| a.starts_with(['4', '5'])) { out.push(Finding::of("net.ftp-plain", place).evidence(clean(t.join("").as_bytes()))) }
            if active {
                let t = talk(to, &["USER anonymous\r\n", "PASS guest@\r\n", "QUIT\r\n"], wait);
                if t.get(2).or(t.get(1)).is_some_and(|a| a.starts_with("230")) || t.get(1).is_some_and(|a| a.starts_with("230")) { out.push(Finding::of("net.ftp-anonymous", place).evidence("USER anonymous → 230")) }
            }
        }
        "smtp" if to.port() != 465 => {
            let t = talk(to, &["EHLO check.invalid\r\n", "QUIT\r\n"], wait);
            if t.get(1).is_some_and(|a| a.starts_with("250") && !a.to_uppercase().contains("STARTTLS")) { out.push(Finding::of("net.smtp-no-tls", place).evidence(clean(t[1].as_bytes()))) }
        }
        "ssh" => {
            if s.banner.starts_with("SSH-1") { out.push(Finding::of("net.ssh1", place).evidence(&s.banner)) }
            let weak = ssh_weak(&ssh_offer(to, wait));
            if !weak.is_empty() { out.push(Finding::of("net.ssh-weak", place).param("list", weak.join(", ")).evidence(weak.join("\n"))) }
        }
        "smb" => if smb1(to, wait) { out.push(Finding::of("net.smb1", place).evidence("SMB_COM_NEGOTIATE: NT LM 0.12")) },
        "rdp" => {
            let none = rdp(to, wait);
            if let Some(open) = none {
                out.push(Finding::of("net.rdp", place));
                if open { out.push(Finding::of("net.rdp-no-nla", place).evidence("X.224: PROTOCOL_RDP / PROTOCOL_SSL accepted")) }
            }
        }
        "vnc" => out.push(if vnc_open(to, wait) { Finding::of("net.vnc-noauth", place).evidence("security type 1 (None)") } else { Finding::of("net.vnc", place).evidence(&s.banner) }),
        "redis" => {
            let t = String::from_utf8_lossy(&ask(to, b"INFO server\r\n", wait, 4096)).into_owned();
            if t.contains("redis_version:") { out.push(Finding::of("net.redis-open", place).evidence(line_with(&t, "redis_version:"))) }
        }
        "memcached" => {
            let t = String::from_utf8_lossy(&ask(to, b"version\r\n", wait, 200)).into_owned();
            if t.starts_with("VERSION") { out.push(Finding::of("net.memcached-open", place).evidence(t.trim())) }
        }
        "elasticsearch" if s.banner.contains("cluster_name") => out.push(Finding::of("net.elastic-open", place).evidence(&s.banner)),
        "docker" => {
            let t = get("/version");
            if good(&t) && t.contains("ApiVersion") { out.push(Finding::of("net.docker-open", place).evidence("GET /version → 200, ApiVersion")) }
        }
        "kubelet" => {
            let t = get("/pods");
            if good(&t) && t.contains("PodList") { out.push(Finding::of("net.kubelet-open", place).evidence("GET /pods → 200, PodList")) }
        }
        "etcd" => {
            let body = "{\"key\":\"AA==\",\"range_end\":\"AA==\",\"count_only\":true}";
            let r = format!("POST /v3/kv/range HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            let b = if s.tls { tls::open(to, host, wait).map(|mut t| t.ask(r.as_bytes(), 8192)).unwrap_or_default() } else { ask(to, r.as_bytes(), wait, 8192) };
            let t = String::from_utf8_lossy(&b);
            if good(&t) && t.contains("cluster_id") { out.push(Finding::of("net.etcd-open", place).evidence("POST /v3/kv/range (count only) → 200")) }
        }
        "mongodb" if active => if mongo_open(to, wait) { out.push(Finding::of("net.mongodb-open", place).evidence("listDatabases → ok: 1")) },
        "mqtt" if active && !s.tls && to.port() == 1883 => {
            let r = ask(to, b"\x10\x14\x00\x04MQTT\x04\x02\x00\x05\x00\x08seccheck", wait, 16);
            if r.starts_with(&[0x20, 2]) && r.get(3) == Some(&0) { out.push(Finding::of("net.mqtt-open", place).evidence("CONNECT → CONNACK 0")) }
        }
        "rsync" => {
            let t = talk(to, &["@RSYNCD: 31.0\n", "\n"], wait).split_off(1).join("");
            let list: Vec<&str> = t.lines().filter(|l| !l.starts_with('@') && !l.trim().is_empty()).filter_map(|l| l.split_whitespace().next()).take(10).collect();
            if !list.is_empty() { out.push(Finding::of("net.rsync-open", place).param("list", list.join(", ")).evidence(clean(t.as_bytes()))) }
        }
        _ => {}
    }
    out.extend(super::probes_more::check(to, host, place, s, active, wait, &get));
    out
}
fn line_with(text: &str, what: &str) -> String {
    text.lines().find(|l| l.contains(what)).unwrap_or("").trim().into()
}

// ── SSH ──
fn ssh_offer(to: SocketAddr, wait: Duration) -> Vec<Vec<String>> {
    let Some(mut s) = dial(to, wait) else { return vec![] };
    if s.write_all(b"SSH-2.0-SecurityCheck\r\n").is_err() { return vec![] }
    let mut b = Vec::new();
    let mut part = [0u8; 4096];
    while b.len() < 16384 {
        match s.read(&mut part) { Ok(n) if n > 0 => b.extend(&part[..n]), _ => break }
        if let Some(l) = kexinit(&b) { return l }
    }
    vec![]
}
/// The ten lists of SSH_MSG_KEXINIT, once all of it is there.
fn kexinit(b: &[u8]) -> Option<Vec<Vec<String>>> {
    let start = b.windows(4).position(|w| w == b"SSH-")?;
    let at = start + b[start..].iter().position(|c| *c == b'\n')? + 1;
    let size = u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?) as usize;
    let p = b.get(at + 5..at + 4 + size)?;
    if *p.first()? != 20 { return None }
    let mut i = 17;
    let mut out = Vec::new();
    for _ in 0..10 {
        let n = u32::from_be_bytes(p.get(i..i + 4)?.try_into().ok()?) as usize;
        out.push(String::from_utf8_lossy(p.get(i + 4..i + 4 + n)?).split(',').map(String::from).collect());
        i += 4 + n;
    }
    Some(out)
}
fn ssh_weak(lists: &[Vec<String>]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (i, l) in lists.iter().enumerate().take(6) {
        for a in l {
            let bad = match i {
                0 => a.contains("group1-sha1") || a.contains("group-exchange-sha1") || a.contains("group14-sha1"),
                1 => a == "ssh-dss" || a == "ssh-rsa",
                2 | 3 => a.ends_with("-cbc") || a.contains("arcfour") || a == "none",
                _ => a.contains("md5") || a.contains("-96") || a == "none" || a == "hmac-sha1",
            };
            if bad && !out.contains(a) { out.push(a.clone()) }
        }
    }
    out
}

// ── SMB, RDP, VNC ──
fn smb1(to: SocketAddr, wait: Duration) -> bool {
    let mut p = vec![0xff, b'S', b'M', b'B', 0x72, 0, 0, 0, 0, 0x18, 0x01, 0x28];
    p.extend([0; 12]);
    p.extend([0, 0, 0x2f, 0x4b, 0, 0, 0xc5, 0x5e]);
    p.extend([0, 12, 0]);
    p.extend(b"\x02NT LM 0.12\x00".iter().take(12));
    let n = p.len();
    let mut out = vec![0, 0, (n >> 8) as u8, n as u8];
    out.extend(p);
    let r = ask(to, &out, wait, 1024);
    // An SMB1 answer that chose the one dialect offered.
    r.len() > 38 && &r[4..8] == b"\xffSMB" && r[9..13] == [0; 4] && r[36] > 0 && r[37..39] == [0, 0]
}
/// None: not RDP. Some(true): lets somebody get to the logon screen without network level authentication.
fn rdp(to: SocketAddr, wait: Duration) -> Option<bool> {
    let mut seen = None;
    for wanted in [0u8, 1] {
        let r = ask(to, &[3, 0, 0, 19, 14, 0xe0, 0, 0, 0, 0, 0, 1, 0, 8, 0, wanted, 0, 0, 0], wait, 64);
        if r.len() < 11 || r[0] != 3 || r[5] != 0xd0 { continue }
        // Without the negotiation part it is an old server that only knows the old way.
        if r.get(11).is_none_or(|k| *k == 2) { return Some(true) }
        seen = Some(false);
    }
    seen
}
fn vnc_open(to: SocketAddr, wait: Duration) -> bool {
    let Some(mut s) = dial(to, wait) else { return false };
    let mut v = [0u8; 12];
    if s.read_exact(&mut v).is_err() || s.write_all(&v).is_err() { return false }
    let mut b = [0u8; 64];
    let n = s.read(&mut b).unwrap_or(0);
    if &v == b"RFB 003.003\n" { return n >= 4 && b[..4] == [0, 0, 0, 1] }
    n >= 2 && b[1..n.min(1 + b[0] as usize)].contains(&1)
}
fn mongo_open(to: SocketAddr, wait: Duration) -> bool {
    let mut doc: Vec<u8> = Vec::new();
    doc.extend(b"\x10listDatabases\x00\x01\x00\x00\x00\x08nameOnly\x00\x01\x02$db\x00\x06\x00\x00\x00admin\x00\x00");
    let mut m = Vec::new();
    m.extend(((16 + 5 + 4 + doc.len()) as u32).to_le_bytes());
    m.extend([1, 0, 0, 0, 0, 0, 0, 0]);
    m.extend(2013u32.to_le_bytes());
    m.extend([0, 0, 0, 0, 0]);
    m.extend(((4 + doc.len()) as u32).to_le_bytes());
    m.extend(doc);
    let r = ask(to, &m, wait, 8192);
    r.windows(10).any(|w| w == b"databases\x00") && !r.windows(7).any(|w| w == b"errmsg\x00")
}

/// SNMP v2c with the community "public": the system's description when it answers.
pub fn snmp_public(to: SocketAddr, wait: Duration) -> Option<String> {
    let s = UdpSocket::bind(if to.is_ipv4() { "0.0.0.0:0" } else { "[::]:0" }).ok()?;
    s.set_read_timeout(Some(wait)).ok()?;
    s.send_to(b"\x30\x29\x02\x01\x01\x04\x06public\xa0\x1c\x02\x04\x11\x22\x33\x44\x02\x01\x00\x02\x01\x00\x30\x0e\x30\x0c\x06\x08\x2b\x06\x01\x02\x01\x01\x01\x00\x05\x00", to).ok()?;
    let mut b = [0u8; 1500];
    let (n, from) = s.recv_from(&mut b).ok()?;
    if from.ip() != to.ip() { return None }
    let at = b[..n].windows(8).position(|w| w == b"\x2b\x06\x01\x02\x01\x01\x01\x00")? + 8;
    Some(clean(b.get(at + 2..n)?))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::net::TcpListener;

    /// A server that answers each connection with fixed bytes, after reading when `first` is false.
    pub fn fake(first: bool, answers: Vec<Vec<u8>>) -> SocketAddr {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = l.local_addr().unwrap();
        std::thread::spawn(move || {
            for c in l.incoming().flatten() {
                let answers = answers.clone();
                std::thread::spawn(move || {
                    let mut c = c;
                    let mut b = [0u8; 4096];
                    for (i, a) in answers.iter().enumerate() {
                        if (i > 0 || !first) && c.read(&mut b).unwrap_or(0) == 0 { return }
                        if c.write_all(a).is_err() { return }
                    }
                    let _ = c.shutdown(std::net::Shutdown::Write);
                    let _ = c.read(&mut b);
                });
            }
        });
        at
    }
    const W: Duration = Duration::from_millis(1500);
    fn run(first: bool, answers: Vec<Vec<u8>>, name: &str, active: bool) -> Vec<String> {
        let at = fake(first, answers);
        let s = Service { name: name.into(), ..Default::default() };
        check(at, "localhost", "x", &s, active, W).into_iter().map(|f| f.rule).collect()
    }

    #[test]
    fn banners() {
        assert_eq!(products("Apache/2.4.49 (Unix) OpenSSL/1.1.1k PHP/7.4.3"), [("apache".into(), "2.4.49".into()), ("openssl".into(), "1.1.1k".into()), ("php".into(), "7.4.3".into())]);
        assert_eq!(products("SSH-2.0-OpenSSH_8.9p1 Ubuntu-3"), [("openssh".into(), "8.9p1".into())]);
        assert_eq!(products("220 (vsFTPd 2.3.4)"), [("vsftpd".into(), "2.3.4".into())]);
        let s = identify(fake(true, vec![b"SSH-2.0-OpenSSH_7.4\r\n".to_vec()]), "localhost", W);
        assert_eq!((s.name.as_str(), s.products.len()), ("ssh", 1));
        let mut my = vec![0x4a, 0, 0, 0, 10];
        my.extend(b"5.5.5-10.3.8-MariaDB\x00abc");
        let s = identify(fake(true, vec![my]), "localhost", W);
        assert_eq!((s.name.as_str(), s.products[0].clone()), ("mysql", ("mariadb".into(), "10.3.8".into())));
    }

    #[test]
    fn open_services_are_noticed_and_closed_ones_are_not() {
        assert_eq!(run(false, vec![b"$20\r\n# Server\r\nredis_version:6.0.1\r\n".to_vec()], "redis", false), ["net.redis-open"]);
        assert!(run(false, vec![b"-NOAUTH Authentication required.\r\n".to_vec()], "redis", false).is_empty());
        assert_eq!(run(false, vec![b"VERSION 1.6\r\n".to_vec()], "memcached", false), ["net.memcached-open"]);
        assert_eq!(run(false, vec![b"HTTP/1.1 200 OK\r\n\r\n{\"ApiVersion\":\"1.40\"}".to_vec()], "docker", false), ["net.docker-open"]);
        assert_eq!(run(true, vec![b"220 ftp\r\n".to_vec(), b"530 no\r\n".to_vec()], "ftp", false), ["net.ftp-plain"]);
        let ftp = vec![b"220 ftp\r\n".to_vec(), b"331 pass\r\n".to_vec(), b"230 in\r\n".to_vec()];
        assert_eq!(run(true, ftp.clone(), "ftp", true), ["net.ftp-anonymous"]);
        assert!(run(true, ftp, "ftp", false).is_empty());
        assert_eq!(run(true, vec![b"220 mx\r\n".to_vec(), b"250-mx\r\n250 SIZE\r\n".to_vec()], "smtp", false), ["net.smtp-no-tls"]);
        assert_eq!(run(true, vec![b"RFB 003.008\n".to_vec(), vec![2, 1, 2]], "vnc", false), ["net.vnc-noauth"]);
        assert_eq!(run(true, vec![b"RFB 003.008\n".to_vec(), vec![1, 2]], "vnc", false), ["net.vnc"]);
        let rdp = |last: Vec<u8>| { let mut b = vec![3, 0, 0, 19, 14, 0xd0, 0, 0, 0, 0, 0]; b.extend(last); vec![b] };
        assert_eq!(run(false, rdp(vec![2, 0, 8, 0, 0, 0, 0, 0]), "rdp", false), ["net.rdp", "net.rdp-no-nla"]);
        assert_eq!(run(false, rdp(vec![3, 0, 8, 0, 5, 0, 0, 0]), "rdp", false), ["net.rdp"]);
        assert_eq!(run(false, vec![vec![0x20, 2, 0, 0]], "mqtt", true).len(), 0, "only at its own port");
        let ok = |b: &str| vec![format!("HTTP/1.1 200 OK\r\n\r\n{b}").into_bytes()];
        assert_eq!(run(false, ok("{\"kind\":\"PodList\"}"), "kubelet", false), ["net.kubelet-open"]);
        assert_eq!(run(false, ok("{\"header\":{\"cluster_id\":\"1\"}}"), "etcd", false), ["net.etcd-open"]);
        assert_eq!(run(false, ok("[\"_users\",\"shop\"]"), "couchdb", false), ["net.couchdb-open"]);
        assert_eq!(run(false, vec![b"....databases\x00....".to_vec()], "mongodb", true), ["net.mongodb-open"]);
        assert!(run(false, vec![b"..databases\x00..errmsg\x00".to_vec()], "mongodb", true).is_empty());
        assert!(run(false, vec![b"....databases\x00....".to_vec()], "mongodb", false).is_empty(), "active tests only");
        assert_eq!(run(true, vec![b"@RSYNCD: 31.0\n".to_vec(), b"backup  All of it\n@RSYNCD: EXIT\n".to_vec()], "rsync", false), ["net.rsync-open"]);
        assert_eq!((run(true, vec![vec![0xff, 0xfd, 1]], "telnet", false), run(false, vec![], "rsh", false)), (vec!["net.telnet".to_string()], vec!["net.rsh".to_string()]));
        let s = identify(fake(false, ok("{\"cluster_name\":\"c\",\"version\":{\"number\":\"7.1.0\",\"lucene_version\":\"8\"}}")), "localhost", W);
        assert_eq!((s.name.as_str(), s.products.last().cloned()), ("elasticsearch", Some(("elasticsearch".into(), "7.1.0".into()))));
        let mut smb = vec![0, 0, 0, 60, 0xff, b'S', b'M', b'B', 0x72, 0, 0, 0, 0];
        smb.resize(36, 0);
        smb.extend([17, 0, 0, 0, 0]);
        assert_eq!(run(false, vec![smb], "smb", false), ["net.smb1"]);
        assert!(run(false, vec![b"\x00\x00\x00\x40\xfeSMB".to_vec()], "smb", false).is_empty());
    }

    #[test]
    fn ssh_algorithms() {
        let lists = ["curve25519-sha256,diffie-hellman-group1-sha1", "ssh-ed25519", "aes256-ctr,aes128-cbc", "aes256-ctr", "hmac-sha2-256,hmac-md5", "hmac-sha2-256", "none", "none", "", ""];
        let mut p = vec![20u8];
        p.extend([7; 16]);
        for l in lists { p.extend((l.len() as u32).to_be_bytes()); p.extend(l.bytes()) }
        p.extend([0; 5]);
        let mut b = b"SSH-2.0-x\r\n".to_vec();
        b.extend((p.len() as u32 + 1).to_be_bytes());
        b.push(0);
        b.extend(p);
        assert_eq!(ssh_weak(&kexinit(&b).unwrap()), ["diffie-hellman-group1-sha1", "aes128-cbc", "hmac-md5"]);
        assert!(kexinit(&b[..40]).is_none());
    }
}
