//! More services: mail, names, directories, file shares, databases, consoles, cameras and controllers.
//! Every probe only asks. What tries to sign in or reaches further is done in active tests alone.
use super::probes::{ask, clean, talk, Service};
use super::tls;
use crate::model::Finding;
use std::io::{Read, Write};
use std::net::{SocketAddr, UdpSocket};
use std::time::Duration;

/// Rules looked at only when active tests are allowed.
pub const ACTIVE: &[&str] = &["net.snmp-public", "net.mqtt-open", "net.mongodb-open", "net.ftp-anonymous", "net.mail-relay", "net.ntp-monlist", "net.postgres-open", "net.mysql-open", "net.industrial", "net.proxy-open"];

/// Consoles that should ask who is there: a path, what only they answer, their name.
const CONSOLES: &[(&str, &str, &str)] = &[
    ("/_all_dbs", "\"_users\"", "CouchDB"),
    ("/api/status", "\"kibana\"", "Kibana"),
    ("/v1/catalog/nodes", "\"TaggedAddresses\"", "Consul"),
    ("/api/contents", "\"last_modified\"", "Jupyter"),
    ("/api/v1/namespaces", "\"NamespaceList\"", "Kubernetes API"),
    ("/api/v1/status/config", "\"yaml\"", "Prometheus"),
    ("/solr/admin/info/system?wt=json", "\"solr-spec-version\"", "Solr"),
    ("/ws/v1/cluster/info", "\"clusterInfo\"", "Hadoop YARN"),
    ("/script", "Jenkins.instance", "Jenkins"),
    ("/api/overview", "\"rabbitmq_version\"", "RabbitMQ"),
    ("/json/version", "webSocketDebuggerUrl", "DevTools"),
    ("/json/list", "webSocketDebuggerUrl", "Node.js debugger"),
    ("/manager/status", "Server Status", "Tomcat Manager"),
    ("/?query=SHOW%20DATABASES", "\nsystem", "ClickHouse"),
    ("/api/tags", "\"models\"", "Ollama"),
    ("/v2/_catalog", "\"repositories\"", "Docker Registry"),
];

