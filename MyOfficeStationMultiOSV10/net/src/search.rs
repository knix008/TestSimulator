//! Finding cameras and terminals in the network. Two ways at once: ONVIF cameras are asked by
//! multicast, and every address of the networks this computer is in is tried at the ports such
//! devices use. Nothing is signed in to, and no password is sent.
use crate::{client, onvif};
use std::collections::{BTreeMap, HashMap};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Duration;

/// Where web pages and ONVIF services are.
const WEB: [u16; 7] = [80, 8080, 8000, 8899, 2020, 8719, 443];
/// Video by RTSP.
const VIDEO: [u16; 2] = [554, 8554];
/// Terminals that also speak the Push protocol often keep this one open.
const PUSH: u16 = 4370;
/// Terminals with a protocol their maker keeps to itself.
const CLOSED: u16 = 51211;
/// Addresses in one search at most.
pub const MOST: usize = 1024;
const PATIENCE: Duration = Duration::from_millis(500);
const READ: Duration = Duration::from_secs(3);

/// What to try. Without ports: the usual ones.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Plan { pub hosts: Vec<Ipv4Addr>, pub ports: Vec<u16>, pub names: Vec<String>, pub multicast: bool }

/// `kind`: camera (ONVIF), stream (video without ONVIF), terminal, closed (a terminal with a
/// protocol of its maker's own), other (a web page).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Found { pub host: String, pub kind: &'static str, pub name: String, pub address: String, pub ports: Vec<u16> }

/// One search; others may look at it while it runs.
#[derive(Default)]
pub struct Search { pub running: AtomicBool, pub done: AtomicUsize, pub total: AtomicUsize, pub names: Vec<String>, found: Mutex<BTreeMap<String, Found>> }

fn near(a: Ipv4Addr) -> bool { a.is_private() || a.is_loopback() || a.is_link_local() }

/// The IPv4 addresses of this computer, each with the length of its network's prefix.
pub fn own() -> Vec<(Ipv4Addr, u32)> {
    if_addrs::get_if_addrs().unwrap_or_default().into_iter().filter_map(|i| match i.addr {
        if_addrs::IfAddr::V4(a) if !a.ip.is_loopback() => Some((a.ip, u32::from(a.netmask).count_ones())),
        _ => None,
    }).collect()
}

fn network(a: Ipv4Addr, prefix: u32) -> (u32, u32) {
    let mask = u32::MAX.checked_shl(32 - prefix).unwrap_or(0);
    let first = u32::from(a) & mask;
    let last = first | !mask;
    // Without the network itself and its broadcast address.
    if prefix < 31 { (first + 1, last - 1) } else { (first, last) }
}

impl Plan {
    /// The private networks this computer is in; of a large one the 254 addresses around it.
    pub fn around(own: &[(Ipv4Addr, u32)]) -> Plan {
        let mut p = Plan { multicast: true, ..Plan::default() };
        for (a, prefix) in own.iter().filter(|(a, _)| a.is_private()) {
            let prefix = (*prefix).max(24);
            let (first, last) = network(*a, prefix);
            let name = format!("{}/{prefix}", Ipv4Addr::from(if prefix < 31 { first - 1 } else { first }));
            if p.names.contains(&name) || p.hosts.len() + (last - first + 1) as usize > MOST { continue }
            p.names.push(name);
            p.hosts.extend((first..=last).map(Ipv4Addr::from).filter(|h| !own.iter().any(|(o, _)| o == h)));
        }
        p
    }
    /// `192.168.10.0/24`, `192.168.10.20-60`, `192.168.10.20-192.168.11.5` or one address; with
    /// `:8081,8082` at the end only these ports. Private addresses only.
    pub fn of(text: &str) -> Option<Plan> {
        let text = text.trim();
        let (range, ports) = text.split_once(':').unwrap_or((text, ""));
        let ports = ports.split(',').map(str::trim).filter(|p| !p.is_empty()).map(|p| p.parse::<u16>().ok().filter(|p| *p > 0)).collect::<Option<Vec<_>>>()?;
        let ip = |s: &str| s.trim().parse::<Ipv4Addr>().ok();
        let (first, last) = if let Some((a, n)) = range.split_once('/') {
            network(ip(a)?, n.trim().parse().ok().filter(|n| (8..=32).contains(n))?)
        } else if let Some((a, b)) = range.split_once('-') {
            let a = ip(a)?;
            (a.into(), match b.trim().parse::<u8>() { Ok(n) => { let o = a.octets(); Ipv4Addr::new(o[0], o[1], o[2], n) } Err(_) => ip(b)? }.into())
        } else { let a = u32::from(ip(range)?); (a, a) };
        if last < first || (last - first) as usize >= MOST { return None }
        let hosts: Vec<Ipv4Addr> = (first..=last).map(Ipv4Addr::from).collect();
        hosts.iter().all(|h| near(*h)).then(|| Plan { hosts, ports, names: vec![text.to_string()], multicast: false })
    }
}

