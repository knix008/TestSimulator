//! ONVIF: finding cameras (WS-Discovery), signing messages (WS-UsernameToken), asking a camera
//! for its name, its picture and its stream. The camera program uses the same words to answer.
use base64::{engine::general_purpose::STANDARD, Engine};
use sha1::{Digest, Sha1};
use std::collections::BTreeMap;
use std::net::{Ipv4Addr, UdpSocket};
use std::time::{Duration, Instant};

pub const DEVICE: &str = "http://www.onvif.org/ver10/device/wsdl";
pub const MEDIA: &str = "http://www.onvif.org/ver10/media/wsdl";
pub const GROUP: (Ipv4Addr, u16) = (Ipv4Addr::new(239, 255, 255, 250), 3702);

pub fn escape(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }

pub fn password_digest(nonce: &[u8], created: &str, password: &str) -> String {
    let mut h = Sha1::new();
    h.update(nonce);
    h.update(created);
    h.update(password);
    STANDARD.encode(h.finalize())
}
fn message(user: &str, password: &str, body: &str) -> String {
    let security = if user.is_empty() { String::new() } else {
        let nonce = crate::random::<16>();
        let created = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
        format!("<Security xmlns=\"http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd\"><UsernameToken><Username>{}</Username><Password Type=\"http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest\">{}</Password><Nonce EncodingType=\"http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary\">{}</Nonce><Created xmlns=\"http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd\">{created}</Created></UsernameToken></Security>",
            escape(user), password_digest(&nonce, &created, password), STANDARD.encode(nonce))
    };
    format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://www.w3.org/2003/05/soap-envelope\"><s:Header>{security}</s:Header><s:Body>{body}</s:Body></s:Envelope>")
}

/// The text of the first element with this name, wherever it is.
pub fn text(doc: &roxmltree::Document, name: &str) -> Option<String> {
    doc.descendants().find(|n| n.tag_name().name() == name).and_then(|n| n.text()).map(|t| t.trim().to_string())
}

#[derive(Debug, Default, Clone)]
pub struct Camera { pub model: String, pub snapshot: String, pub stream: String }

fn call(url: &str, user: &str, password: &str, body: &str) -> Result<String, String> {
    let r = crate::client::ask("POST", url, &[("Content-Type", "application/soap+xml; charset=utf-8")], message(user, password, body).as_bytes(), Duration::from_secs(8), false)?;
    let t = r.text();
    if r.status == 200 { return Ok(t) }
    if r.status == 401 || t.contains("NotAuthorized") { return Err("camera-refused".into()) }
    let why = roxmltree::Document::parse(&t).ok().and_then(|d| text(&d, "Text")).unwrap_or_default();
    Err(format!("HTTP {} {why}", r.status))
}

/// Server of an address, without the port.
pub fn host(url: &str) -> &str {
    let r = url.split_once("://").map_or(url, |x| x.1);
    let r = r.split('/').next().unwrap_or("");
    r.rsplit_once(':').map_or(r, |x| x.0)
}

/// Whether an ONVIF device answers there. The time is what one may ask without a password; a
/// device that wants one all the same says so in the words of ONVIF.
pub fn speaks(address: &str, wait: Duration) -> bool {
    let body = message("", "", &format!("<GetSystemDateAndTime xmlns=\"{DEVICE}\"/>"));
    crate::client::ask("POST", address, &[("Content-Type", "application/soap+xml; charset=utf-8")], body.as_bytes(), wait, false).is_ok_and(|r| { let t = r.text(); t.contains("Envelope") && (t.contains("SystemDateAndTime") || t.contains("NotAuthorized") || t.contains("www.onvif.org")) })
}

