//! The servers of an address: a table of the well-known services, then the provider's own
//! "autoconfig" file, then Mozilla's public list (only the domain is sent).
use crate::net::{Security, Server};
use serde_json::{json, Value};

struct Preset {
    id: &'static str,
    name: &'static str,
    domains: &'static [&'static str],
    imap: (&'static str, u16, Security),
    pop: (&'static str, u16, Security),
    smtp: (&'static str, u16, Security),
    /// "app": an app password is needed; "oauth:x": sign in with provider x; "enable": IMAP is switched on in the web mail first
    note: &'static str,
    save_sent: bool,
    caldav: &'static str,
    carddav: &'static str,
}

use Security::{StartTls, Tls};
#[rustfmt::skip]
const PRESETS: &[Preset] = &[
    Preset { id: "gmail", name: "Gmail", domains: &["gmail.com", "googlemail.com"], imap: ("imap.gmail.com", 993, Tls), pop: ("pop.gmail.com", 995, Tls), smtp: ("smtp.gmail.com", 465, Tls), note: "app oauth:google", save_sent: false, caldav: "", carddav: "" },
    Preset { id: "microsoft", name: "Outlook.com / Microsoft 365", domains: &["outlook.com", "outlook.kr", "hotmail.com", "live.com", "live.co.kr", "msn.com"], imap: ("outlook.office365.com", 993, Tls), pop: ("outlook.office365.com", 995, Tls), smtp: ("smtp.office365.com", 587, StartTls), note: "oauth:microsoft", save_sent: false, caldav: "", carddav: "" },
    Preset { id: "naver", name: "네이버 메일", domains: &["naver.com"], imap: ("imap.naver.com", 993, Tls), pop: ("pop.naver.com", 995, Tls), smtp: ("smtp.naver.com", 465, Tls), note: "enable app", save_sent: true, caldav: "https://caldav.calendar.naver.com/", carddav: "" },
    Preset { id: "daum", name: "Daum / Kakao 메일", domains: &["daum.net", "hanmail.net", "kakao.com"], imap: ("imap.daum.net", 993, Tls), pop: ("pop.daum.net", 995, Tls), smtp: ("smtp.daum.net", 465, Tls), note: "enable app", save_sent: true, caldav: "", carddav: "" },
    Preset { id: "nate", name: "네이트 메일", domains: &["nate.com", "empas.com"], imap: ("imap.nate.com", 993, Tls), pop: ("pop.nate.com", 995, Tls), smtp: ("smtp.mail.nate.com", 465, Tls), note: "enable", save_sent: true, caldav: "", carddav: "" },
    Preset { id: "icloud", name: "iCloud", domains: &["icloud.com", "me.com", "mac.com"], imap: ("imap.mail.me.com", 993, Tls), pop: ("", 0, Tls), smtp: ("smtp.mail.me.com", 587, StartTls), note: "app", save_sent: true, caldav: "https://caldav.icloud.com/", carddav: "https://contacts.icloud.com/" },
    Preset { id: "yahoo", name: "Yahoo Mail", domains: &["yahoo.com", "yahoo.co.jp", "ymail.com", "aol.com"], imap: ("imap.mail.yahoo.com", 993, Tls), pop: ("pop.mail.yahoo.com", 995, Tls), smtp: ("smtp.mail.yahoo.com", 465, Tls), note: "app", save_sent: false, caldav: "https://caldav.calendar.yahoo.com/", carddav: "" },
    Preset { id: "fastmail", name: "Fastmail", domains: &["fastmail.com", "fastmail.fm"], imap: ("imap.fastmail.com", 993, Tls), pop: ("pop.fastmail.com", 995, Tls), smtp: ("smtp.fastmail.com", 465, Tls), note: "app", save_sent: true, caldav: "https://caldav.fastmail.com/", carddav: "https://carddav.fastmail.com/" },
    Preset { id: "zoho", name: "Zoho Mail", domains: &["zoho.com", "zohomail.com"], imap: ("imap.zoho.com", 993, Tls), pop: ("pop.zoho.com", 995, Tls), smtp: ("smtp.zoho.com", 465, Tls), note: "enable app", save_sent: false, caldav: "https://calendar.zoho.com/caldav/", carddav: "" },
    Preset { id: "yandex", name: "Yandex Mail", domains: &["yandex.com", "yandex.ru"], imap: ("imap.yandex.com", 993, Tls), pop: ("pop.yandex.com", 995, Tls), smtp: ("smtp.yandex.com", 465, Tls), note: "enable app", save_sent: true, caldav: "", carddav: "" },
    Preset { id: "gmx", name: "GMX", domains: &["gmx.com", "gmx.net", "gmx.de"], imap: ("imap.gmx.com", 993, Tls), pop: ("pop.gmx.com", 995, Tls), smtp: ("mail.gmx.com", 465, Tls), note: "enable", save_sent: true, caldav: "", carddav: "" },
    Preset { id: "qq", name: "QQ Mail", domains: &["qq.com", "foxmail.com"], imap: ("imap.qq.com", 993, Tls), pop: ("pop.qq.com", 995, Tls), smtp: ("smtp.qq.com", 465, Tls), note: "enable app", save_sent: true, caldav: "", carddav: "" },
    Preset { id: "netease", name: "NetEase 163", domains: &["163.com", "126.com"], imap: ("imap.163.com", 993, Tls), pop: ("pop.163.com", 995, Tls), smtp: ("smtp.163.com", 465, Tls), note: "enable app", save_sent: true, caldav: "", carddav: "" },
];

fn server(s: (&str, u16, Security)) -> Server {
    Server { host: s.0.into(), port: s.1, security: s.2, any_certificate: false }
}

fn show(p: &Preset) -> Value {
    json!({ "id": p.id, "name": p.name, "domains": p.domains, "imap": server(p.imap), "pop3": server(p.pop), "smtp": server(p.smtp), "note": p.note, "saveSent": p.save_sent, "caldav": p.caldav, "carddav": p.carddav, "source": "preset" })
}

pub fn presets() -> Value {
    PRESETS.iter().map(show).collect()
}

pub fn lookup(email: &str, online: bool) -> Value {
    let domain = email.rsplit('@').next().unwrap_or("").trim().to_lowercase();
    if let Some(p) = PRESETS.iter().find(|p| p.domains.contains(&domain.as_str())) {
        return show(p);
    }
    let plain = !domain.is_empty() && domain.contains('.') && domain.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    if plain && online {
        for url in [format!("https://autoconfig.{domain}/mail/config-v1.1.xml"), format!("https://{domain}/.well-known/autoconfig/mail/config-v1.1.xml"), format!("https://autoconfig.thunderbird.net/v1.1/{domain}")] {
            if let Ok(a) = crate::web::request("GET", &url, None, &[], "") {
                if let Some(found) = (a.status == 200).then(|| autoconfig(&a.body)).flatten() {
                    return found;
                }
            }
        }
    }
    let guess = |p: &str| if domain.is_empty() { String::new() } else { format!("{p}.{domain}") };
    json!({ "id": "", "name": domain, "imap": server((&guess("imap"), 993, Tls)), "pop3": server((&guess("pop"), 995, Tls)), "smtp": server((&guess("smtp"), 465, Tls)), "note": "", "saveSent": true, "caldav": "", "carddav": "", "source": "guess" })
}

pub fn autoconfig(xml: &str) -> Option<Value> {
    use quick_xml::events::Event;
    let mut r = quick_xml::Reader::from_str(xml);
    let (mut imap, mut pop, mut smtp) = (None, None, None);
    let mut current: Option<(String, Server)> = None;
    let mut tag = String::new();
    loop {
        match r.read_event().ok()? {
            Event::Start(e) => {
                tag = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if tag == "incomingServer" || tag == "outgoingServer" {
                    let kind = e.try_get_attribute("type").ok().flatten().map(|a| String::from_utf8_lossy(&a.value).into_owned()).unwrap_or_default();
                    current = Some((kind, Server::default()));
                }
            }
            Event::Text(t) => if let Some((_, s)) = &mut current {
                let v = t.decode().ok()?.trim().to_string();
                match tag.as_str() {
                    "hostname" if !v.is_empty() => s.host = v,
                    "port" => s.port = v.parse().unwrap_or(s.port),
                    "socketType" => s.security = match v.as_str() { "STARTTLS" => StartTls, "plain" => Security::None, "SSL" => Tls, _ => s.security },
                    _ => {}
                }
            },
            Event::End(e) => {
                if matches!(e.name().as_ref(), b"incomingServer" | b"outgoingServer") {
                    if let Some((kind, s)) = current.take().filter(|c| !c.1.host.is_empty() && c.1.security != Security::None) {
                        let slot = match kind.as_str() { "imap" => &mut imap, "pop3" => &mut pop, "smtp" => &mut smtp, _ => continue };
                        slot.get_or_insert(s);
                    }
                }
                tag.clear();
            }
            Event::Eof => break,
            _ => {}
        }
    }
    let smtp = smtp?;
    if imap.is_none() && pop.is_none() {
        return None;
    }
    Some(json!({ "id": "", "name": "", "imap": imap.unwrap_or_default(), "pop3": pop.unwrap_or_default(), "smtp": smtp, "note": "", "saveSent": true, "caldav": "", "carddav": "", "source": "autoconfig" }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accounts_known_services_and_autoconfig() {
        assert_eq!(lookup("a@naver.com", false)["imap"]["host"], "imap.naver.com");
        assert_eq!(lookup("a@HANMAIL.net", false)["id"], "daum");
        assert_eq!(lookup("a@corp.example", false)["source"], "guess");
        let c = autoconfig("<clientConfig><emailProvider id='x'><incomingServer type=\"imap\"><hostname>mx.x.y</hostname><port>143</port><socketType>STARTTLS</socketType></incomingServer><outgoingServer type=\"smtp\"><hostname>s.x.y</hostname><port>465</port><socketType>SSL</socketType></outgoingServer></emailProvider></clientConfig>").unwrap();
        assert_eq!((c["imap"]["port"].as_i64(), c["imap"]["security"].as_str(), c["smtp"]["host"].as_str()), (Some(143), Some("starttls"), Some("s.x.y")));
        assert!(autoconfig("<html>404</html>").is_none());
    }
}
