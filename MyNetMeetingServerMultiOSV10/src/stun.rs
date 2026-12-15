//! A STUN server (RFC 5389 Binding) on the meeting port's UDP side: it tells each WebRTC peer the
//! address and port it is seen from, so peers on other networks or behind NAT find each other.
//! LAN discovery (`MYMEET?` on DISCOVERY_PORT) is answered here too.

use crate::hub::Hub;
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::sync::Arc;

const COOKIE: u32 = 0x2112_A442;
pub const DISCOVERY_PORT: u16 = 47801;

/// The answer to a Binding request, or None when `req` is not one.
pub fn binding_response(req: &[u8], from: SocketAddr) -> Option<Vec<u8>> {
    if req.len() < 20 || u16::from_be_bytes([req[0], req[1]]) != 0x0001 || u32::from_be_bytes([req[4], req[5], req[6], req[7]]) != COOKIE {
        return None;
    }
    let tid = &req[8..20];
    let mut attr = Vec::new();
    let port = from.port() ^ (COOKIE >> 16) as u16;
    match from.ip() {
        IpAddr::V4(ip) => {
            attr.extend_from_slice(&[0, 1]);
            attr.extend_from_slice(&port.to_be_bytes());
            attr.extend_from_slice(&(u32::from(ip) ^ COOKIE).to_be_bytes());
        }
        IpAddr::V6(ip) => {
            attr.extend_from_slice(&[0, 2]);
            attr.extend_from_slice(&port.to_be_bytes());
            let mut key = COOKIE.to_be_bytes().to_vec();
            key.extend_from_slice(tid);
            attr.extend(ip.octets().iter().zip(key).map(|(a, k)| a ^ k));
        }
    }
    let mut out = Vec::with_capacity(32 + attr.len());
    out.extend_from_slice(&0x0101u16.to_be_bytes());
    out.extend_from_slice(&((4 + attr.len()) as u16).to_be_bytes());
    out.extend_from_slice(&COOKIE.to_be_bytes());
    out.extend_from_slice(tid);
    out.extend_from_slice(&0x0020u16.to_be_bytes());
    out.extend_from_slice(&(attr.len() as u16).to_be_bytes());
    out.extend_from_slice(&attr);
    Some(out)
}

/// Answers until the server's sockets change (`generation`).
/// TURN (turn.rs) shares the socket: its requests and ChannelData go to the relay.
pub fn run_stun(hub: Arc<Hub>, socket: UdpSocket, generation: u64) {
    let socket = Arc::new(socket);
    let mut buf = vec![0u8; 65536];
    let _ = socket.set_read_timeout(Some(std::time::Duration::from_millis(250)));
    while hub.generation.load(std::sync::atomic::Ordering::SeqCst) == generation {
        let Ok((n, from)) = crate::wait::recv_from(&socket, &mut buf) else { continue };
        let cfg = hub.cfg();
        if cfg.turn {
            if let Some(reply) = crate::turn::udp(&hub, &socket, from, &buf[..n]) {
                let _ = socket.send_to(&reply, from);
            }
            continue;
        }
        if !cfg.stun {
            continue;
        }
        if let Some(reply) = binding_response(&buf[..n], from) {
            let _ = socket.send_to(&reply, from);
        }
    }
}

pub fn discovery_answer(hub: &Hub) -> Vec<u8> {
    let cfg = hub.cfg();
    serde_json::json!({ "t": "here", "name": cfg.name, "port": cfg.port, "tls": true, "fingerprint": hub.fingerprint(), "version": crate::hub::VERSION, "protocol": crate::hub::PROTOCOL })
        .to_string()
        .into_bytes()
}

pub fn run_discovery(hub: Arc<Hub>, socket: UdpSocket) {
    let mut buf = [0u8; 64];
    loop {
        let Ok((n, from)) = crate::wait::recv_from(&socket, &mut buf) else { continue };
        if hub.cfg().discovery && &buf[..n] == b"MYMEET?" {
            let _ = socket.send_to(&discovery_answer(&hub), from);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_a_binding_request_with_the_xored_address() {
        let mut req = vec![0, 1, 0, 0];
        req.extend_from_slice(&COOKIE.to_be_bytes());
        req.extend_from_slice(&[9; 12]);
        let from: SocketAddr = "192.168.10.20:54321".parse().unwrap();
        let r = binding_response(&req, from).unwrap();
        assert_eq!(u16::from_be_bytes([r[0], r[1]]), 0x0101);
        assert_eq!(&r[8..20], &[9; 12]);
        let port = u16::from_be_bytes([r[26], r[27]]) ^ 0x2112;
        let ip = u32::from_be_bytes([r[28], r[29], r[30], r[31]]) ^ COOKIE;
        assert_eq!((port, std::net::Ipv4Addr::from(ip).to_string()), (54321, "192.168.10.20".to_string()));
        assert!(binding_response(&[0; 10], from).is_none());
        let v6: SocketAddr = "[fe80::1]:5000".parse().unwrap();
        assert_eq!(binding_response(&req, v6).unwrap().len(), 20 + 4 + 20);
    }
}