/// Does `work` with every item, `threads` at a time.
fn each<T: Sync>(items: &[T], threads: usize, work: impl Fn(&T) + Sync) {
    let next = AtomicUsize::new(0);
    std::thread::scope(|s| for _ in 0..threads.min(items.len()) { s.spawn(|| while let Some(i) = items.get(next.fetch_add(1, Ordering::SeqCst)) { work(i) }); });
}

fn title(page: &str) -> String {
    let low = page.to_ascii_lowercase();
    let Some(from) = low.find("<title").and_then(|i| low[i..].find('>').map(|j| i + j + 1)) else { return String::new() };
    let to = low[from..].find("</title").map_or(from, |i| from + i);
    page[from..to].split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect()
}

/// What a device with these open ports is.
fn describe(host: Ipv4Addr, mut ports: Vec<u16>, usual: bool) -> Found {
    ports.sort_unstable();
    let mut f = Found { host: host.to_string(), kind: "other", ports: ports.clone(), ..Found::default() };
    let has = |p: &u16| ports.contains(p);
    let web: Vec<u16> = if usual { WEB.into_iter().filter(|p| has(p)).collect() } else { ports.clone() };
    let at = |p: u16| format!("{}://{host}:{p}", if p == 443 { "https" } else { "http" });
    if let Some(a) = web.iter().filter(|p| **p != 443).map(|p| format!("{}/onvif/device_service", at(*p))).find(|a| onvif::speaks(a, READ)) {
        f.kind = "camera";
        f.address = a;
    } else if has(&CLOSED) { f.kind = "closed" } else if has(&PUSH) { f.kind = "terminal" } else if VIDEO.iter().any(has) { f.kind = "stream" }
    // Only read: any certificate will do.
    f.name = web.iter().find_map(|p| client::ask("GET", &format!("{}/", at(*p)), &[], &[], READ, true).ok().map(|r| title(&r.text())).filter(|t| !t.is_empty())).unwrap_or_default();
    f
}