/// Everything needed to use a camera, from the address of its device service.
pub fn describe(address: &str, user: &str, password: &str) -> Result<Camera, String> {
    let xml = |e: roxmltree::Error| format!("not ONVIF: {e}");
    let info = call(address, user, password, &format!("<GetDeviceInformation xmlns=\"{DEVICE}\"/>"))?;
    let info = roxmltree::Document::parse(&info).map_err(xml)?;
    let caps = call(address, user, password, &format!("<GetCapabilities xmlns=\"{DEVICE}\"><Category>Media</Category></GetCapabilities>"))?;
    let caps = roxmltree::Document::parse(&caps).map_err(xml)?;
    let media = caps.descendants().find(|n| n.tag_name().name() == "Media").and_then(|m| m.descendants().find(|n| n.tag_name().name() == "XAddr")).and_then(|n| n.text()).map_or(address, str::trim).to_string();
    let p = call(&media, user, password, &format!("<GetProfiles xmlns=\"{MEDIA}\"/>"))?;
    let p = roxmltree::Document::parse(&p).map_err(xml)?;
    let token = p.descendants().find(|n| n.tag_name().name() == "Profiles").and_then(|n| n.attribute("token")).ok_or("the camera has no media profile")?.to_string();
    let uri = |body: String| -> Result<String, String> { let r = call(&media, user, password, &body)?; let d = roxmltree::Document::parse(&r).map_err(xml)?; text(&d, "Uri").ok_or("no address".to_string()) };
    let token = escape(&token);
    let snapshot = uri(format!("<GetSnapshotUri xmlns=\"{MEDIA}\"><ProfileToken>{token}</ProfileToken></GetSnapshotUri>"))?;
    let stream = uri(format!("<GetStreamUri xmlns=\"{MEDIA}\"><StreamSetup><Stream xmlns=\"http://www.onvif.org/ver10/schema\">RTP-Unicast</Stream><Transport xmlns=\"http://www.onvif.org/ver10/schema\"><Protocol>RTSP</Protocol></Transport></StreamSetup><ProfileToken>{token}</ProfileToken></GetStreamUri>")).unwrap_or_default();
    let g = |k: &str| text(&info, k).unwrap_or_default();
    Ok(Camera { model: format!("{} {}", g("Manufacturer"), g("Model")).trim().to_string(), snapshot, stream })
}

/// Asks the network which cameras are there: (address, name).
pub fn discover(wait: Duration) -> Vec<(String, String)> {
    let id = crate::hex(&crate::random::<16>());
    let probe = format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><e:Envelope xmlns:e=\"http://www.w3.org/2003/05/soap-envelope\" xmlns:w=\"http://schemas.xmlsoap.org/ws/2004/08/addressing\" xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\" xmlns:dn=\"http://www.onvif.org/ver10/network/wsdl\"><e:Header><w:MessageID>uuid:{}-{}-{}-{}-{}</w:MessageID><w:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To><w:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header><e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>", &id[..8], &id[8..12], &id[12..16], &id[16..20], &id[20..]);
    let mut found = BTreeMap::new();
    // By every network card: cameras are often in a network of their own.
    let mut own: Vec<Ipv4Addr> = crate::search::own().into_iter().map(|a| a.0).collect();
    own.push(Ipv4Addr::LOCALHOST);
    let sockets: Vec<UdpSocket> = own.iter().filter_map(|a| UdpSocket::bind((*a, 0)).ok()).collect();
    for s in &sockets {
        let _ = s.set_read_timeout(Some(Duration::from_millis(30)));
        let _ = s.send_to(probe.as_bytes(), GROUP);
        // Multicast on the loopback does not work everywhere: a camera on this computer is asked directly.
        let _ = s.send_to(probe.as_bytes(), ("127.0.0.1", GROUP.1));
    }
    let end = Instant::now() + wait;
    let mut buf = [0u8; 65_536];
    while Instant::now() < end && !sockets.is_empty() {
        for s in &sockets {
            let Ok((n, from)) = s.recv_from(&mut buf) else { continue };
            let t = String::from_utf8_lossy(&buf[..n]);
            let Ok(d) = roxmltree::Document::parse(&t) else { continue };
            let Some(all) = text(&d, "XAddrs") else { continue };
            // Of several addresses the one it answers from: the others may be out of reach.
            let from = from.ip().to_string();
            let web = || all.split_whitespace().filter(|a| a.starts_with("http"));
            let Some(a) = web().find(|a| host(a) == from).or_else(|| web().next()) else { continue };
            // A camera on this computer answers at each of its addresses: once is enough.
            let a = if own.iter().any(|o| o.to_string() == host(a)) { a.replacen(host(a), "127.0.0.1", 1) } else { a.to_string() };
            let name = text(&d, "Scopes").and_then(|s| s.split_whitespace().find_map(|x| x.strip_prefix("onvif://www.onvif.org/name/").map(String::from))).unwrap_or_default();
            found.insert(a, crate::http::query(&format!("x={name}")).remove("x").unwrap_or_default());
        }
    }
    found.into_iter().collect()
}