pub fn check(to: SocketAddr, host: &str, place: &str, s: &Service, active: bool, wait: Duration, get: &(dyn Fn(&str) -> String + Sync)) -> Vec<Finding> {
    let mut out = Vec::new();
    let mut add = |rule: &str, evidence: String| out.push(Finding::of(rule, place).evidence(evidence));
    match s.name.as_str() {
        "smtp" if to.port() != 465 => {
            let t = talk(to, &["EHLO check.invalid\r\n", "VRFY root\r\n", "EXPN root\r\n", "QUIT\r\n"], wait);
            // 252 says neither yes nor no.
            if let Some(a) = t.iter().skip(2).take(2).find(|a| a.starts_with("250")) { add("net.mail-vrfy", clean(a.as_bytes())) }
            if active {
                // No message is sent: the talk ends before DATA.
                let t = talk(to, &["EHLO check.invalid\r\n", "MAIL FROM:<check@example.org>\r\n", "RCPT TO:<check@example.com>\r\n", "RSET\r\n", "QUIT\r\n"], wait);
                if t.get(2).is_some_and(|a| a.starts_with("250")) && t.get(3).is_some_and(|a| a.starts_with("250")) { add("net.mail-relay", "MAIL FROM:<check@example.org>, RCPT TO:<check@example.com> → 250".into()) }
            }
        }
        "smb" => if smb_unsigned(&ask(to, &smb2_hello(), wait, 1024)) { add("net.smb-signing", "SMB2 NEGOTIATE: signing not required".into()) },
        "ldap" if to.port() != 636 => if let Some(base) = ldap_open(to, wait) { add("net.ldap-anonymous", base) },
        "couchdb" => if get("/_all_dbs").contains("\"_users\"") { add("net.couchdb-open", "GET /_all_dbs → 200".into()) },
        "cassandra" => {
            let mut q = vec![4, 0, 0, 0, 1, 0, 0, 0, 22, 0, 1, 0, 11];
            q.extend(b"CQL_VERSION\x00\x053.0.0");
            if ask(to, &q, wait, 256).get(4) == Some(&2) { add("net.cassandra-open", "STARTUP → READY".into()) }
        }
        "zookeeper" => {
            let t = String::from_utf8_lossy(&ask(to, b"srvr", wait, 1024)).into_owned();
            if t.contains("Zookeeper version") { add("net.zookeeper-open", t.lines().next().unwrap_or("").into()) }
        }
        "postgresql" if active => {
            let mut p = 196_608u32.to_be_bytes().to_vec();
            p.extend(b"user\x00postgres\x00database\x00postgres\x00\x00");
            let mut m = (p.len() as u32 + 4).to_be_bytes().to_vec();
            m.extend(p);
            if ask(to, &m, wait, 512).starts_with(&[b'R', 0, 0, 0, 8, 0, 0, 0, 0]) { add("net.postgres-open", "user postgres → AuthenticationOk".into()) }
        }
        "mysql" if active => if mysql_open(to, wait) { add("net.mysql-open", "user root → OK".into()) },
        "x11" => if ask(to, &[0x6c, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0], wait, 64).first() == Some(&1) { add("net.x11-open", "X11 setup → accepted".into()) },
        "rpcbind" => {
            if let Some(b) = rpc(to, 100_000, 2, 4, &[], wait) { if number(&b, 0) == Some(1) { add("net.rpcbind", "PMAPPROC_DUMP → list".into()) } }
            if let Some(l) = exports(to, wait).filter(|l| !l.is_empty()) { out.push(Finding::of("net.nfs-open", place).param("list", l.join(", ")).evidence(l.join("\n"))) }
        }
        "rtsp" => {
            let t = String::from_utf8_lossy(&ask(to, format!("DESCRIBE rtsp://{host}:{}/ RTSP/1.0\r\nCSeq: 1\r\nAccept: application/sdp\r\n\r\n", to.port()).as_bytes(), wait, 4096)).into_owned();
            if t.starts_with("RTSP/1.0 200") && t.contains("m=") { add("net.rtsp-open", "DESCRIBE → 200".into()) }
        }
        "ajp" => if ask(to, &[0x12, 0x34, 0, 1, 10], wait, 16).starts_with(&[b'A', b'B', 0, 1, 9]) { add("net.ajp", "CPING → CPONG".into()) },
        "adb" => if ask(to, &adb_hello(), wait, 512).starts_with(b"CNXN") { out.push(Finding::of("net.debug-open", place).param("name", "Android Debug Bridge").evidence("CNXN → CNXN")) },
        "socks" if active => if ask(to, &[5, 1, 0], wait, 8).starts_with(&[5, 0]) { add("net.proxy-open", "SOCKS5: no authentication".into()) },
        "modbus" if active => {
            let r = ask(to, &[0, 1, 0, 0, 0, 5, 1, 0x2b, 14, 1, 0], wait, 256);
            if r.len() > 8 && r[..4] == [0, 1, 0, 0] && r[7] & 0x7f == 0x2b { out.push(Finding::of("net.industrial", place).param("name", "Modbus").evidence(clean(&r[8..]))) }
        }
        "s7" if active => if ask(to, &[3, 0, 0, 22, 17, 0xe0, 0, 0, 0, 1, 0, 0xc0, 1, 10, 0xc1, 2, 1, 0, 0xc2, 2, 1, 2], wait, 64).get(5) == Some(&0xd0) { out.push(Finding::of("net.industrial", place).param("name", "S7comm").evidence("COTP CR → CC")) },
        "enip" if active => {
            let mut q = vec![0x63, 0];
            q.resize(24, 0);
            let r = ask(to, &q, wait, 512);
            if r.len() > 24 && r[..2] == [0x63, 0] { out.push(Finding::of("net.industrial", place).param("name", "EtherNet/IP").evidence(clean(&r[24..]))) }
        }
        "jdwp" => if ask(to, b"JDWP-Handshake", wait, 32).starts_with(b"JDWP-Handshake") { out.push(Finding::of("net.debug-open", place).param("name", "Java (JDWP)").evidence("JDWP-Handshake")) },
        _ => {}
    }
    if s.http {
        let list: Vec<_> = CONSOLES.iter().filter(|c| !(c.2 == "CouchDB" && s.name == "couchdb")).collect();
        // A few at a time, so that a slow server does not hold up the scan.
        let pages: Vec<String> = list.chunks(4).flat_map(|part| std::thread::scope(|x| part.iter().map(|c| x.spawn(|| get(c.0))).collect::<Vec<_>>().into_iter().map(|t| t.join().unwrap_or_default()).collect::<Vec<_>>())).collect();
        for ((path, sign, name), t) in list.into_iter().zip(pages) {
            if !t.starts_with("HTTP/1.1 200") && !t.starts_with("HTTP/1.0 200") || !t.contains(sign) { continue }
            let rule = if matches!(*name, "DevTools" | "Node.js debugger") { "net.debug-open" } else if *name == "CouchDB" { "net.couchdb-open" } else { "net.admin-open" };
            out.push(Finding::of(rule, place).param("name", name).param("key", name).evidence(format!("GET {path} → 200")));
            if rule == "net.debug-open" { break }
        }
        if active && !s.tls {
            // Asked to connect to itself: nobody else is reached.
            let t = ask(to, format!("CONNECT 127.0.0.1:{} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", to.port()).as_bytes(), wait, 512);
            if t.starts_with(b"HTTP/1.1 200") || t.starts_with(b"HTTP/1.0 200") {
                let again = ask(to, b"CONNECT 127.0.0.1:1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", wait, 512);
                // A server that says 200 to everything is no proxy: port 1 has nobody.
                if !again.starts_with(b"HTTP/1.1 200") && !again.starts_with(b"HTTP/1.0 200") { out.push(Finding::of("net.proxy-open", place).evidence("CONNECT → 200")) }
            }
        }
    }
    if !s.products.is_empty() && !s.http && !matches!(s.name.as_str(), "ssh" | "mysql") { out.push(Finding::of("net.version-shown", place).evidence(&s.banner)) }
    out
}

