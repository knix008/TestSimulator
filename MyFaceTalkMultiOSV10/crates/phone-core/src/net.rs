//! Addresses: what counts as the internal network, this computer's own addresses, peer keys.

use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

/// Internal-network addresses: private ranges (10/8, 172.16/12, 192.168/16), link-local, loopback,
/// carrier-grade NAT (100.64/10) and IPv6 unique-local / link-local.
pub fn is_internal(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_internal_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_internal_v4(v4);
            }
            let first = v6.segments()[0];
            v6.is_loopback() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
        }
    }
}

fn is_internal_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    ip.is_private() || ip.is_loopback() || ip.is_link_local() || (a == 100 && (64..128).contains(&b))
}

/// An address as written in keys and shown to the user: IPv4-mapped IPv6 becomes plain IPv4.
pub fn canonical(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(IpAddr::V6(v6)),
        v4 => v4,
    }
}

/// Lower-case host without IPv6 brackets; IP addresses in canonical form.
pub fn normalize_host(host: &str) -> String {
    let trimmed = host.trim().trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    match trimmed.parse::<IpAddr>() {
        Ok(ip) => canonical(ip).to_string(),
        Err(_) => trimmed,
    }
}

/// The key a peer's chat thread and history are filed under.
pub fn peer_key(host: &str, port: u16) -> String {
    let host = normalize_host(host);
    if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}

/// This computer's IPv4 addresses on its network adapters (no loopback), for "my address".
pub fn local_addresses() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Ok(list) = local_ip_address::list_afinet_netifas() {
        for (_, ip) in list {
            if let IpAddr::V4(v4) = ip {
                if !v4.is_loopback() && !v4.is_unspecified() && !v4.is_link_local() {
                    let text = v4.to_string();
                    if !out.contains(&text) {
                        out.push(text);
                    }
                }
            }
        }
    }
    // The adapter that routes to the network goes first.
    if let Ok(IpAddr::V4(primary)) = local_ip_address::local_ip() {
        let text = primary.to_string();
        out.retain(|a| *a != text);
        out.insert(0, text);
    }
    out
}

/// Looks up `host` and keeps only internal addresses when `lan_only` is on.
pub async fn resolve(host: &str, port: u16, lan_only: bool) -> io::Result<SocketAddr> {
    let host = normalize_host(host);
    if host.is_empty() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "no address"));
    }
    let addrs: Vec<SocketAddr> = match host.parse::<IpAddr>() {
        Ok(ip) => vec![SocketAddr::new(ip, port)],
        Err(_) => tokio::net::lookup_host((host.as_str(), port)).await?.collect(),
    };
    let mut usable = addrs.into_iter().filter(|a| !lan_only || is_internal(a.ip()));
    usable.next().ok_or_else(|| io::Error::new(io::ErrorKind::PermissionDenied, "not an internal-network address"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn internal_ranges() {
        for ip in ["10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.10", "127.0.0.1", "169.254.1.1", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:192.168.1.2"] {
            assert!(is_internal(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "172.32.0.1", "1.1.1.1", "100.128.0.1", "2001:db8::1", "::ffff:8.8.8.8"] {
            assert!(!is_internal(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn keys_are_canonical() {
        assert_eq!(peer_key(" 192.168.0.5 ", 47554), "192.168.0.5:47554");
        assert_eq!(peer_key("::ffff:192.168.0.5", 1), "192.168.0.5:1");
        assert_eq!(peer_key("[FE80::1]", 2), "[fe80::1]:2");
        assert_eq!(peer_key("MyPC.Local", 3), "mypc.local:3");
    }

    #[tokio::test]
    async fn resolve_blocks_outside_addresses() {
        assert!(resolve("8.8.8.8", 1, true).await.is_err());
        assert!(resolve("8.8.8.8", 1, false).await.is_ok());
        assert_eq!(resolve("127.0.0.1", 5, true).await.unwrap().port(), 5);
        assert!(resolve("  ", 5, true).await.is_err());
    }
}
