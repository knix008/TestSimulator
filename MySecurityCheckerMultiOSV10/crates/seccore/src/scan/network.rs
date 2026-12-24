//! Computers on a network: which are there, which ports are open, what answers and how safe that is.
use super::{probes, probes_more, tls, Job};
use crate::catalog;
use crate::error::{err, Error, Result};
use crate::model::{Confidence, Finding};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

pub const MOST: usize = 4096;
/// The ports looked at normally: what computers, servers, devices and developers leave open.
pub const COMMON: &[u16] = &[
    21, 22, 23, 25, 53, 80, 81, 88, 102, 110, 111, 113, 135, 139, 143, 161, 179, 199, 389, 443, 444, 445, 465, 500, 502, 512, 513, 514, 515, 548, 554, 587, 593, 631, 636, 873, 902, 989, 990, 993, 995, 1025, 1080, 1099, 1194, 1433, 1434, 1521, 1723, 1883, 2049, 2082, 2083, 2181, 2222, 2375, 2376, 2379, 2380, 3000, 3128,
    3268, 3306, 3389, 3690, 4000, 4200, 4369, 4443, 4444, 4848, 5000, 5001, 5005, 5060, 5173, 5432, 5555, 5601, 5672, 5900, 5901, 5902, 5903, 5984, 5985, 5986, 6000, 6379, 6443, 7001, 7077, 7474, 8000, 8001, 8008, 8009, 8080, 8081, 8086, 8088, 8089, 8161, 8443, 8500, 8883, 8888, 8983, 9000, 9001, 9042, 9090, 9092, 9100, 9200, 9229, 9300, 9418, 9443, 10000, 10250, 10255, 11211, 11434, 15672, 25565, 27017, 27018, 32400, 44818, 50000, 50070, 61616,
];

/// "192.168.0.0/24, 10.0.0.5-20, server.local" → one entry per computer.
pub fn hosts(text: &str) -> Result<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    let bad = |p: &str| Error::new("address", p);
    for p in text.split([',', ';', ' ', '\n', '\t', '\r']).filter(|p| !p.is_empty()) {
        if let Some((a, bits)) = p.split_once('/') {
            let ip: Ipv4Addr = a.parse().map_err(|_| bad(p))?;
            let bits: u32 = bits.parse().ok().filter(|b| *b <= 32).ok_or_else(|| bad(p))?;
            if bits < 20 { return err("too-many", p) }
            let size = 1u32 << (32 - bits);
            let first = u32::from(ip) & !(size - 1);
            // Without the network's own address and the broadcast address.
            let range = if size > 2 { first + 1..first + size - 1 } else { first..first + size };
            out.extend(range.map(|n| Ipv4Addr::from(n).to_string()));
        } else if let Some((a, b)) = p.split_once('-').filter(|(a, _)| a.parse::<Ipv4Addr>().is_ok()) {
            let from: Ipv4Addr = a.parse().map_err(|_| bad(p))?;
            let to = match b.parse::<u8>() {
                Ok(n) => { let o = from.octets(); Ipv4Addr::new(o[0], o[1], o[2], n) }
                Err(_) => b.parse().map_err(|_| bad(p))?,
            };
            if to < from { return Err(bad(p)) }
            if u32::from(to) - u32::from(from) >= MOST as u32 { return err("too-many", p) }
            out.extend((u32::from(from)..=u32::from(to)).map(|n| Ipv4Addr::from(n).to_string()));
        } else if p.parse::<IpAddr>().is_ok() || (p.len() < 254 && p.chars().all(|c| c.is_ascii_alphanumeric() || "-._".contains(c)) && !p.starts_with('-') && !p.chars().all(|c| c.is_ascii_digit() || c == '.')) {
            out.push(p.to_string());
        } else {
            return Err(bad(p));
        }
        if out.len() > MOST { return err("too-many", p) }
    }
    let mut seen = std::collections::HashSet::new();
    out.retain(|h| seen.insert(h.clone()));
    if out.is_empty() { err("address", text) } else { Ok(out) }
}