/// Products only a question of their own tells: SQL Server, Oracle, BIND, ZooKeeper.
pub fn version(to: SocketAddr, name: &str, wait: Duration) -> Option<(String, String)> {
    match name {
        "mssql" => {
            // Prelogin: version, encryption, end.
            let q = [0x12, 1, 0, 26, 0, 0, 1, 0, 0, 0, 11, 0, 6, 1, 0, 17, 0, 1, 0xff, 9, 0, 0, 0, 0, 0, 2];
            let r = ask(to, &q, wait, 512);
            let b = r.get(8..)?;
            if r[0] != 4 || b.first() != Some(&0) { return None }
            let at = u16::from_be_bytes([*b.get(1)?, *b.get(2)?]) as usize;
            Some(("microsoft sql server".into(), format!("{}.{}.{}", b.get(at)?, b.get(at + 1)?, u16::from_be_bytes([*b.get(at + 2)?, *b.get(at + 3)?]))))
        }
        "oracle" => {
            let d = b"(DESCRIPTION=(CONNECT_DATA=(COMMAND=version)))";
            let mut q = vec![0, 58 + d.len() as u8, 0, 0, 1, 0, 0, 0, 1, 0x36, 1, 0x2c, 0, 0, 8, 0, 0x7f, 0xff, 0x7f, 8, 0, 0, 0, 1, 0, d.len() as u8, 0, 58, 0, 0, 0, 0];
            q.resize(58, 0);
            q.extend(d);
            let t = String::from_utf8_lossy(&ask(to, &q, wait, 4096)).into_owned();
            let v = t.split("Version ").nth(1)?.split(|c: char| !c.is_ascii_digit() && c != '.').next()?.to_string();
            (v.contains('.')).then_some(("oracle database".into(), v))
        }
        "zookeeper" => {
            let t = String::from_utf8_lossy(&ask(to, b"srvr", wait, 1024)).into_owned();
            Some(("zookeeper".into(), t.strip_prefix("Zookeeper version: ")?.split(['-', ',']).next()?.trim().into()))
        }
        _ => None,
    }
}

