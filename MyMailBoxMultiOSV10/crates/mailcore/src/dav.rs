//! CalDAV and CardDAV: finding the calendars or address books behind an address, and keeping one
//! of them the same here and on the server.
use crate::error::{err, Error, Result};
use crate::web;
use base64::Engine;
use quick_xml::events::Event as Xml;

#[derive(Debug, Clone, Default)]
pub struct Entry {
    pub href: String,
    pub etag: String,
    pub data: String,
    pub name: String,
    pub color: String,
    pub kinds: Vec<String>,
    pub principal: String,
    pub home: String,
}

pub fn basic(user: &str, password: &str) -> String {
    format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{user}:{password}")))
}

/// Reads a multistatus answer; the namespaces' prefixes do not matter.
pub fn multistatus(xml: &str) -> Vec<Entry> {
    let mut r = quick_xml::Reader::from_str(xml);
    let mut out = Vec::new();
    let mut path: Vec<String> = Vec::new();
    let mut e = Entry::default();
    let local = |n: &[u8]| String::from_utf8_lossy(n.rsplit(|&b| b == b':').next().unwrap_or(n)).to_lowercase();
    let mut text = String::new();
    loop {
        match r.read_event() {
            Ok(Xml::Start(s)) => {
                let n = local(s.name().as_ref());
                if n == "response" { e = Entry::default(); }
                if path.last().is_some_and(|p| p == "resourcetype") { e.kinds.push(n.clone()); }
                path.push(n);
                text.clear();
            }
            Ok(Xml::Empty(s)) => if path.last().is_some_and(|p| p == "resourcetype") { e.kinds.push(local(s.name().as_ref())); },
            Ok(Xml::Text(t)) => text.push_str(&t.decode().unwrap_or_default()),
            Ok(Xml::GeneralRef(g)) => {
                let name = String::from_utf8_lossy(&g).into_owned();
                match name.as_str() { "amp" => text.push('&'), "lt" => text.push('<'), "gt" => text.push('>'), "quot" => text.push('"'), "apos" => text.push('\''), _ => text.extend(g.resolve_char_ref().ok().flatten()) }
            }
            Ok(Xml::CData(t)) => text.push_str(&String::from_utf8_lossy(&t)),
            Ok(Xml::End(_)) => {
                let n = path.pop().unwrap_or_default();
                let parent = path.last().map(String::as_str).unwrap_or("");
                match n.as_str() {
                    "href" if parent == "response" => e.href = text.trim().to_string(),
                    "href" if parent == "current-user-principal" => e.principal = text.trim().to_string(),
                    "href" if parent == "calendar-home-set" || parent == "addressbook-home-set" => e.home = text.trim().to_string(),
                    "getetag" => e.etag = text.trim().to_string(),
                    "displayname" => e.name = text.trim().to_string(),
                    "calendar-color" => e.color = text.trim().chars().take(7).collect(),
                    "calendar-data" | "address-data" => e.data = text.clone(),
                    "response" => out.push(std::mem::take(&mut e)),
                    _ => {}
                }
                text.clear();
            }
            Ok(Xml::Eof) | Err(_) => break,
            _ => {}
        }
    }
    out
}

fn check(a: web::Answer) -> Result<web::Answer> {
    match a.status {
        200..=299 => Ok(a),
        401 | 403 => err("login", format!("HTTP {}", a.status)),
        404 | 410 => err("not-found", a.url),
        412 => err("conflict", a.url),
        s => err("server", format!("HTTP {s}")),
    }
}

fn propfind(url: &str, auth: &str, depth: &str, props: &str) -> Result<Vec<Entry>> {
    let body = format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\" xmlns:r=\"urn:ietf:params:xml:ns:carddav\" xmlns:a=\"http://apple.com/ns/ical/\"><d:prop>{props}</d:prop></d:propfind>");
    let a = check(web::request("PROPFIND", url, Some(auth), &[("Depth", depth), ("Content-Type", "application/xml; charset=utf-8")], &body)?)?;
    let base = a.url;
    Ok(multistatus(&a.body).into_iter().map(|mut e| {
        for h in [&mut e.href, &mut e.principal, &mut e.home] { if !h.is_empty() { *h = web::join(&base, h); } }
        e
    }).collect())
}