pub fn private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => a.is_private() || a.is_loopback() || a.is_link_local() || (a.octets()[0] == 100 && (64..128).contains(&a.octets()[1])),
        IpAddr::V6(a) => a.to_ipv4_mapped().map(|m| private_ip(m.into())).unwrap_or(a.is_loopback() || (a.segments()[0] & 0xfe00) == 0xfc00 || (a.segments()[0] & 0xffc0) == 0xfe80),
    }
}
/// Whether everything a name stands for is on a private network. A name nobody knows is not public either.
pub fn private(host: &str) -> bool {
    let host = host.trim_matches(['[', ']']);
    match host.parse::<IpAddr>() {
        Ok(ip) => private_ip(ip),
        Err(_) => (host, 0).to_socket_addrs().map(|mut l| l.all(|a| private_ip(a.ip()))).unwrap_or(true),
    }
}

pub fn ports(text: &str) -> Result<Vec<u16>> {
    match text.trim() {
        "" | "common" => return Ok(COMMON.to_vec()),
        "all" => return Ok((1..=65535).collect()),
        _ => {}
    }
    let mut out = Vec::new();
    for p in text.split([',', ' ', ';']).filter(|p| !p.is_empty()) {
        let (a, b) = p.split_once('-').unwrap_or((p, p));
        match (a.parse::<u16>(), b.parse::<u16>()) {
            (Ok(a), Ok(b)) if a > 0 && a <= b => out.extend(a..=b),
            _ => return err("port", p),
        }
    }
    out.sort();
    out.dedup();
    Ok(out)
}

#[derive(PartialEq)]
enum Door {
    Open,
    /// Nobody there at this port, but a computer said so.
    Closed,
    Silent,
}
fn knock(to: SocketAddr, wait: Duration) -> Door {
    match TcpStream::connect_timeout(&to, wait) {
        Ok(_) => Door::Open,
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => Door::Closed,
        Err(_) => Door::Silent,
    }
}

pub fn scan(job: &Job) -> Result<()> {
    let list = hosts(&job.target.address)?;
    let ports = ports(job.target.text("ports"))?;
    let wait = Duration::from_millis(job.target.number("timeout", 700, 100, 10_000));
    job.step("resolve", 0, list.len());
    // Named once: the address checked here is the address scanned.
    let mut places: Vec<(String, IpAddr)> = job.pool(16, list.clone(), |_, h| {
        let ip = h.parse().ok().or_else(|| (h.as_str(), 0).to_socket_addrs().ok()?.min_by_key(|a| a.is_ipv6()).map(|a| a.ip()));
        if ip.is_none() { job.note("dns", &h) }
        ip.map(|ip| (h, ip))
    });
    if !job.target.authorized && places.iter().any(|p| !private_ip(p.1)) { return err("not-authorized", &job.target.address) }
    if places.is_empty() { return err("dns", &job.target.address) }
    places.sort_by_key(|p| p.1);
    if places.len() > 8 {
        let total = places.len();
        places = job.pool(job.threads, places, |n, p| {
            job.step("discover", n, total);
            [443, 80, 445, 22, 135, 3389, 53, 62078, 8080, 5353].iter().any(|port| knock(SocketAddr::new(p.1, *port), wait) != Door::Silent).then_some(p)
        });
        job.check()?;
        places.sort_by_key(|p| p.1);
    }
    let mut knocks = Vec::with_capacity(places.len() * ports.len());
    for port in &ports {
        for p in &places { knocks.push((p.clone(), *port)) }
    }
    let total = knocks.len();
    let mut open = job.pool(job.threads, knocks, |n, (p, port)| {
        if n % 32 == 0 { job.step("ports", n, total) }
        (knock(SocketAddr::new(p.1, port), wait) == Door::Open).then_some((p, port))
    });
    job.check()?;
    open.sort_by_key(|(p, port)| (p.1, *port));
    for (h, ip) in &places {
        let mine: Vec<String> = open.iter().filter(|(p, _)| p.0 == *h).map(|(_, port)| port.to_string()).collect();
        if !mine.is_empty() || places.len() <= 8 { job.asset("host", h, "", ip.to_string(), mine.join(", ")) }
    }
    for r in catalog::all().order.iter().filter(|r| r.starts_with("net.")) {
        if job.target.active() || !probes_more::ACTIVE.contains(&r.as_str()) { job.looked(r) }
    }
    if open.is_empty() { job.note("nothing-open", &job.target.address) }
    let slow = Duration::from_millis(3000).max(wait);
    let total = open.len();
    let mut software = job.pool(16.min(job.threads), open, |n, ((host, ip), port)| {
        job.step("services", n, total);
        Some(service(job, &host, ip, port, slow))
    });
    job.check()?;
    job.step("datagrams", 0, places.len());
    software.extend(job.pool(16.min(job.threads), places.clone(), |n, (host, ip)| {
        job.step("datagrams", n, places.len());
        let (found, products) = probes_more::datagrams(&host, ip, job.target.active() && job.on("net.ntp-monlist"), wait);
        job.add_all(found);
        Some(products)
    }));
    job.check()?;
    if job.target.active() && job.on("net.snmp-public") {
        for (host, ip) in &places {
            job.check()?;
            if let Some(about) = probes::snmp_public(SocketAddr::new(*ip, 161), wait) {
                job.add(Finding::of("net.snmp-public", at(host, 161)).evidence(about));
            }
        }
    }
    job.look_up_software(&software.into_iter().flatten().collect::<Vec<_>>(), "vuln.service")
}
pub fn at(host: &str, port: u16) -> String {
    if host.contains(':') { format!("[{host}]:{port}") } else { format!("{host}:{port}") }
}