// ── SMB 2 ──
fn smb2_hello() -> Vec<u8> {
    let mut b = vec![0xfe, b'S', b'M', b'B', 64, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0];
    b.resize(64, 0);
    b.extend([36, 0, 2, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
    b.extend(crate::util::random_bytes::<16>());
    b.extend([0; 8]);
    b.extend([2, 2, 0x10, 2]);
    let mut out = (b.len() as u32).to_be_bytes().to_vec();
    out.extend(b);
    out
}
fn smb_unsigned(r: &[u8]) -> bool {
    r.len() > 72 && &r[4..8] == b"\xfeSMB" && r[12..16] == [0; 4] && r[68] == 65 && r[70] & 2 == 0
}

// ── LDAP ──
fn ber(tag: u8, parts: &[&[u8]]) -> Vec<u8> {
    let body = parts.concat();
    let mut out = vec![tag];
    if body.len() < 128 { out.push(body.len() as u8) } else { out.push(0x82); out.extend((body.len() as u16).to_be_bytes()) }
    out.extend(body);
    out
}
fn ldap_search(id: u8, base: &[u8], scope: u8, attribute: &[u8]) -> Vec<u8> {
    ber(0x30, &[&[2, 1, id], &ber(0x63, &[&ber(4, &[base]), &[10, 1, scope, 10, 1, 0, 2, 1, 1, 2, 1, 5, 1, 1, 0], &ber(0x87, &[b"objectClass"]), &ber(0x30, &[&ber(4, &[attribute])])])])
}
/// Signs in as nobody and asks for one entry below the first naming context.
fn ldap_open(to: SocketAddr, wait: Duration) -> Option<String> {
    let mut s = tls::dial(to, wait)?;
    let mut turn = |q: &[u8]| -> Option<Vec<u8>> {
        s.write_all(q).ok()?;
        let mut b = vec![0u8; 8192];
        let n = s.read(&mut b).ok()?;
        b.truncate(n);
        Some(b)
    };
    let bound = turn(&[0x30, 12, 2, 1, 1, 0x60, 7, 2, 1, 3, 4, 0, 0x80, 0])?;
    if !bound.windows(4).any(|w| w[0] == 0x61 && w[2..] == [10, 1]) || !bound.windows(3).any(|w| w == [10, 1, 0]) { return None }
    let root = turn(&ldap_search(2, b"", 0, b"namingContexts"))?;
    let at = root.windows(14).position(|w| w == b"namingContexts")? + 14;
    // The set (0x31) of values (0x04), the first of them.
    let v = at + root.get(at..)?.iter().position(|b| *b == 4)?;
    let size = *root.get(v + 1)? as usize;
    let base = root.get(v + 2..v + 2 + size)?.to_vec();
    let found = turn(&ldap_search(3, &base, 2, b"1.1"))?;
    // Message id 3, then a search result entry.
    found.windows(4).any(|w| w == [2, 1, 3, 0x64]).then(|| String::from_utf8_lossy(&base).into_owned())
}

// ── MySQL ──
/// Signs in as root with an empty password, and does nothing with it.
fn mysql_open(to: SocketAddr, wait: Duration) -> bool {
    let go = || -> Option<bool> {
        let mut s = tls::dial(to, wait)?;
        let mut b = [0u8; 1024];
        if s.read(&mut b).ok()? < 6 || b[4] != 10 { return None }
        let mut p = 0x0008_8201u32.to_le_bytes().to_vec();
        p.extend(0x0100_0000u32.to_le_bytes());
        p.push(33);
        p.extend([0; 23]);
        p.extend(b"root\x00\x00mysql_native_password\x00");
        let mut m = (p.len() as u32).to_le_bytes()[..3].to_vec();
        m.push(1);
        m.extend(p);
        s.write_all(&m).ok()?;
        let n = s.read(&mut b).ok()?;
        if n < 5 { return None }
        if b[4] == 0xfe {
            s.write_all(&[0, 0, 0, b[3] + 1]).ok()?;
            if s.read(&mut b).ok()? < 5 { return None }
        }
        Some(b[4] == 0)
    };
    go().unwrap_or(false)
}

// ── Sun RPC ──
fn number(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?))
}
/// One call; the result after the header when it was accepted.
fn rpc(to: SocketAddr, program: u32, version: u32, procedure: u32, args: &[u32], wait: Duration) -> Option<Vec<u8>> {
    let call: Vec<u8> = [0x5ec, 0, 2, program, version, procedure, 0, 0, 0, 0].iter().chain(args).flat_map(|n| n.to_be_bytes()).collect();
    let mut m = (0x8000_0000 | call.len() as u32).to_be_bytes().to_vec();
    m.extend(call);
    let r = ask(to, &m, wait, 16384);
    let b = r.get(4..)?;
    (number(b, 0) == Some(0x5ec) && number(b, 4) == Some(1) && number(b, 8) == Some(0)).then_some(())?;
    let at = 20 + number(b, 16)? as usize;
    (number(b, at) == Some(0)).then(|| b[at + 4..].to_vec())
}
/// NFS folders given to everybody.
fn exports(to: SocketAddr, wait: Duration) -> Option<Vec<String>> {
    let port = number(&rpc(to, 100_000, 2, 3, &[100_005, 3, 6, 0], wait)?, 0).filter(|p| (1..65536).contains(p))?;
    Some(open_exports(&rpc(SocketAddr::new(to.ip(), port as u16), 100_005, 3, 5, &[], wait)?))
}
fn open_exports(b: &[u8]) -> Vec<String> {
    let (mut at, mut out) = (0, vec![]);
    let text = |at: &mut usize| -> Option<String> {
        let n = number(b, *at)? as usize;
        let t = String::from_utf8_lossy(b.get(*at + 4..*at + 4 + n)?).into_owned();
        *at += 4 + n.div_ceil(4) * 4;
        Some(t)
    };
    let mut go = || -> Option<()> {
        while number(b, at)? == 1 {
            at += 4;
            let folder = text(&mut at)?;
            let mut who = vec![];
            while number(b, at)? == 1 { at += 4; who.push(text(&mut at)?) }
            at += 4;
            if who.is_empty() || who.iter().any(|w| ["*", "0.0.0.0/0", "(everyone)", "0.0.0.0/0.0.0.0"].contains(&w.as_str())) { out.push(folder) }
            if out.len() > 50 { break }
        }
        Some(())
    };
    let _ = go();
    out
}
fn adb_hello() -> Vec<u8> {
    let data = b"host::\x00";
    let mut m = b"CNXN".to_vec();
    for n in [0x0100_0000u32, 4096, data.len() as u32, data.iter().map(|b| *b as u32).sum(), u32::from_le_bytes(*b"CNXN") ^ u32::MAX] { m.extend(n.to_le_bytes()) }
    m.extend(data);
    m
}