/// The calendars (`contacts`: address books) reachable from an address.
pub fn find(url: &str, auth: &str, contacts: bool) -> Result<Vec<Entry>> {
    let (kind, well_known, home) = if contacts { ("addressbook", "/.well-known/carddav", "<r:addressbook-home-set/>") } else { ("calendar", "/.well-known/caldav", "<c:calendar-home-set/>") };
    let props = "<d:resourcetype/><d:displayname/><a:calendar-color/><d:current-user-principal/>";
    let own = |l: &[Entry]| l.iter().filter(|e| e.kinds.iter().any(|k| k == kind)).cloned().collect::<Vec<_>>();
    let mut last = Error::new("not-found", url);
    for start in [url.to_string(), web::join(url, well_known)] {
        let first = match propfind(&start, auth, "1", props) { Ok(l) => l, Err(e) => { if e.code == "login" { return Err(e); } last = e; continue; } };
        let here = own(&first);
        if !here.is_empty() { return Ok(here); }
        let Some(principal) = first.iter().map(|e| e.principal.clone()).find(|p| !p.is_empty()) else { continue };
        let homes = propfind(&principal, auth, "0", home)?;
        if let Some(h) = homes.iter().map(|e| e.home.clone()).find(|h| !h.is_empty()) {
            let found = own(&propfind(&h, auth, "1", props)?);
            if !found.is_empty() { return Ok(found); }
        }
    }
    Err(last)
}

/// Every entry's address and version.
pub fn versions(url: &str, auth: &str) -> Result<Vec<Entry>> {
    Ok(propfind(url, auth, "1", "<d:getetag/><d:resourcetype/>")?.into_iter().filter(|e| !e.etag.is_empty() && !e.kinds.iter().any(|k| k == "collection")).collect())
}

pub fn get(url: &str, auth: &str) -> Result<web::Answer> {
    check(web::request("GET", url, Some(auth), &[], "")?)
}

/// Stores an entry; `etag` empty: a new one (never overwrites). Answers the new version.
pub fn put(url: &str, auth: &str, etag: &str, kind: &str, data: &str) -> Result<String> {
    let guard = if etag.is_empty() { ("If-None-Match", "*") } else { ("If-Match", etag) };
    Ok(check(web::request("PUT", url, Some(auth), &[guard, ("Content-Type", kind)], data)?)?.etag)
}

pub fn delete(url: &str, auth: &str) -> Result<()> {
    match check(web::request("DELETE", url, Some(auth), &[], "")?) { Err(e) if e.code != "not-found" => Err(e), _ => Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dav_answers_are_read_whatever_the_prefix() {
        let l = multistatus("<D:multistatus xmlns:D='DAV:' xmlns:C='x'><D:response><D:href>/c/1/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>일정 &amp; 업무</D:displayname><calendar-color>#FF0000FF</calendar-color></D:prop></D:propstat></D:response><D:response><D:href>/c/1/a.ics</D:href><D:propstat><D:prop><D:getetag>\"5\"</D:getetag><C:calendar-data><![CDATA[BEGIN:VCALENDAR]]></C:calendar-data></D:prop></D:propstat></D:response></D:multistatus>");
        assert_eq!((l.len(), l[0].name.as_str(), l[0].color.as_str(), l[0].kinds.len()), (2, "일정 & 업무", "#FF0000", 2));
        assert_eq!((l[1].etag.as_str(), l[1].data.as_str()), ("\"5\"", "BEGIN:VCALENDAR"));
        assert_eq!(web::join("https://h.x/a/b", "/c"), "https://h.x/c");
        assert!(web::request("GET", "http://h.x/", Some("Basic x"), &[], "").is_err(), "a password never travels unencrypted");
    }
}