impl Search {
    pub fn new(plan: &Plan) -> Search {
        let s = Search { names: plan.names.clone(), ..Search::default() };
        s.running.store(true, Ordering::SeqCst);
        s.total.store(plan.hosts.len() * Self::ports(plan).len(), Ordering::SeqCst);
        s
    }
    fn ports(plan: &Plan) -> Vec<u16> { if plan.ports.is_empty() { WEB.into_iter().chain(VIDEO).chain([PUSH, CLOSED]).collect() } else { plan.ports.clone() } }
    pub fn found(&self) -> Vec<Found> { self.found.lock().unwrap_or_else(|e| e.into_inner()).values().cloned().collect() }
    fn keep(&self, f: Found) {
        let mut all = self.found.lock().unwrap_or_else(|e| e.into_inner());
        // Several cameras can be at one address, at ports of their own.
        let key = if f.kind == "camera" { f.address.clone() } else { f.host.clone() };
        match all.get_mut(&key) {
            // Asked by multicast a camera tells its name; the ports are known from trying them.
            Some(old) => { if old.name.is_empty() { old.name = f.name } if old.ports.is_empty() { old.ports = f.ports } }
            None => {
                if f.kind == "camera" { all.remove(&f.host); } else if all.values().any(|o| o.host == f.host) { return }
                all.insert(key, f);
            }
        }
    }
    /// Searches until everything is tried.
    pub fn run(&self, plan: &Plan) {
        /// Even when something breaks, the search is over.
        struct End<'a>(&'a AtomicBool);
        impl Drop for End<'_> { fn drop(&mut self) { self.0.store(false, Ordering::SeqCst) } }
        let _end = End(&self.running);
        std::thread::scope(|s| {
            if plan.multicast {
                s.spawn(|| for (address, name) in onvif::discover(Duration::from_millis(2600)) {
                    self.keep(Found { host: onvif::host(&address).to_string(), kind: "camera", name, address, ports: vec![] });
                });
            }
            let open: Mutex<HashMap<Ipv4Addr, Vec<u16>>> = Mutex::default();
            // Port by port, so that no device gets everything at once.
            let all: Vec<(Ipv4Addr, u16)> = Self::ports(plan).into_iter().flat_map(|p| plan.hosts.iter().map(move |h| (*h, p))).collect();
            each(&all, 256, |(h, p)| {
                if TcpStream::connect_timeout(&SocketAddr::new(IpAddr::V4(*h), *p), PATIENCE).is_ok() { open.lock().unwrap_or_else(|e| e.into_inner()).entry(*h).or_default().push(*p) }
                self.done.fetch_add(1, Ordering::SeqCst);
            });
            let open: Vec<(Ipv4Addr, Vec<u16>)> = open.into_inner().unwrap_or_else(|e| e.into_inner()).into_iter().collect();
            each(&open, 32, |(h, ports)| self.keep(describe(*h, ports.clone(), plan.ports.is_empty())));
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::{start, Response};
    use std::sync::Arc;

    #[test]
    fn ranges_are_read() {
        let n = |t: &str| Plan::of(t).map(|p| (p.hosts.len(), p.hosts[0].to_string(), p.ports));
        assert_eq!(n("192.168.10.0/24"), Some((254, "192.168.10.1".into(), vec![])));
        assert_eq!(n(" 10.0.0.20-60 "), Some((41, "10.0.0.20".into(), vec![])));
        assert_eq!(n("10.0.0.250-10.0.1.5"), Some((12, "10.0.0.250".into(), vec![])));
        assert_eq!(n("127.0.0.1:81,82"), Some((1, "127.0.0.1".into(), vec![81, 82])));
        // Somebody else's network, too many, turned round, nonsense.
        for t in ["8.8.8.8", "192.168.0.0/16", "10.0.0.9-3", "172.31.255.250-172.32.0.5", "10.0.0.1:0", "10.0.0.1:x", "10.0.0.0/33", "", "x"] { assert_eq!(n(t), None, "{t}") }
    }

    #[test]
    fn the_networks_around() {
        let ip = |s: &str| s.parse().unwrap();
        let p = Plan::around(&[(ip("192.168.0.7"), 24), (ip("192.168.0.8"), 24), (ip("172.20.5.1"), 20), (ip("169.254.3.3"), 16), (ip("8.8.8.8"), 24)]);
        assert_eq!(p.names, ["192.168.0.0/24", "172.20.5.0/24"]);
        assert!(p.multicast && p.hosts.len() == 252 + 253 && !p.hosts.contains(&ip("192.168.0.8")));
    }

    #[test]
    fn devices_are_told_apart() {
        let camera = start("127.0.0.1", 0, Arc::new(|r| if r.path.contains("onvif") { Response::text(400, "<s:Envelope><s:Fault>ter:NotAuthorized</s:Fault></s:Envelope>") } else { Response::text(200, "<html><TITLE>\n Gate  cam </TITLE>") })).unwrap();
        let printer = start("127.0.0.1", 0, Arc::new(|_| Response::text(401, "<title>Printer</title>"))).unwrap();
        let look = |port: u16| { let p = Plan::of(&format!("127.0.0.1:{port}")).unwrap(); let s = Search::new(&p); s.run(&p); assert!(!s.running.load(Ordering::SeqCst) && s.done.load(Ordering::SeqCst) == 1); s.found() };
        let f = look(camera.port);
        assert_eq!((f[0].kind, f[0].name.as_str(), f[0].address.clone()), ("camera", "Gate cam", format!("http://127.0.0.1:{}/onvif/device_service", camera.port)));
        assert_eq!((look(printer.port)[0].kind, look(printer.port)[0].name.as_str()), ("other", "Printer"));
        let ip = Ipv4Addr::LOCALHOST;
        assert_eq!([vec![PUSH], vec![CLOSED, PUSH], vec![554]].map(|p| describe(ip, p, true).kind), ["terminal", "closed", "stream"]);
    }

    #[test]
    fn found_twice_is_one() {
        let s = Search::default();
        let f = |kind, address: &str, name: &str, ports: &[u16]| Found { host: "10.0.0.5".into(), kind, name: name.into(), address: address.into(), ports: ports.into() };
        s.keep(f("stream", "", "", &[554]));
        s.keep(f("camera", "http://10.0.0.5/onvif", "Gate", &[]));
        s.keep(f("camera", "http://10.0.0.5/onvif", "Web page", &[80]));
        s.keep(f("other", "", "x", &[80]));
        assert_eq!(s.found(), [f("camera", "http://10.0.0.5/onvif", "Gate", &[80])]);
    }
}