// ── questions by UDP ──
fn udp(to: SocketAddr, q: &[u8], wait: Duration) -> Option<Vec<u8>> {
    let s = UdpSocket::bind(if to.is_ipv4() { "0.0.0.0:0" } else { "[::]:0" }).ok()?;
    s.set_read_timeout(Some(wait)).ok()?;
    s.send_to(q, to).ok()?;
    let mut b = [0u8; 4096];
    let (n, from) = s.recv_from(&mut b).ok()?;
    (from.ip() == to.ip()).then(|| b[..n].to_vec())
}
fn dns_question(name: &str, kind: u16, class: u16, recursive: bool) -> Vec<u8> {
    let mut q = vec![0x5e, 0xc1, u8::from(recursive), 0, 0, 1, 0, 0, 0, 0, 0, 0];
    for l in name.trim_matches('.').split('.').filter(|l| !l.is_empty() && l.len() < 64) { q.push(l.len() as u8); q.extend(l.bytes()) }
    q.push(0);
    q.extend(kind.to_be_bytes());
    q.extend(class.to_be_bytes());
    q
}
/// Good answers in a reply, 0 for a refusal.
fn answers(r: &[u8]) -> u16 {
    if r.len() < 12 || r[..2] != [0x5e, 0xc1] || r[2] & 0x80 == 0 || r[3] & 15 != 0 { 0 } else { u16::from_be_bytes([r[6], r[7]]) }
}
fn transfer(to: SocketAddr, domain: &str, wait: Duration) -> bool {
    let q = dns_question(domain, 252, 1, false);
    let mut m = (q.len() as u16).to_be_bytes().to_vec();
    m.extend(q);
    answers(ask(to, &m, wait, 4096).get(2..).unwrap_or(&[])) > 0
}

