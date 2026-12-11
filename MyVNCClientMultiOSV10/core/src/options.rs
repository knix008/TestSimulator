//! A connection's options: where to, how to log in, how the picture is sent.

use crate::pixels::ColorLevel;
use serde::{Deserialize, Serialize};

pub const DEFAULT_PORT: u16 = 5900;
pub const DEFAULT_LISTEN_PORT: u16 = 5500;

/// Real encodings this client decodes, best first (the default order).
pub const ENCODING_NAMES: &[&str] = &["Tight", "ZRLE", "TRLE", "Hextile", "Zlib", "CoRRE", "RRE", "Raw"];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    pub host: String,
    pub port: u16,
    pub username: String,
    /// Not kept by the address book in this form (it keeps it scrambled).
    pub password: String,
    /// Let other viewers stay connected.
    pub shared: bool,
    /// Send no keyboard, mouse or clipboard.
    pub view_only: bool,
    /// "prefer" (encrypted types first), "always" (only encrypted), "server" (the server's order),
    /// "preferOff" (unencrypted first).
    pub encryption: String,
    /// The encodings to ask for, best first; CopyRect always goes along.
    pub encodings: Vec<String>,
    /// Allow lossy JPEG in Tight.
    pub jpeg: bool,
    /// JPEG quality 0–9.
    pub quality: u8,
    /// zlib level 0–9.
    pub compress: u8,
    /// Pick the quality and the zlib level from the line's measured speed (autoquality.rs).
    pub auto_quality: bool,
    pub color: ColorLevel,
    /// Draw the pointer here from the shape the server sends (otherwise the server draws it in).
    pub cursor_shape: bool,
    pub clipboard: bool,
    /// Continuous updates (when the server offers them): the server sends changes without being asked.
    pub continuous: bool,
    /// Send key positions too (when the server offers it), so keyboard layouts match.
    pub raw_keyboard: bool,
    /// Ask the server to change its screen size to the window's.
    pub remote_resize: bool,
    /// A repeater between this viewer and the server: "host:port"; the server's ID or address goes in `repeater_id`.
    pub repeater: String,
    pub repeater_id: String,
    /// Seconds to wait for the connection.
    pub timeout: u16,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            host: String::new(),
            port: DEFAULT_PORT,
            username: String::new(),
            password: String::new(),
            shared: true,
            view_only: false,
            encryption: "prefer".into(),
            encodings: ENCODING_NAMES.iter().map(|s| s.to_string()).collect(),
            jpeg: true,
            quality: 8,
            compress: 6,
            auto_quality: false,
            color: ColorLevel::Full,
            cursor_shape: true,
            clipboard: true,
            continuous: true,
            raw_keyboard: true,
            remote_resize: false,
            repeater: String::new(),
            repeater_id: String::new(),
            timeout: 15,
        }
    }
}

/// "host", "host:display" (5900 + display), "host::port", "[v6]:port" → (host, port).
pub fn parse_address(text: &str, default_port: u16) -> Option<(String, u16)> {
    let t = text.trim().trim_start_matches("vnc://");
    let t = t.trim_end_matches('/');
    if t.is_empty() {
        return None;
    }
    if let Some(rest) = t.strip_prefix('[') {
        let (host, after) = rest.split_once(']')?;
        let port = match after.strip_prefix(':') {
            Some(p) if p.starts_with(':') => p[1..].parse().ok()?,
            Some(p) => display_port(p)?,
            None if after.is_empty() => default_port,
            None => return None,
        };
        return Some((host.to_string(), port));
    }
    // A whole IPv6 address ("fe80::1") before "host::port".
    if t.parse::<std::net::Ipv6Addr>().is_ok() {
        return Some((t.to_string(), default_port));
    }
    if let Some((host, port)) = t.split_once("::") {
        return Some((host.to_string(), port.parse().ok()?));
    }
    // More than one colon and no brackets: a bare IPv6 address.
    if t.matches(':').count() > 1 {
        return Some((t.to_string(), default_port));
    }
    if let Some((host, p)) = t.split_once(':') {
        return Some((host.to_string(), display_port(p)?));
    }
    Some((t.to_string(), default_port))
}

/// ":1" means display 1 (port 5901); numbers of 100 and more are ports.
fn display_port(p: &str) -> Option<u16> {
    let n: u32 = p.parse().ok()?;
    if n < 100 {
        Some((5900 + n) as u16)
    } else {
        u16::try_from(n).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses() {
        assert_eq!(parse_address("host", 5900), Some(("host".into(), 5900)));
        assert_eq!(parse_address("host:1", 5900), Some(("host".into(), 5901)));
        assert_eq!(parse_address("host:5905", 5900), Some(("host".into(), 5905)));
        assert_eq!(parse_address("host::22", 5900), Some(("host".into(), 22)));
        assert_eq!(parse_address("[::1]:2", 5900), Some(("::1".into(), 5902)));
        assert_eq!(parse_address("[::1]", 5900), Some(("::1".into(), 5900)));
        assert_eq!(parse_address("fe80::1", 5900), Some(("fe80::1".into(), 5900)));
        assert_eq!(parse_address("vnc://10.0.0.2:5901/", 5900), Some(("10.0.0.2".into(), 5901)));
        assert_eq!(parse_address(" ", 5900), None);
        assert_eq!(parse_address("host:x", 5900), None);
    }

    #[test]
    fn options_fill_missing_fields() {
        let o: Options = serde_json::from_str(r#"{"host":"a"}"#).unwrap();
        assert_eq!(o.port, 5900);
        assert!(o.shared);
        assert_eq!(o.encodings.len(), ENCODING_NAMES.len());
    }
}
