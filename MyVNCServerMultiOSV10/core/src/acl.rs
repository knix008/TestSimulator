//! Access control: ordered address rules (the first that matches decides), and the block list of
//! addresses that failed to log in too often.

use crate::config::AccessRule;
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Deny,
    Query,
}

impl Decision {
    pub fn parse(text: &str) -> Decision {
        match text {
            "deny" => Decision::Deny,
            "query" => Decision::Query,
            _ => Decision::Allow,
        }
    }
}

fn to_u128(ip: IpAddr) -> (bool, u128) {
    match ip {
        IpAddr::V4(v4) => (true, u32::from(v4) as u128),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => (true, u32::from(v4) as u128),
            None => (false, u128::from(v6)),
        },
    }
}

/// Does `pattern` cover `ip`? None when the pattern cannot be read.
pub fn matches(pattern: &str, ip: IpAddr) -> Option<bool> {
    let p = pattern.trim();
    if p == "*" || p.eq_ignore_ascii_case("any") {
        return Some(true);
    }
    let (v4, value) = to_u128(ip);
    if let Some((base, bits)) = p.split_once('/') {
        let base: IpAddr = base.trim().parse().ok()?;
        let bits: u32 = bits.trim().parse().ok()?;
        let (bv4, b) = to_u128(base);
        if bv4 != v4 {
            return Some(false);
        }
        let width = if v4 { 32 } else { 128 };
        if bits > width {
            return None;
        }
        if bits == 0 {
            return Some(true);
        }
        let shift = width - bits;
        return Some((value >> shift) == (b >> shift));
    }
    if let Some((a, b)) = p.split_once('-') {
        let (av4, a) = to_u128(a.trim().parse().ok()?);
        let (bv4, b) = to_u128(b.trim().parse().ok()?);
        if av4 != v4 || bv4 != v4 {
            return Some(false);
        }
        return Some(value >= a.min(b) && value <= a.max(b));
    }
    // A single address, or a 192.168.*.* style wildcard.
    if p.contains('*') && v4 {
        let parts: Vec<&str> = p.split('.').collect();
        if parts.len() != 4 {
            return None;
        }
        let octets = (value as u32).to_be_bytes();
        for (part, octet) in parts.iter().zip(octets) {
            if *part != "*" && part.parse::<u8>().ok()? != octet {
                return Some(false);
            }
        }
        return Some(true);
    }
    let (pv4, pv) = to_u128(p.parse().ok()?);
    Some(pv4 == v4 && pv == value)
}

pub fn valid_pattern(pattern: &str) -> bool {
    matches(pattern, "127.0.0.1".parse().unwrap()).is_some() || matches(pattern, "::2".parse().unwrap()).is_some()
}

pub fn decide(rules: &[AccessRule], default: &str, ip: IpAddr) -> Decision {
    for rule in rules.iter().filter(|r| r.enabled) {
        if matches(&rule.pattern, ip) == Some(true) {
            return Decision::parse(&rule.action);
        }
    }
    Decision::parse(default)
}

/// Addresses blocked for a while after too many failed logins.
#[derive(Default)]
pub struct Blocklist {
    failures: HashMap<IpAddr, (u32, Instant)>,
    blocked: HashMap<IpAddr, Instant>,
}

impl Blocklist {
    pub fn is_blocked(&mut self, ip: IpAddr) -> bool {
        match self.blocked.get(&ip) {
            Some(until) if Instant::now() < *until => true,
            Some(_) => {
                self.blocked.remove(&ip);
                false
            }
            None => false,
        }
    }
    /// Counts a failure; true when the address is now blocked.
    pub fn failed(&mut self, ip: IpAddr, threshold: u32, seconds: u32) -> bool {
        let now = Instant::now();
        let entry = self.failures.entry(ip).or_insert((0, now));
        if now.duration_since(entry.1) > Duration::from_secs(600) {
            *entry = (0, now);
        }
        entry.0 += 1;
        entry.1 = now;
        if entry.0 >= threshold {
            self.failures.remove(&ip);
            self.blocked.insert(ip, now + Duration::from_secs(seconds as u64));
            return true;
        }
        false
    }
    pub fn succeeded(&mut self, ip: IpAddr) {
        self.failures.remove(&ip);
    }
    pub fn list(&mut self) -> Vec<(IpAddr, u64)> {
        let now = Instant::now();
        self.blocked.retain(|_, until| *until > now);
        self.blocked.iter().map(|(ip, until)| (*ip, until.duration_since(now).as_secs())).collect()
    }
    pub fn clear(&mut self) {
        self.blocked.clear();
        self.failures.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn patterns() {
        assert_eq!(matches("192.168.1.0/24", ip("192.168.1.77")), Some(true));
        assert_eq!(matches("192.168.1.0/24", ip("192.168.2.1")), Some(false));
        assert_eq!(matches("10.0.0.1-10.0.0.9", ip("10.0.0.5")), Some(true));
        assert_eq!(matches("10.0.0.1-10.0.0.9", ip("10.0.0.10")), Some(false));
        assert_eq!(matches("172.16.*.*", ip("172.16.4.4")), Some(true));
        assert_eq!(matches("127.0.0.1", ip("::ffff:127.0.0.1")), Some(true));
        assert_eq!(matches("fe80::/10", ip("fe80::1")), Some(true));
        assert_eq!(matches("*", ip("8.8.8.8")), Some(true));
        assert_eq!(matches("nonsense", ip("8.8.8.8")), None);
        assert!(!valid_pattern("1.2.3"));
    }

    #[test]
    fn first_rule_wins() {
        let rules = vec![
            AccessRule { pattern: "10.0.0.5".into(), action: "deny".into(), enabled: true, note: String::new() },
            AccessRule { pattern: "10.0.0.0/8".into(), action: "query".into(), enabled: true, note: String::new() },
        ];
        assert_eq!(decide(&rules, "allow", ip("10.0.0.5")), Decision::Deny);
        assert_eq!(decide(&rules, "allow", ip("10.9.9.9")), Decision::Query);
        assert_eq!(decide(&rules, "deny", ip("11.0.0.1")), Decision::Deny);
    }

    #[test]
    fn blocklist_blocks_after_threshold() {
        let mut b = Blocklist::default();
        let a = ip("1.2.3.4");
        assert!(!b.failed(a, 3, 60));
        assert!(!b.failed(a, 3, 60));
        assert!(b.failed(a, 3, 60));
        assert!(b.is_blocked(a));
        assert_eq!(b.list().len(), 1);
    }
}