/// What a computer answers by UDP, and its name server's zones. Also products with their versions.
pub fn datagrams(host: &str, ip: std::net::IpAddr, active: bool, wait: Duration) -> (Vec<Finding>, Vec<Product>) {
    datagrams_at(host, ip, active, !super::network::private_ip(ip), wait, |port| SocketAddr::new(ip, port))
}
type Product = (String, String, String);
/// `at` says where a usual port is reached: a test has its own ports.
fn datagrams_at(host: &str, ip: std::net::IpAddr, active: bool, public: bool, wait: Duration, at: impl Fn(u16) -> SocketAddr + Sync) -> (Vec<Finding>, Vec<Product>) {
    let place = |port| super::network::at(host, port);
    let (mut out, mut products) = (vec![], vec![]);
    std::thread::scope(|s| {
        let names = s.spawn(|| udp(at(137), &netbios_question(), wait));
        let ssdp = s.spawn(|| public.then(|| udp(at(1900), b"M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 1\r\nST: upnp:rootdevice\r\n\r\n", wait)).flatten());
        let tftp = s.spawn(|| udp(at(69), b"\x00\x01seccheck-no-such-file\x00octet\x00", wait));
        let ipmi = s.spawn(|| udp(at(623), &[6, 0, 0xff, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0x20, 0x18, 0xc8, 0x81, 0, 0x38, 0x8e, 4, 0xb5], wait));
        let ntp = s.spawn(|| active.then(|| { let mut q = vec![0x17, 0, 3, 0x2a]; q.resize(48, 0); udp(at(123), &q, wait) }).flatten());
        let bind = s.spawn(|| udp(at(53), &dns_question("version.bind", 16, 3, false), wait));
        let resolver = s.spawn(|| public.then(|| udp(at(53), &dns_question("example.com", 1, 1, true), wait)).flatten());
        if let Some(n) = names.join().ok().flatten().and_then(|r| netbios_names(&r)) { out.push(Finding::of("net.netbios", place(137)).evidence(n)) }
        if ssdp.join().ok().flatten().is_some_and(|r| r.starts_with(b"HTTP/1.1 200")) { out.push(Finding::of("net.upnp", place(1900)).evidence("M-SEARCH → 200")) }
        if tftp.join().ok().flatten().is_some_and(|r| r.len() >= 4 && r[0] == 0 && matches!(r[1], 3 | 5)) { out.push(Finding::of("net.tftp", place(69)).evidence("RRQ → answer")) }
        if ipmi.join().ok().flatten().is_some_and(|r| r.starts_with(&[6, 0, 0xff, 7])) { out.push(Finding::of("net.ipmi", place(623)).evidence("Get Channel Authentication Capabilities → answer")) }
        if ntp.join().ok().flatten().is_some_and(|r| r.len() > 8 && r[0] & 0x87 == 0x87 && r[3] == 0x2a && r[4] >> 4 == 0) { out.push(Finding::of("net.ntp-monlist", place(123)).evidence("MON_GETLIST_1 → list")) }
        if let Some(r) = bind.join().ok().flatten().filter(|r| answers(r) > 0) {
            let t = clean(&r[30.min(r.len())..]);
            static V: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
            if let Some(v) = V.get_or_init(|| regex::Regex::new(r"(\d+\.\d+\.\d+(?:-P\d+)?)").unwrap()).captures(&t) {
                products.push(("bind".to_string(), v[1].to_string(), place(53)));
                out.push(Finding::of("net.version-shown", place(53)).evidence(format!("version.bind: {t}")));
            }
        }
        if resolver.join().ok().flatten().is_some_and(|r| answers(&r) > 0 && r[3] & 0x80 != 0) { out.push(Finding::of("net.dns-resolver", place(53)).evidence("example.com (RD) → answer")) }
    });
    // The zones a name server would have: the domain of the computer's own name.
    let own = if host.parse::<std::net::IpAddr>().is_ok() { reverse(at(53), ip, wait).unwrap_or_default() } else { host.to_string() };
    let parts: Vec<&str> = own.trim_end_matches('.').split('.').collect();
    for n in 0..parts.len().saturating_sub(1).min(3) {
        let zone = parts[n..].join(".");
        if transfer(at(53), &zone, wait) {
            out.push(Finding::of("net.dns-transfer", place(53)).param("name", &zone).evidence(format!("AXFR {zone} → records")));
            break;
        }
    }
    (out, products)
}
/// The name of an address, asked of the server itself.
fn reverse(to: SocketAddr, ip: std::net::IpAddr, wait: Duration) -> Option<String> {
    let std::net::IpAddr::V4(a) = ip else { return None };
    let o = a.octets();
    let q = dns_question(&format!("{}.{}.{}.{}.in-addr.arpa", o[3], o[2], o[1], o[0]), 12, 1, true);
    let r = udp(to, &q, wait).filter(|r| answers(r) > 0)?;
    // The answer follows the question: a pointer, type, class, time, length.
    let (mut at, mut out) = (q.len() + 12, vec![]);
    while let Some(n) = r.get(at).map(|n| *n as usize).filter(|n| *n > 0 && *n < 64) {
        out.push(String::from_utf8_lossy(r.get(at + 1..at + 1 + n)?).into_owned());
        at += n + 1;
    }
    (out.len() > 1).then(|| out.join("."))
}
fn netbios_question() -> Vec<u8> {
    let mut q = vec![0x5e, 0xc1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 32, b'C', b'K'];
    q.extend([b'A'; 30]);
    q.extend([0, 0, 0x21, 0, 1]);
    q
}
fn netbios_names(r: &[u8]) -> Option<String> {
    let n = *r.get(56)? as usize;
    let l: Vec<String> = (0..n.min(20)).filter_map(|i| r.get(57 + i * 18..57 + i * 18 + 15)).map(|b| String::from_utf8_lossy(b).trim().to_string()).filter(|t| !t.is_empty() && t.is_ascii()).collect();
    (!l.is_empty()).then(|| { let mut l = l; l.dedup(); l.join(", ") })
}

#[cfg(test)]
mod tests {
    use super::super::probes::{self, tests::fake};
    use super::*;
    const W: Duration = Duration::from_millis(1500);
    fn run(first: bool, answers: Vec<Vec<u8>>, name: &str, active: bool, http: bool) -> Vec<String> {
        let at = fake(first, answers);
        let s = Service { name: name.into(), http, ..Default::default() };
        probes::check(at, "localhost", "x", &s, active, W).into_iter().map(|f| f.rule).collect()
    }
    fn t(l: &[&str]) -> Vec<Vec<u8>> {
        l.iter().map(|s| s.as_bytes().to_vec()).collect()
    }