/// One open port; the products with a version, to look up later.
pub fn service(job: &Job, host: &str, ip: IpAddr, port: u16, wait: Duration) -> Vec<(String, String, String)> {
    let to = SocketAddr::new(ip, port);
    let place = at(host, port);
    let s = probes::identify(to, host, wait);
    job.announced(&place, &s.banner);
    let first = s.products.first().cloned().unwrap_or_default();
    job.asset("port", if s.name.is_empty() { "?" } else { &s.name }, format!("{} {}", first.0, first.1).trim(), &place, s.banner.lines().next().unwrap_or(""));
    // The one test that goes beyond asking, by service.
    let rule = match s.name.as_str() { "ftp" => "net.ftp-anonymous", "smtp" => "net.mail-relay", "postgresql" => "net.postgres-open", "mysql" => "net.mysql-open", "mongodb" => "net.mongodb-open", "mqtt" => "net.mqtt-open", "modbus" | "s7" | "enip" => "net.industrial", _ => "net.proxy-open" };
    let mut found = probes::check(to, host, &place, &s, job.target.active() && job.on(rule), wait);
    if let Some(name) = probes::database(&s.name) {
        if !ip.is_loopback() && !found.iter().any(|f| f.rule.ends_with("-open")) {
            found.push(Finding::of("net.db-exposed", &place).param("name", name).param("key", name).evidence(&s.banner));
        }
    }
    if s.tls || matches!(port, 465 | 636 | 993 | 995 | 8883) {
        let name = if host.parse::<IpAddr>().is_ok() { "" } else { host };
        found.extend(tls::check(to, name, &place, wait));
        tls::looked(job);
    }
    for f in &mut found {
        if f.rule == "net.db-exposed" && s.banner.is_empty() { f.confidence = Confidence::Medium }
    }
    job.add_all(found);
    s.products.into_iter().map(|(n, v)| (n, v, place.clone())).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn address_lists() {
        assert_eq!(hosts("10.0.0.4/30").unwrap(), ["10.0.0.5", "10.0.0.6"]);
        assert_eq!(hosts("192.168.0.9-11, 192.168.0.10 nas.local").unwrap(), ["192.168.0.9", "192.168.0.10", "192.168.0.11", "nas.local"]);
        assert_eq!(hosts("192.168.0.0/24").unwrap().len(), 254);
        for bad in ["", "10.0.0.0/8", "999.1.1.1", "a b/c", "10.0.0.9-3", "$(x)", "10.0.0.1-10.9.0.0"] { assert!(hosts(bad).is_err(), "{bad}") }
        assert_eq!(ports("22,80-82, 80").unwrap(), [22, 80, 81, 82]);
        assert!(ports("0").is_err() && ports("9-3").is_err() && ports("x").is_err());
        assert_eq!(ports("all").unwrap().len(), 65535);
        for p in ["127.0.0.1", "10.1.1.1", "172.20.0.1", "100.70.0.1", "::1", "fd00::1", "[::1]"] { assert!(private(p), "{p}") }
        for p in ["8.8.8.8", "172.32.0.1", "2606:4700::1111", "::ffff:8.8.8.8"] { assert!(!private(p), "{p}") }
    }
}
