//! The cookie jar of a request (RFC 6265): parsing Set-Cookie, storing, and choosing the cookies for a URL.

use super::util::Url;
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Cookie {
    pub name: String,
    pub value: String,
    pub domain: String,
    pub host_only: bool,
    pub path: String,
    /// Epoch milliseconds; None = session cookie.
    pub expires: Option<f64>,
    pub http_only: bool,
    pub secure: bool,
    pub same_site: Option<String>,
}

fn is_ip(host: &str) -> bool {
    host.trim_start_matches('[').trim_end_matches(']').parse::<std::net::IpAddr>().is_ok()
}

/// RFC 6265 5.1.3.
pub fn domain_match(host: &str, domain: &str) -> bool {
    let host = host.to_ascii_lowercase();
    let domain = domain.trim_start_matches('.').to_ascii_lowercase();
    host == domain || (!is_ip(&host) && host.ends_with(&format!(".{domain}")))
}

/// RFC 6265 5.1.4.
pub fn path_match(request_path: &str, cookie_path: &str) -> bool {
    if request_path == cookie_path {
        return true;
    }
    request_path.starts_with(cookie_path) && (cookie_path.ends_with('/') || request_path.as_bytes().get(cookie_path.len()) == Some(&b'/'))
}

pub fn default_path(url_path: &str) -> String {
    if !url_path.starts_with('/') {
        return "/".into();
    }
    match url_path.rfind('/') {
        Some(0) | None => "/".into(),
        Some(i) => url_path[..i].to_string(),
    }
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// The lenient cookie date parser of RFC 6265 5.1.1 → epoch ms.
pub fn parse_cookie_date(text: &str) -> Option<f64> {
    let (mut time, mut day, mut month, mut year) = (None, None, None, None);
    for token in text.split(|c: char| !(c.is_ascii_alphanumeric() || c == ':')).filter(|t| !t.is_empty()) {
        if time.is_none() {
            let parts: Vec<&str> = token.split(':').collect();
            if parts.len() == 3 && parts.iter().all(|p| !p.is_empty() && p.len() <= 2 && p.chars().all(|c| c.is_ascii_digit())) {
                let v: Vec<i64> = parts.iter().map(|p| p.parse().unwrap_or(0)).collect();
                time = Some((v[0], v[1], v[2]));
                continue;
            }
        }
        let digits: String = token.chars().take_while(|c| c.is_ascii_digit()).collect();
        if day.is_none() && (1..=2).contains(&digits.len()) && digits.len() == token.len() {
            day = digits.parse::<i64>().ok();
            continue;
        }
        if month.is_none() && token.len() >= 3 {
            let m = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].iter().position(|m| token[..3].eq_ignore_ascii_case(m));
            if let Some(m) = m {
                month = Some(m as i64 + 1);
                continue;
            }
        }
        if year.is_none() && (2..=4).contains(&digits.len()) {
            year = digits.parse::<i64>().ok();
            continue;
        }
    }
    let (h, mi, s) = time?;
    let (d, mo, mut y) = (day?, month?, year?);
    if (70..=99).contains(&y) {
        y += 1900;
    } else if (0..=69).contains(&y) {
        y += 2000;
    }
    if !(1..=31).contains(&d) || y < 1601 || h > 23 || mi > 59 || s > 59 {
        return None;
    }
    let days = days_from_civil(y, mo, d);
    Some(((days * 86400 + h * 3600 + mi * 60 + s) * 1000) as f64)
}

/// Parses one Set-Cookie value received for `url`. None = rejected (bad syntax or a domain the host may not set).
pub fn parse_set_cookie(header: &str, url: &Url, now: f64) -> Option<Cookie> {
    let mut parts = header.split(';');
    let first = parts.next()?;
    let (name, value) = first.split_once('=')?;
    let name = name.trim().to_string();
    if name.is_empty() {
        return None;
    }
    // A quoted value keeps its quotes, like browsers.
    let value = value.trim().to_string();
    let mut c = Cookie { name, value, ..Default::default() };
    let mut max_age: Option<f64> = None;
    let mut expires: Option<f64> = None;
    let mut domain_attr: Option<String> = None;
    let mut path_attr: Option<String> = None;
    for attr in parts {
        let (k, v) = match attr.split_once('=') {
            Some((k, v)) => (k.trim(), v.trim()),
            None => (attr.trim(), ""),
        };
        match k.to_ascii_lowercase().as_str() {
            "expires" => expires = parse_cookie_date(v).or(expires),
            "max-age" => {
                if let Ok(n) = v.parse::<i64>() {
                    max_age = Some(if n <= 0 { f64::MIN } else { now + n as f64 * 1000.0 });
                }
            }
            "domain" => {
                let d = v.trim_start_matches('.').to_ascii_lowercase();
                if !d.is_empty() {
                    domain_attr = Some(d);
                }
            }
            "path" => {
                if v.starts_with('/') {
                    path_attr = Some(v.to_string());
                }
            }
            "secure" => c.secure = true,
            "httponly" => c.http_only = true,
            "samesite" => {
                c.same_site = match v.to_ascii_lowercase().as_str() {
                    "strict" => Some("Strict".into()),
                    "lax" => Some("Lax".into()),
                    "none" => Some("None".into()),
                    _ => None,
                }
            }
            _ => {}
        }
    }
    c.expires = match (max_age, expires) {
        (Some(m), _) if m == f64::MIN => Some(0.0),
        (Some(m), _) => Some(m),
        (None, e) => e,
    };
    match domain_attr {
        Some(d) => {
            if !domain_match(&url.host, &d) {
                return None;
            }
            c.domain = d;
            c.host_only = false;
        }
        None => {
            c.domain = url.host.clone();
            c.host_only = true;
        }
    }
    c.path = path_attr.unwrap_or_else(|| default_path(url.path_only()));
    // Secure cookies only from secure origins.
    if c.secure && !url.is_tls() && url.host != "localhost" && url.host != "127.0.0.1" {
        return None;
    }
    Some(c)
}

pub fn is_expired(c: &Cookie, now: f64) -> bool {
    matches!(c.expires, Some(e) if e <= now)
}

/// Stores (or, if already expired, deletes) a cookie.
pub fn store(jar: &mut Vec<Cookie>, cookie: Cookie, now: f64) {
    jar.retain(|c| !(c.name == cookie.name && c.domain.eq_ignore_ascii_case(&cookie.domain) && c.path == cookie.path));
    if !is_expired(&cookie, now) {
        jar.push(cookie);
    }
}

pub fn prune(jar: &mut Vec<Cookie>, now: f64) {
    jar.retain(|c| !is_expired(c, now));
}

/// The Cookie header value for a request to `url` ("" when none match); longest paths first.
pub fn header_for(jar: &[Cookie], url: &Url, now: f64) -> String {
    let path = url.path_only();
    let mut chosen: Vec<&Cookie> = jar
        .iter()
        .filter(|c| !is_expired(c, now))
        .filter(|c| if c.host_only { url.host.eq_ignore_ascii_case(&c.domain) } else { domain_match(&url.host, &c.domain) })
        .filter(|c| path_match(path, if c.path.is_empty() { "/" } else { &c.path }))
        .filter(|c| !c.secure || url.is_tls() || url.host == "localhost" || url.host == "127.0.0.1")
        .collect();
    chosen.sort_by(|a, b| b.path.len().cmp(&a.path.len()));
    chosen.iter().map(|c| format!("{}={}", c.name, c.value)).collect::<Vec<_>>().join("; ")
}