    #[test]
    fn mail() {
        let open = t(&["220 mx\r\n", "250 STARTTLS\r\n", "250 ok\r\n", "250 ok\r\n", "250 ok\r\n"]);
        assert_eq!(run(true, open.clone(), "smtp", true, false), ["net.mail-vrfy", "net.mail-relay"]);
        assert_eq!(run(true, open, "smtp", false, false), ["net.mail-vrfy"]);
        assert!(run(true, t(&["220 mx\r\n", "250 STARTTLS\r\n", "250 ok\r\n", "554 no relay\r\n", "250 ok\r\n"]).into_iter().enumerate().map(|(i, a)| if i == 2 { b"252 maybe\r\n".to_vec() } else { a }).collect(), "smtp", true, false).is_empty());
    }
    #[test]
    fn without_signing_in() {
        assert_eq!(run(false, vec![vec![0x84, 0, 0, 0, 2, 0, 0, 0, 0]], "cassandra", false, false), ["net.cassandra-open"]);
        assert!(run(false, vec![vec![0x84, 0, 0, 0, 3, 0, 0, 0, 0]], "cassandra", false, false).is_empty());
        assert_eq!(run(false, vec![b"R\x00\x00\x00\x08\x00\x00\x00\x00".to_vec()], "postgresql", true, false), ["net.postgres-open"]);
        assert!(run(false, vec![b"R\x00\x00\x00\x08\x00\x00\x00\x00".to_vec()], "postgresql", false, false).is_empty());
        let mut hello = vec![5, 0, 0, 0, 10];
        hello.extend(b"8.0\x00");
        assert_eq!(run(true, vec![hello.clone(), vec![1, 0, 0, 2, 0xfe], vec![7, 0, 0, 4, 0]], "mysql", true, false), ["net.mysql-open"]);
        assert!(run(true, vec![hello, vec![1, 0, 0, 2, 0xff]], "mysql", true, false).is_empty());
        assert_eq!(run(false, vec![vec![1, 0]], "x11", false, false), ["net.x11-open"]);
        assert_eq!(run(false, t(&["Zookeeper version: 3.4.6-15, built\n"]), "zookeeper", false, false), ["net.zookeeper-open"]);
        assert_eq!(run(false, t(&["RTSP/1.0 200 OK\r\n\r\nm=video"]), "rtsp", false, false), ["net.rtsp-open"]);
        assert_eq!(run(false, vec![vec![b'A', b'B', 0, 1, 9]], "ajp", false, false), ["net.ajp"]);
        assert_eq!(run(false, t(&["JDWP-Handshake"]), "jdwp", false, false), ["net.debug-open"]);
        assert_eq!(run(false, vec![vec![0, 1, 0, 0, 0, 3, 1, 0xab, 1]], "modbus", true, false), ["net.industrial"]);
        assert_eq!(run(false, vec![vec![5, 0]], "socks", true, false), ["net.proxy-open"]);
        assert_eq!(run(false, t(&["HTTP/1.1 200 OK\r\n\r\n[{\"TaggedAddresses\":{}}]"]), "http", false, true), ["net.admin-open"]);
        assert!(run(false, t(&["HTTP/1.1 200 OK\r\n\r\nhello"]), "http", true, true).is_empty());
    }
    #[test]
    fn smb_and_ldap() {
        let mut r = vec![0, 0, 0, 80, 0xfe, b'S', b'M', b'B', 64, 0, 0, 0, 0, 0, 0, 0];
        r.resize(68, 0);
        r.extend([65, 0, 1, 0, 2, 2]);
        assert!(smb_unsigned(&r));
        r[70] = 3;
        assert!(!smb_unsigned(&r));
        assert_eq!(smb2_hello().len(), 4 + 64 + 36 + 4);
        let entry = ber(0x30, &[&[2, 1, 2], &ber(0x64, &[&[4, 0], &ber(0x30, &[&ber(0x30, &[&ber(4, &[b"namingContexts"]), &ber(0x31, &[&ber(4, &[b"dc=a,dc=kr"])])])])])]);
        let one = ber(0x30, &[&[2, 1, 3], &ber(0x64, &[&ber(4, &[b"dc=a,dc=kr"]), &[0x30, 0]])]);
        let bound = vec![0x30, 12, 2, 1, 1, 0x61, 7, 10, 1, 0, 4, 0, 4, 0];
        assert_eq!(run(false, vec![bound.clone(), entry.clone(), one], "ldap", false, false), ["net.ldap-anonymous"]);
        assert!(run(false, vec![bound, entry, vec![0x30, 12, 2, 1, 3, 0x65, 7, 10, 1, 1, 4, 0, 4, 0]], "ldap", false, false).is_empty());
    }
    #[test]
    fn rpc_and_names() {
        let w = |l: &[u32]| l.iter().flat_map(|n| n.to_be_bytes()).collect::<Vec<u8>>();
        let mut b = w(&[1, 4]);
        b.extend(b"/srv");
        b.extend(w(&[0, 1, 5]));
        b.extend(b"/home\x00\x00\x00");
        b.extend(w(&[1, 8]));
        b.extend(b"10.0.0.5");
        b.extend(w(&[0, 0]));
        assert_eq!(open_exports(&b), ["/srv"]);
        assert_eq!(netbios_question().len(), 50);
        let mut r = vec![0; 56];
        r.push(1);
        r.extend(b"OFFICE-PC      \x00\x04\x00");
        assert_eq!(netbios_names(&r).as_deref(), Some("OFFICE-PC"));
        let q = dns_question("a.kr", 252, 1, false);
        assert_eq!(&q[12..], b"\x01a\x02kr\x00\x00\xfc\x00\x01");
        assert_eq!((answers(&[0x5e, 0xc1, 0x84, 0, 0, 1, 0, 3, 0, 0, 0, 0]), answers(&[0x5e, 0xc1, 0x84, 5, 0, 1, 0, 3, 0, 0, 0, 0])), (3, 0));
    }
    /// A computer that answers everything it is asked by UDP, and gives its zone away.
    #[test]
    fn everything_by_udp() {
        let answer = |r: Vec<u8>| {
            let s = UdpSocket::bind("127.0.0.1:0").unwrap();
            let at = s.local_addr().unwrap();
            std::thread::spawn(move || { let mut b = [0u8; 512]; while let Ok((_, from)) = s.recv_from(&mut b) { let _ = s.send_to(&r, from); } });
            at
        };
        let mut names = vec![0; 56];
        names.push(1);
        names.extend(b"OFFICE-PC      \x00\x04\x00");
        let mut ntp = vec![0xd7, 0, 3, 0x2a, 0, 6, 0, 72];
        ntp.resize(80, 0);
        let mut dns = vec![0x5e, 0xc1, 0x85, 0x80, 0, 1, 0, 1, 0, 0, 0, 0];
        dns.extend(b"\x07version\x04bind\x00\x00\x10\x00\x03\xc0\x0c\x00\x10\x00\x03\x00\x00\x00\x00\x00\x07\x069.16.1");
        let zone = fake(false, vec![vec![0, 12, 0x5e, 0xc1, 0x84, 0, 0, 1, 0, 3, 0, 0, 0, 0]]);
        let ports = std::collections::HashMap::from([(137, answer(names)), (1900, answer(b"HTTP/1.1 200 OK\r\n\r\n".to_vec())), (69, answer(b"\x00\x05\x00\x01no\x00".to_vec())), (623, answer(vec![6, 0, 0xff, 7, 0])), (123, answer(ntp)), (53, answer(dns))]);
        let ip = "127.0.0.1".parse().unwrap();
        let ask = |active, public| { let (f, p) = datagrams_at("ns.shop.test", ip, active, public, W, |port| ports[&port]); (f.into_iter().map(|f| f.rule).collect::<std::collections::BTreeSet<_>>(), p) };
        let (rules, products) = ask(true, true);
        assert_eq!(rules.into_iter().collect::<Vec<_>>(), ["net.dns-resolver", "net.ipmi", "net.netbios", "net.ntp-monlist", "net.tftp", "net.upnp", "net.version-shown"]);
        assert_eq!(products[0].1, "9.16.1");
        // Inside a private network a resolver and UPnP are as they should be; without permission no monlist.
        let (rules, _) = ask(false, false);
        assert!(!["net.dns-resolver", "net.upnp", "net.ntp-monlist"].iter().any(|r| rules.contains(*r)), "{rules:?}");
        assert!(transfer(zone, "shop.test", W));
    }
    #[test]
    fn versions() {
        let r = vec![4, 1, 0, 0, 0, 0, 1, 0, 0, 0, 11, 0, 6, 1, 0, 17, 0, 1, 0xff, 15, 0, 0x07, 0xd0, 0, 0, 2];
        assert_eq!(version(fake(false, vec![r]), "mssql", W), Some(("microsoft sql server".into(), "15.0.2000".into())));
        assert_eq!(version(fake(false, t(&["xx(VSNNUM=1)TNSLSNR for Linux: Version 19.0.0.0.0 - Production"])), "oracle", W), Some(("oracle database".into(), "19.0.0.0.0".into())));
    }
}
