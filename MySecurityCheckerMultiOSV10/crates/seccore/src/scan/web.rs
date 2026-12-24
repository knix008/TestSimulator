//! A web site: its headers, cookies, pages and forgotten files. With the owner's permission also
//! harmless test input that shows whether the site treats what visitors send as data.
use super::apidoc::{self, Operation};
use super::{network, probes, tls, web_more, Job};
use crate::error::{err, Error, Result};
use crate::http::{fetch, tester, Page};
use crate::model::{Confidence, Finding, Severity};
use crate::util::clip;
use crate::vulndb::encode;
use regex::Regex;
use std::collections::{BTreeMap, HashSet, VecDeque};
use std::net::ToSocketAddrs;
use std::sync::OnceLock;
use std::time::Duration;

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Url {
    pub secure: bool,
    pub host: String,
    pub port: u16,
    /// Starts with "/".
    pub path: String,
    pub query: String,
}
impl Url {
    pub fn parse(text: &str) -> Option<Url> {
        let t = text.trim();
        let (secure, rest) = match t.split_once("://") {
            Some((s, r)) if s.eq_ignore_ascii_case("https") => (true, r),
            Some((s, r)) if s.eq_ignore_ascii_case("http") => (false, r),
            Some(_) => return None,
            None => (true, t),
        };
        let rest = rest.split('#').next()?;
        let at = rest.find(['/', '?']).unwrap_or(rest.len());
        let (place, tail) = rest.split_at(at);
        if place.contains('@') { return None }
        let (host, port) = match place.rsplit_once(':').filter(|(_, p)| !p.contains(']')) {
            Some((h, p)) => (h, p.parse().ok()?),
            None => (place, if secure { 443 } else { 80 }),
        };
        let fine = host.starts_with('[') && host.ends_with(']') || (!host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || "-._".contains(c)));
        if !fine { return None }
        let (path, query) = tail.split_once('?').unwrap_or((tail, ""));
        Some(Url { secure, host: host.to_lowercase(), port, path: if path.is_empty() { "/".into() } else { path.into() }, query: query.into() })
    }
    pub fn origin(&self) -> String {
        let s = if self.secure { "https" } else { "http" };
        if self.port == if self.secure { 443 } else { 80 } { format!("{s}://{}", self.host) } else { format!("{s}://{}:{}", self.host, self.port) }
    }
    pub fn text(&self) -> String {
        format!("{}{}{}{}", self.origin(), self.path, if self.query.is_empty() { "" } else { "?" }, self.query)
    }
    pub fn join(&self, link: &str) -> Option<Url> {
        let l = link.trim().replace("&amp;", "&");
        if l.contains("://") { return Url::parse(&l) }
        if let Some(r) = l.strip_prefix("//") { return Url::parse(&format!("{}://{r}", if self.secure { "https" } else { "http" })) }
        let l = l.split('#').next()?;
        // mailto:, javascript:, data:
        if l.split(['/', '?']).next()?.contains(':') { return None }
        let mut u = self.clone();
        if l.is_empty() { return Some(u) }
        let (path, query) = l.split_once('?').unwrap_or((l, ""));
        u.query = query.into();
        if path.is_empty() { return Some(u) }
        let whole = if path.starts_with('/') { path.to_string() } else { format!("{}/{path}", self.path.rsplit_once('/').map(|p| p.0).unwrap_or("")) };
        let mut parts: Vec<&str> = Vec::new();
        for p in whole.split('/').skip(1) {
            match p { "." => {} ".." => { parts.pop(); } p => parts.push(p) }
        }
        u.path = format!("/{}", parts.join("/"));
        Some(u)
    }
    pub fn same_site(&self, o: &Url) -> bool {
        self.host == o.host && self.port == o.port && self.secure == o.secure
    }
}
fn escape_path(u: &Url) -> String {
    // What a page writes in a link may hold characters a request line must not.
    u.text().chars().map(|c| if c.is_ascii_graphic() && !"\"<>\\^`{|}".contains(c) { c.to_string() } else { encode(&c.to_string()) }).collect()
}

macro_rules! re {
    ($t:expr) => {{
        static R: OnceLock<Regex> = OnceLock::new();
        R.get_or_init(|| Regex::new($t).unwrap())
    }};
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Form {
    pub to: Url,
    pub post: bool,
    pub fields: Vec<(String, String)>,
    pub password: bool,
    pub passwords: usize,
    /// One of them is for a new password, and the least length any of them asks for.
    pub new_password: bool,
    pub least_password: u32,
    /// Takes files without naming the kinds it wants.
    pub upload: bool,
    pub hidden: Vec<String>,
    /// Has a hidden field that looks like a token against forged requests.
    pub token: bool,
}
pub fn attribute(tag: &str, name: &str) -> Option<String> {
    let r = re!(r#"(?is)([a-z_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))"#);
    r.captures_iter(tag).find(|c| c[1].eq_ignore_ascii_case(name)).map(|c| c.get(2).or(c.get(3)).or(c.get(4)).map(|m| m.as_str()).unwrap_or("").to_string())
}
pub fn forms(at: &Url, body: &str) -> Vec<Form> {
    re!(r"(?is)<form\b([^>]*)>(.*?)(?:</form>|$)").captures_iter(body).filter_map(|c| {
        let to = at.join(&attribute(&c[1], "action").unwrap_or_default())?;
        let post = attribute(&c[1], "method").is_some_and(|m| m.eq_ignore_ascii_case("post"));
        let mut f = Form { to, post, fields: vec![], password: false, passwords: 0, new_password: false, least_password: 0, upload: false, hidden: vec![], token: false };
        for i in re!(r"(?is)<(input|textarea|select|button)\b([^>]*)>").captures_iter(&c[2]) {
            let kind = attribute(&i[2], "type").unwrap_or_default().to_lowercase();
            if kind == "password" {
                f.password = true;
                f.passwords += 1;
                f.new_password |= attribute(&i[2], "autocomplete").is_some_and(|a| a.contains("new-password"));
                f.least_password = f.least_password.max(attribute(&i[2], "minlength").and_then(|n| n.parse().ok()).unwrap_or(0));
            }
            f.upload |= kind == "file" && attribute(&i[2], "accept").is_none_or(|a| a.trim().is_empty() || a.contains("*/*"));
            let Some(name) = attribute(&i[2], "name") else { continue };
            if kind == "hidden" { f.hidden.push(name.clone()) }
            f.token |= re!(r"(?i)csrf|xsrf|token|nonce|authenticity|__requestverification").is_match(&name);
            if !matches!(kind.as_str(), "file" | "submit" | "button" | "image" | "reset") { f.fields.push((name, attribute(&i[2], "value").unwrap_or_default())) }
        }
        Some(f)
    }).collect()
}
pub fn links(at: &Url, body: &str) -> Vec<Url> {
    re!(r#"(?is)<(?:a|area|iframe|frame)\b([^>]*)>"#).captures_iter(body).filter_map(|c| attribute(&c[1], "href").or_else(|| attribute(&c[1], "src"))).filter_map(|l| at.join(&l)).collect()
}

pub struct Site<'a> {
    pub job: &'a Job,
    pub agent: ureq::Agent,
    pub headers: Vec<(String, String)>,
    pause: Duration,
}
impl Site<'_> {
    pub fn get(&self, u: &Url) -> Option<Page> {
        self.send("GET", u, "", &[])
    }
    pub fn send(&self, method: &str, u: &Url, body: &str, more: &[(&str, &str)]) -> Option<Page> {
        if self.job.stopped() { return None }
        if !self.pause.is_zero() { std::thread::sleep(self.pause) }
        let mut h: Vec<(&str, &str)> = self.headers.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
        h.extend(more);
        fetch(&self.agent, method, &escape_path(u), &h, body).ok()
    }
}

/// The user's own headers for this site (a session cookie): from the vault, or given for this one scan.
fn own_headers(job: &Job) -> Vec<(String, String)> {
    job.secret("headers").unwrap_or_default().lines().filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_string(), v.trim().to_string())).filter(|(k, _)| !k.is_empty()).collect()
}

pub fn scan(job: &Job) -> Result<()> {
    let mut start = Url::parse(&job.target.address).ok_or_else(|| Error::new("address", &job.target.address))?;
    let site = Site { job, agent: tester(job.target.number("timeout", 15, 2, 120)), headers: own_headers(job), pause: Duration::from_millis(job.target.number("pause", 0, 0, 10_000)) };
    job.step("connect", 0, 0);
    // To the real beginning: http → https, a.com → www.a.com, but not away from the site.
    let bare = |h: &str| h.trim_start_matches("www.").to_string();
    let mut first = None;
    for _ in 0..6 {
        job.check()?;
        let p = match fetch(&site.agent, "GET", &escape_path(&start), &site.headers.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect::<Vec<_>>(), "") {
            Ok(p) => p,
            // Typed without https:// and there is none.
            Err(_) if !job.target.address.contains("://") && start.secure => {
                start = Url { secure: false, port: if start.port == 443 { 80 } else { start.port }, ..start };
                continue;
            }
            Err(e) => return Err(e),
        };
        match p.header("location").filter(|_| (300..400).contains(&p.status)).and_then(|l| start.join(l)) {
            Some(n) if bare(&n.host) == bare(&start.host) && n != start => start = n,
            Some(n) if n != start => {
                job.note("moved-away", n.origin());
                first = Some(p);
                break;
            }
            _ => {
                first = Some(p);
                break;
            }
        }
    }
    let Some(first) = first else { return err("too-many-redirects", start.text()) };
    if !job.target.authorized && !network::private(&start.host) { return err("not-authorized", start.host) }
    let place = start.origin();
    job.asset("site", &place, "", start.text(), format!("HTTP {}", first.status));

    let tested = ["web.xss", "web.sqli-error", "web.sqli-boolean", "web.traversal", "web.redirect", "web.ssti", "web.crlf"];
    for r in crate::catalog::all().order.iter().filter(|r| r.starts_with("web.")) {
        if job.target.active() || !tested.contains(&r.as_str()) && !web_more::ACTIVE.contains(&r.as_str()) { job.looked(r) }
    }
    transport(&site, &start);
    let mut software: Vec<(String, String, String)> = Vec::new();
    for f in header_findings(&place, &start, &first) { job.add(f) }
    job.announced(&place, first.header("server").unwrap_or(""));
    let shown: String = ["server", "x-powered-by", "x-aspnet-version", "x-generator"].iter().filter_map(|h| first.header(h).map(|v| format!("{h}: {v}\n"))).collect();
    let generator = re!(r#"(?is)<meta\b[^>]*name=["']?generator["']?[^>]*>"#).find(&first.body).and_then(|m| attribute(m.as_str(), "content")).unwrap_or_default();
    for (n, v) in probes::products(&format!("{shown}{generator}")) {
        job.asset("software", &n, &v, &place, "");
        software.push((n, v, place.clone()));
    }
    if shown.chars().any(|c| c.is_ascii_digit()) {
        job.add(Finding::of("web.version-shown", &place).param("name", shown.trim().replace('\n', ", ")).param("key", "server").evidence(&shown));
    }

    let api = described(&site, &start);
    let pages = crawl(&site, &start, &first, &api)?;
    for (u, p) in &pages {
        job.asset("page", &u.path, "", u.text(), format!("HTTP {}", p.status));
        for f in page_findings(u, p).into_iter().chain(web_more::page(u, p)) { job.add(f) }
    }
    unlocked(&site, &api, &pages);
    libraries(job, &start, &pages);
    exposed(&site, &start, &pages)?;
    web_more::site(&site, &start, &pages)?;
    if job.target.active() {
        web_more::active(&site, &start, &pages)?;
        active(&site, &pages)?;
    } else { job.note("passive-only", "") }
    job.look_up_software(&software, "vuln.service")
}

/// https, its certificate and whether plain http leads to it.
fn transport(site: &Site, start: &Url) {
    let place = start.origin();
    let wait = Duration::from_secs(5);
    if start.secure {
        if let Some(to) = (start.host.trim_matches(['[', ']']), start.port).to_socket_addrs().ok().and_then(|mut l| l.next()) {
            let name = if start.host.parse::<std::net::IpAddr>().is_ok() || start.host.starts_with('[') { "" } else { &start.host };
            site.job.add_all(tls::check(to, name, &place, wait));
            tls::looked(site.job);
        }
        if start.port == 443 {
            let plain = Url { secure: false, port: 80, path: "/".into(), query: String::new(), ..start.clone() };
            // Without the user's own headers: this goes over an open line.
            if let Ok(p) = fetch(&site.agent, "GET", &plain.text(), &[], "") {
                if !p.header("location").is_some_and(|l| l.starts_with("https://")) && p.status < 400 {
                    site.job.add(Finding::of("web.no-redirect", plain.origin()).evidence(format!("GET {} → {}", plain.text(), p.status)));
                }
            }
        }
    } else {
        site.job.add(Finding::of("web.no-https", &place));
    }
    if let Some(p) = site.send("TRACE", start, "", &[("x-seccheck", "trace")]) {
        if p.status == 200 && p.body.to_lowercase().contains("x-seccheck") { site.job.add(Finding::of("web.trace", &place).evidence(format!("TRACE → 200\n{}", crate::scan::source::hide(&clip(&p.body, 200))))) }
    }
    let foreign = "https://origin-check.invalid";
    if let Some(p) = site.send("GET", start, "", &[("origin", foreign)]) {
        if p.header("access-control-allow-origin") == Some(foreign) && p.header("access-control-allow-credentials") == Some("true") {
            site.job.add(Finding::of("web.cors-reflect", &place).evidence(format!("Origin: {foreign}\nAccess-Control-Allow-Origin: {foreign}\nAccess-Control-Allow-Credentials: true")));
        }
    }
}

pub fn header_findings(place: &str, u: &Url, p: &Page) -> Vec<Finding> {
    let mut out = Vec::new();
    if u.secure && !p.header("strict-transport-security").is_some_and(|h| re!(r"max-age=\D?(\d+)").captures(h).and_then(|c| c[1].parse::<u64>().ok()).unwrap_or(0) >= 15_552_000) {
        out.push(Finding::of("web.hsts", place).evidence(format!("Strict-Transport-Security: {}", p.header("strict-transport-security").unwrap_or("-"))));
    }
    if p.is_html() {
        let meta = re!(r#"(?is)<meta\b[^>]*http-equiv=["']?content-security-policy["']?[^>]*>"#).find(&p.body).and_then(|m| attribute(m.as_str(), "content"));
        let policy = p.header("content-security-policy").map(String::from).or(meta).unwrap_or_default().to_lowercase();
        if policy.is_empty() {
            out.push(Finding::of("web.csp", place));
        } else {
            let part = |n: &str| policy.split(';').map(str::trim).find(|d| d.split(' ').next() == Some(n)).unwrap_or("").to_string();
            let script = if part("script-src").is_empty() { part("default-src") } else { part("script-src") };
            let strict = script.contains("'nonce-") || script.contains("'sha") || script.contains("'strict-dynamic'");
            let mut weak: Vec<&str> = Vec::new();
            if script.is_empty() { weak.push("script-src missing") }
            if script.contains("'unsafe-inline'") && !strict { weak.push("'unsafe-inline'") }
            if script.contains("'unsafe-eval'") { weak.push("'unsafe-eval'") }
            if script.split(' ').any(|s| matches!(s, "*" | "http:" | "https:")) && !strict { weak.push("*") }
            if !weak.is_empty() { out.push(Finding::of("web.csp-weak", place).param("list", weak.join(", ")).evidence(&policy)) }
        }
        if p.header("x-frame-options").is_none() && !policy.contains("frame-ancestors") { out.push(Finding::of("web.frame", place)) }
        if p.header("referrer-policy").is_none() { out.push(Finding::of("web.referrer", place)) }
    }
    if !p.header("x-content-type-options").is_some_and(|h| h.eq_ignore_ascii_case("nosniff")) { out.push(Finding::of("web.nosniff", place)) }
    out
}
fn cookies(u: &Url, p: &Page) -> Vec<Finding> {
    let mut out = Vec::new();
    for c in p.all("set-cookie") {
        let name = c.split('=').next().unwrap_or("").trim().to_string();
        let flags: Vec<String> = c.split(';').skip(1).map(|f| f.trim().to_lowercase()).collect();
        let has = |n: &str| flags.iter().any(|f| f == n || f.starts_with(&format!("{n}=")));
        // The value of a session cookie is a secret.
        let shown = format!("Set-Cookie: {name}=****; {}", flags.join("; "));
        let session = re!(r"(?i)sess|sid|auth|token|login|jwt").is_match(&name) && !re!(r"(?i)csrf|xsrf").is_match(&name);
        let mut add = |rule: &str| {
            let mut f = Finding::of(rule, u.origin()).param("name", &name).evidence(&shown);
            if !session && f.severity > Severity::Low { f.severity = Severity::Low }
            out.push(f);
        };
        if u.secure && !has("secure") { add("web.cookie-secure") }
        if !has("httponly") && session { add("web.cookie-httponly") }
        if !has("samesite") { add("web.cookie-samesite") }
    }
    out
}

const ERRORS: &str = r"(?i)Traceback \(most recent call last\)|Fatal error: .{0,200} on line|Warning: .{0,200}\.php on line|at [\w.$]+\([\w]+\.java:\d+\)|Server Error in '/|Microsoft OLE DB Provider|You're seeing this error because you have <code>DEBUG = True|Whoops, looks like something went wrong|ActionController::|SQLSTATE\[\w+\]|Unhandled exception at";

pub fn page_findings(u: &Url, p: &Page) -> Vec<Finding> {
    let mut out = cookies(u, p);
    let at = format!("{}{}", u.origin(), u.path);
    if let Some(m) = re!(ERRORS).find(&p.body) { out.push(Finding::of("web.error-shown", &at).param("name", clip(m.as_str(), 60)).param("key", "error").evidence(clip(m.as_str(), 300))) }
    if !p.is_html() { return out }
    if re!(r"(?i)<title>\s*(?:Index of /|Directory listing for|\[To Parent Directory\])").is_match(&p.body) { out.push(Finding::of("web.dir-list", &at)) }
    if u.secure {
        if let Some(m) = re!(r#"(?i)<(?:script|iframe|link|img|video|audio|object)\b[^>]*\b(?:src|href|data)=["']http://[^"']+"#).find(&p.body).filter(|m| !re!(r#"(?i)<link\b[^>]*rel=["']?(?:canonical|alternate|profile|dns-prefetch|shortlink)"#).is_match(m.as_str())) {
            out.push(Finding::of("web.mixed", &at).evidence(m.as_str()));
        }
    }
    for f in forms(u, &p.body) {
        let shown = format!("{} {} ({})", if f.post { "POST" } else { "GET" }, f.to.path, f.fields.iter().map(|f| f.0.as_str()).collect::<Vec<_>>().join(", "));
        if f.password && (!u.secure || !f.to.secure) { out.push(Finding::of("web.password-http", &at).param("key", &f.to.path).evidence(&shown)) }
        if f.password && !f.post { out.push(Finding::of("web.password-get", &at).param("key", &f.to.path).evidence(&shown)) }
        let lax = p.all("set-cookie").any(|c| re!(r"(?i)samesite=(?:lax|strict)").is_match(c));
        if f.post && !f.token && !lax && f.to.host == u.host { out.push(Finding::of("web.csrf", &at).param("key", &f.to.path).confidence(Confidence::Low).evidence(&shown)) }
    }
    for c in re!(r"(?is)<(?:script|link)\b([^>]*)>").captures_iter(&p.body) {
        let link = c[0].to_lowercase().starts_with("<link");
        if link && !attribute(&c[1], "rel").is_some_and(|r| r.eq_ignore_ascii_case("stylesheet")) { continue }
        let Some(to) = attribute(&c[1], if link { "href" } else { "src" }).and_then(|l| u.join(&l)) else { continue };
        if to.host != u.host && attribute(&c[1], "integrity").is_none() { out.push(Finding::of("web.sri", u.origin()).param("name", format!("{}{}", to.host, to.path)).evidence(clip(&c[0], 300))) }
    }
    out
}

/// Where descriptions of an API usually lie.
const DESCRIPTIONS: &[&str] = &["/openapi.json", "/v3/api-docs", "/swagger.json", "/swagger/v1/swagger.json", "/api/openapi.json"];
/// The addresses of the site's API: from the description the user named (a file, or an address on
/// this site), else from one of the usual places.
fn described(site: &Site, start: &Url) -> Vec<Operation> {
    let given = site.job.target.text("apiDoc").trim();
    let get = |u: &Url| site.get(u).filter(|p| p.status == 200).and_then(|p| apidoc::read(&p.body, start));
    let found = if given.is_empty() {
        if !site.job.target.flag("api", true) { return vec![] }
        DESCRIPTIONS.iter().filter_map(|p| start.join(p)).find_map(|u| get(&u))
    } else if std::path::Path::new(given).is_file() {
        std::fs::read_to_string(given).ok().and_then(|t| apidoc::read(&t, start))
    } else {
        start.join(given).filter(|u| u.same_site(start)).and_then(|u| get(&u))
    };
    let Some((list, others)) = found else { if !given.is_empty() { site.job.note("no-api", given) } return vec![] };
    if others > 0 { site.job.note("api-not-sent", others) }
    list
}
/// What the description locks must not open without a key.
fn unlocked(site: &Site, api: &[Operation], pages: &[(Url, Page)]) {
    if !site.headers.is_empty() || !api.iter().any(|o| o.locked) { return }
    site.job.looked("web.api-open");
    for o in api.iter().filter(|o| o.locked) {
        let Some((_, p)) = pages.iter().find(|(u, _)| *u == o.at) else { continue };
        if p.status == 200 && !p.is_html() && !p.body.trim().is_empty() { site.job.add(Finding::of("web.api-open", o.at.text()).param("name", format!("GET {}", o.at.path)).param("key", &o.at.path).confidence(Confidence::High).evidence(super::source::hide(&clip(&p.body, 200)))) }
    }
}

fn crawl(site: &Site, start: &Url, first: &Page, api: &[Operation]) -> Result<Vec<(Url, Page)>> {
    let most = site.job.target.number("pages", 60, 1, 2000) as usize;
    let skip = re!(r"(?i)logout|log-out|signout|sign-out|logoff|delete|remove|unsubscribe|\.(?:png|jpe?g|gif|svg|webp|ico|css|js|woff2?|ttf|pdf|zip|gz|exe|msi|dmg|mp[34]|webm|docx?|xlsx?|pptx?)$");
    let mut seen: HashSet<(String, String)> = HashSet::new();
    // One page per path and set of parameter names: a calendar has endless values.
    let shape = |u: &Url| (u.path.clone(), u.query.split('&').map(|p| p.split('=').next().unwrap_or("")).collect::<Vec<_>>().join("&"));
    let mut queue: VecDeque<Url> = VecDeque::new();
    seen.insert(shape(start));
    let mut out = vec![(start.clone(), first.clone())];
    let mut follow = |from: &Url, p: &Page, queue: &mut VecDeque<Url>| {
        let moved = p.header("location").and_then(|l| from.join(l));
        for l in links(from, &p.body).into_iter().chain(moved) {
            if l.same_site(start) && !skip.is_match(&l.path) && !skip.is_match(&l.query) && seen.insert(shape(&l)) { queue.push_back(l) }
        }
    };
    follow(start, first, &mut queue);
    if let Some(p) = site.get(&start.join("/sitemap.xml").unwrap()).filter(|p| p.status == 200) {
        let list: String = re!(r"<loc>\s*([^<\s]+)\s*</loc>").captures_iter(&p.body).map(|c| format!("<a href=\"{}\">", &c[1])).collect();
        follow(start, &Page { body: list, ..Default::default() }, &mut queue);
    }
    // Links as a page would write them, so that the same rules apply to them.
    let list: String = api.iter().map(|o| format!("<a href=\"{}\">", o.at.text())).collect();
    follow(start, &Page { body: list, ..Default::default() }, &mut queue);
    // Pages the user saw while browsing through this program.
    let list: String = site.job.target.text("seeds").lines().filter(|l| l.starts_with('/') && !l.starts_with("//")).map(|l| format!("<a href=\"{}\">", l.replace('"', "%22"))).collect();
    follow(start, &Page { body: list, ..Default::default() }, &mut queue);
    while !queue.is_empty() && out.len() < most {
        site.job.check()?;
        let n = queue.len().min(most - out.len()).min(24);
        site.job.step("crawl", out.len(), (out.len() + queue.len()).min(most));
        let batch: Vec<Url> = queue.drain(..n).collect();
        let got = site.job.pool(6, batch, |_, u| site.get(&u).map(|p| (u, p)));
        for (u, p) in got {
            follow(&u, &p, &mut queue);
            if p.status != 404 { out.push((u, p)) }
        }
    }
    if !queue.is_empty() { site.job.note("pages-left", queue.len()) }
    Ok(out)
}

/// JavaScript libraries by the version in their address, looked up as npm packages.
fn libraries(job: &Job, start: &Url, pages: &[(Url, Page)]) {
    let mut found: BTreeMap<(String, String), String> = BTreeMap::new();
    let r = re!(r"(?i)(?:^|/)(jquery-ui|jquery-migrate|jquery|bootstrap|angular(?:js)?|vue|react-dom|react|lodash|underscore|moment|handlebars|axios|dompurify|d3|chart\.js|swiper|select2|backbone|ember|knockout|mustache|tinymce|ckeditor)(?:[@/.-]|\.min)*v?(\d+\.\d+\.\d+)");
    for (u, p) in pages {
        for c in re!(r"(?is)<script\b([^>]*)>").captures_iter(&p.body) {
            let Some(src) = attribute(&c[1], "src") else { continue };
            if let Some(m) = r.captures(&src) {
                let name = match m[1].to_lowercase().as_str() { "angularjs" => "angular".into(), n => n.to_string() };
                found.entry((name, m[2].to_string())).or_insert_with(|| u.join(&src).map(|u| u.text()).unwrap_or(src.clone()));
            }
        }
    }
    let list: Vec<crate::vulndb::Package> = found.into_iter().map(|((name, version), at)| {
        job.asset("library", &name, &version, &at, "npm");
        crate::vulndb::Package { ecosystem: "npm".into(), name, version, file: start.origin() }
    }).collect();
    if !list.is_empty() { let _ = job.look_up_packages(&list, "vuln.package"); }
}

/// Files that should not be there: path, rule, what the content must look like.
const FILES: &[(&str, &str, &str)] = &[
    ("/.git/HEAD", "web.exposed-repo", r"^(?:ref: refs/|[0-9a-f]{40})"),
    ("/.git/config", "web.exposed-repo", r"(?m)^\[core\]"),
    ("/.svn/wc.db", "web.exposed-repo", r"^SQLite format 3"),
    ("/.hg/requires", "web.exposed-repo", r"(?m)^(?:revlogv1|store|dotencode)$"),
    ("/.env", "web.exposed-env", r"(?m)^[A-Z][A-Z0-9_]{2,}\s*=\s*\S"),
    ("/.env.local", "web.exposed-env", r"(?m)^[A-Z][A-Z0-9_]{2,}\s*=\s*\S"),
    ("/.env.production", "web.exposed-env", r"(?m)^[A-Z][A-Z0-9_]{2,}\s*=\s*\S"),
    ("/.aws/credentials", "web.exposed-env", r"aws_access_key_id"),
    ("/config.json", "web.exposed-env", r#"(?i)"[\w-]*(?:password|secret|private_?key)[\w-]*"\s*:\s*"[^"]{4,}"#),
    ("/wp-config.php.bak", "web.exposed-env", r"DB_PASSWORD"),
    ("/wp-config.php~", "web.exposed-env", r"DB_PASSWORD"),
    ("/wp-config.php.old", "web.exposed-env", r"DB_PASSWORD"),
    ("/wp-config.php.save", "web.exposed-env", r"DB_PASSWORD"),
    ("/docker-compose.yml", "web.exposed-env", r"(?m)^services:\s*$"),
    ("/.npmrc", "web.exposed-env", r"_authToken\s*="),
    ("/.vscode/sftp.json", "web.exposed-env", r#""(?:password|privateKeyPath)"\s*:"#),
    ("/appsettings.json", "web.exposed-env", r#""ConnectionStrings"\s*:"#),
    ("/web.config", "web.exposed-env", r"(?i)<configuration"),
    ("/.htpasswd", "web.exposed-env", r"(?m)^[^:\s<]+:(?:\$apr1\$|\$2[aby]\$|\{SHA\})"),
    ("/id_rsa", "web.exposed-env", r"PRIVATE KEY-----"),
    ("/backup.sql", "web.exposed-backup", r"(?i)CREATE TABLE|INSERT INTO|-- MySQL dump"),
    ("/dump.sql", "web.exposed-backup", r"(?i)CREATE TABLE|INSERT INTO|-- MySQL dump"),
    ("/database.sql", "web.exposed-backup", r"(?i)CREATE TABLE|INSERT INTO|-- MySQL dump"),
    ("/backup.zip", "web.exposed-backup", r"^PK\x03\x04"),
    ("/www.zip", "web.exposed-backup", r"^PK\x03\x04"),
    ("/phpinfo.php", "web.exposed-info", r"(?i)<title>(?:PHP \d|phpinfo\(\))"),
    ("/info.php", "web.exposed-info", r"(?i)<title>(?:PHP \d|phpinfo\(\))"),
    ("/server-status", "web.exposed-info", r"(?i)Apache Server Status"),
    ("/nginx_status", "web.exposed-info", r"(?i)Active connections:"),
    ("/storage/logs/laravel.log", "web.exposed-info", r"(?m)^\[\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d[^\]]*\] \w+\.(?:ERROR|INFO|DEBUG|WARNING)"),
    ("/wp-content/debug.log", "web.exposed-info", r"PHP (?:Notice|Warning|Deprecated|Fatal error)"),
    ("/_profiler/", "web.exposed-info", r"(?i)<title>Symfony Profiler"),
    ("/telescope/requests", "web.exposed-info", r"(?i)<title>[^<]*Telescope"),
    ("/metrics", "web.exposed-info", r"(?m)^# HELP \w+"),
    ("/trace.axd", "web.exposed-info", r"(?i)Application Trace"),
    ("/composer.lock", "web.exposed-info", r#""packages"\s*:\s*\["#),
    ("/package-lock.json", "web.exposed-info", r#""lockfileVersion"\s*:"#),
    ("/.DS_Store", "web.exposed-info", r"^\x00\x00\x00\x01Bud1"),
    ("/debug/pprof/", "web.exposed-info", r"(?i)/debug/pprof/"),
    ("/elmah.axd", "web.exposed-info", r"(?i)Error Log for"),
    ("/actuator/env", "web.exposed-actuator", r#""propertySources""#),
    ("/actuator/heapdump", "web.exposed-actuator", r"^JAVA PROFILE"),
    ("/actuator/configprops", "web.exposed-actuator", r#""contexts"\s*:"#),
    ("/actuator/mappings", "web.exposed-actuator", r#""dispatcherServlets"\s*:"#),
    ("/jolokia/list", "web.exposed-actuator", r#""java\.lang"\s*:"#),
    ("/actuator/health", "web.exposed-info", r#""components"\s*:"#),
    ("/mob", "web.vm-mob", r"(?i)Managed Object (?:Browser|Type)"),
    ("/swagger-ui.html", "web.api-docs", r"(?i)swagger"),
    ("/swagger/index.html", "web.api-docs", r"(?i)swagger"),
    ("/openapi.json", "web.api-docs", r#""openapi"\s*:"#),
    ("/v3/api-docs", "web.api-docs", r#""openapi"\s*:"#),
    ("/swagger.json", "web.api-docs", r#""swagger"\s*:"#),
];
fn exposed(site: &Site, start: &Url, pages: &[(Url, Page)]) -> Result<()> {
    let mut tries: Vec<(Url, &str, &str)> = FILES.iter().filter_map(|f| Some((start.join(f.0)?, f.1, f.2))).collect();
    // Folders seen on the way: do they list their files?
    let folders: HashSet<String> = pages.iter().filter_map(|(u, _)| u.path.rsplit_once('/').map(|p| format!("{}/", p.0))).filter(|p| p.len() > 1).take(30).collect();
    let listing = r"(?i)<title>\s*(?:Index of /|Directory listing for)";
    for f in folders.iter().map(String::as_str).chain(["/uploads/", "/images/", "/backup/", "/files/", "/static/"]) {
        if let Some(u) = start.join(f) { tries.push((u, "web.dir-list", listing)) }
    }
    tries.retain(|t| site.job.on(t.1));
    let total = tries.len();
    site.job.pool(6, tries, |n, (u, rule, sign)| {
        site.job.step("files-exposed", n, total);
        let p = site.get(&u).filter(|p| p.status == 200)?;
        let ok = Regex::new(sign).unwrap().is_match(&p.body);
        // The front page for every address is not a find.
        if !ok || (p.is_html() && rule == "web.exposed-env") { return None }
        let shown = if rule.ends_with("env") || rule.ends_with("backup") { format!("GET {} → 200, {} bytes", u.path, p.body.len()) } else { format!("GET {} → 200\n{}", u.path, clip(&crate::scan::source::hide(&p.body), 200)) };
        site.job.add(Finding::of(rule, u.text()).param("name", &u.path).evidence(shown));
        Some(())
    });
    site.job.check()
}

// ── active ──

/// A place that takes input: an address with one parameter to fill in.
#[derive(Clone, Hash, PartialEq, Eq, Debug)]
pub struct Spot {
    pub to: Url,
    pub post: bool,
    fields: Vec<(String, String)>,
    which: usize,
}
impl Spot {
    pub fn name(&self) -> &str {
        &self.fields[self.which].0
    }
    pub fn value(&self) -> &str {
        &self.fields[self.which].1
    }
}
fn decode(t: &str) -> String {
    let b = t.replace('+', " ").into_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| b.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok());
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}
fn spots(pages: &[(Url, Page)], post: bool) -> Vec<Spot> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut add = |to: Url, post: bool, fields: Vec<(String, String)>| {
        for which in 0..fields.len() {
            if seen.insert((to.path.clone(), post, fields[which].0.clone())) { out.push(Spot { to: Url { query: String::new(), ..to.clone() }, post, fields: fields.clone(), which }) }
        }
    };
    let origin = &pages[0].0;
    for (u, p) in pages {
        for l in links(u, &p.body).into_iter().chain([u.clone()]).filter(|l| l.same_site(origin) && !l.query.is_empty()) {
            let f = l.query.split('&').filter_map(|p| { let (k, v) = p.split_once('=').unwrap_or((p, "")); (!k.is_empty()).then(|| (decode(k), decode(v))) }).collect();
            add(l, false, f);
        }
        for f in forms(u, &p.body) {
            // A form that logs in, or that sends something off, only when the user asked for forms.
            if f.to.same_site(origin) && (!f.post || post) && !f.password { add(f.to, f.post, f.fields) }
        }
    }
    out
}
pub fn try_value(site: &Site, s: &Spot, value: &str) -> Option<Page> {
    let q = s.fields.iter().enumerate().map(|(i, (k, v))| format!("{}={}", encode(k), encode(if i == s.which { value } else if v.is_empty() { "1" } else { v }))).collect::<Vec<_>>().join("&");
    if s.post { site.send("POST", &s.to, &q, &[("content-type", "application/x-www-form-urlencoded")]) } else { site.get(&Url { query: q, ..s.to.clone() }) }
}

const DATABASES: &[(&str, &str)] = &[
    ("MySQL", r"(?i)You have an error in your SQL syntax|mysql_fetch|MySqlException|check the manual that corresponds to your (?:MySQL|MariaDB)"),
    ("PostgreSQL", r"(?i)PG::SyntaxError|unterminated quoted string at or near|PSQLException|syntax error at or near"),
    ("SQL Server", r"(?i)Unclosed quotation mark after the character string|SqlException|Incorrect syntax near"),
    ("Oracle", r"ORA-0(?:0933|1756|0921|0936)"),
    ("SQLite", r#"(?i)SQLite3?::(?:SQL)?Exception|sqlite3\.OperationalError|near ".{1,20}": syntax error|unrecognized token:"#),
];
/// Pages as text without what changes by itself: numbers and long words (tokens).
fn gist(p: &Page) -> HashSet<String> {
    p.body.split(|c: char| !c.is_alphabetic()).filter(|w| w.len() > 1 && w.len() < 24).map(String::from).collect()
}
pub fn alike(a: &Page, b: &Page) -> f64 {
    if a.status != b.status { return 0.0 }
    let (x, y) = (gist(a), gist(b));
    let all = x.union(&y).count();
    if all == 0 { 1.0 } else { x.intersection(&y).count() as f64 / all as f64 }
}

/// The text around a place in it.
pub fn clip_at(text: &str, at: usize) -> String {
    let from = (0..=at.saturating_sub(40)).rev().find(|n| text.is_char_boundary(*n)).unwrap_or(0);
    clip(&text[from..], 160)
}

fn active(site: &Site, pages: &[(Url, Page)]) -> Result<()> {
    let list = spots(pages, site.job.target.flag("forms", false));
    if list.is_empty() { site.job.note("no-input", "") }
    let total = list.len();
    let threads = site.job.target.number("activeThreads", 4, 1, 16) as usize;
    site.job.pool(threads, list, |n, s| {
        site.job.step("active", n, total);
        site.job.add_all(probe(site, &s, &pages[0]));
        Some(())
    });
    site.job.check()
}
fn probe(site: &Site, s: &Spot, home: &(Url, Page)) -> Vec<Finding> {
    let mut out = Vec::new();
    let Some(base) = try_value(site, s, if s.value().is_empty() { "1" } else { s.value() }) else { return out };
    let at = format!("{}{}", s.to.origin(), s.to.path);
    let ask = |rule: &str, value: &str| site.job.on(rule).then(|| try_value(site, s, value)).flatten();
    let hit = |rule: &str, value: &str, seen: &str| Finding::of(rule, &at).param("name", s.name()).param("key", s.name()).evidence(format!("{} {}\n{} = {value}\n→ {}", if s.post { "POST" } else { "GET" }, s.to.path, s.name(), clip(seen, 300)));
    // Seen only once it may have been chance.
    let sure = |twice: bool| if twice { Confidence::High } else { Confidence::Low };
    let near = |text: &str, what: &str| text.find(what).map(|i| clip_at(text, i)).unwrap_or_default();

    let mark = format!("zq{}", &crate::util::random_id()[..6]);
    let html = format!("{mark}'\"<{mark}>");
    if let Some(p) = ask("web.xss", &html) {
        if p.is_html() && p.body.contains(&format!("<{mark}>")) {
            let other = format!("zq{}", &crate::util::random_id()[..6]);
            let twice = ask("web.xss", &format!("{other}'\"<{other}>")).is_some_and(|p| p.is_html() && p.body.contains(&format!("<{other}>")));
            out.push(hit("web.xss", &html, &near(&p.body, &format!("<{mark}>"))).confidence(sure(twice)));
        }
    }
    let mut sql = false;
    if let Some(p) = ask("web.sqli-error", &format!("{}'\"", s.value())) {
        for (db, sign) in DATABASES {
            let r = Regex::new(sign).unwrap();
            if let Some(m) = r.find(&p.body).filter(|_| !r.is_match(&base.body)) {
                // Again with the quotation mark, and again without: only the first must fail.
                let twice = ask("web.sqli-error", &format!("{}'", s.value())).is_some_and(|p| r.is_match(&p.body)) && try_value(site, s, if s.value().is_empty() { "1" } else { s.value() }).is_some_and(|p| !r.is_match(&p.body));
                out.push(hit("web.sqli-error", &format!("{}'\"", s.value()), &near(&p.body, m.as_str())).param("db", db).confidence(sure(twice)));
                sql = true;
                break;
            }
        }
    }
    if !sql && base.status < 400 && site.job.on("web.sqli-boolean") {
        let v = if s.value().is_empty() { "1" } else { s.value() };
        let numeric = v.chars().all(|c| c.is_ascii_digit());
        let pairs = [Some((format!("{v}' AND '1'='1"), format!("{v}' AND '1'='2"))), numeric.then(|| (format!("{v} AND 1=1"), format!("{v} AND 1=2")))];
        for (yes, no) in pairs.into_iter().flatten() {
            // True must look like the page itself and false must not, twice.
            let same = |value: &str| try_value(site, s, value).map(|p| alike(&base, &p));
            let round = || matches!((same(&yes), same(&no)), (Some(a), Some(b)) if a > 0.95 && b < 0.85);
            if round() && round() && same(v).is_some_and(|a| a > 0.95) {
                out.push(hit("web.sqli-boolean", &yes, &format!("{yes} ≈ {v}, {no} ≠ {v}")).confidence(Confidence::Medium));
                sql = true;
                break;
            }
        }
    }
    out.extend(web_more::probe(site, s, &base, sql, home));
    for (value, sign) in [("../../../../../../../../etc/passwd", r"root:[^:\n]*:0:0:"), ("..\\..\\..\\..\\..\\..\\..\\windows\\win.ini", r"(?i)\[fonts\]|for 16-bit app support"), ("/etc/passwd", r"root:[^:\n]*:0:0:")] {
        if let Some(p) = ask("web.traversal", value) {
            if let Some(m) = Regex::new(sign).unwrap().find(&p.body) {
                out.push(hit("web.traversal", value, m.as_str()));
                break;
            }
        }
    }
    let away = "https://redirect-check.invalid/";
    if let Some(p) = ask("web.redirect", away) {
        if let Some(l) = p.header("location").filter(|l| (300..400).contains(&p.status) && l.starts_with(away)) {
            let other = "https://second-check.invalid/";
            let twice = ask("web.redirect", other).is_some_and(|p| p.header("location").is_some_and(|l| l.starts_with(other)));
            out.push(hit("web.redirect", away, &format!("Location: {l}")).confidence(sure(twice)));
        }
    }
    for value in ["zq{{913*731}}", "zq${913*731}", "zq<%= 913*731 %>", "zq#{913*731}"] {
        if let Some(p) = ask("web.ssti", value) {
            if p.body.contains("zq667403") {
                out.push(hit("web.ssti", value, &near(&p.body, "zq667403")));
                break;
            }
        }
    }
    let split = "zq\r\nx-seccheck: 1";
    if let Some(p) = ask("web.crlf", split) {
        if p.header("x-seccheck").is_some() { out.push(hit("web.crlf", "zq%0d%0ax-seccheck: 1", "x-seccheck: 1")) }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses() {
        let u = Url::parse("https://A.com/x/y?q=1#z").unwrap();
        assert_eq!(u.text(), "https://a.com/x/y?q=1");
        assert_eq!(u.join("../b?c=2&amp;d=3").unwrap().text(), "https://a.com/b?c=2&d=3");
        assert_eq!(u.join("//b.com:8443/").unwrap().text(), "https://b.com:8443/");
        assert_eq!(u.join("?p=2").unwrap().text(), "https://a.com/x/y?p=2");
        assert!(u.join("mailto:a@b").is_none() && u.join("javascript:void(0)").is_none());
        assert_eq!(Url::parse("localhost:8080").unwrap().text(), "https://localhost:8080/");
        for bad in ["ftp://a", "https://", "https://u:p@h/", "a b.com"] { assert!(Url::parse(bad).is_none(), "{bad}") }
        assert_eq!(decode("a%20b+c%"), "a b c%");
    }

    fn page(headers: &[(&str, &str)], body: &str) -> Page {
        Page { url: String::new(), status: 200, headers: headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), body: body.into() }
    }
    #[test]
    fn a_page_is_judged() {
        let u = Url::parse("https://a.com/login").unwrap();
        let bad = page(&[("content-type", "text/html"), ("set-cookie", "SESSIONID=abc123; Path=/")], "<form method=post action='http://a.com/go'><input type=password name=p></form><script src='https://cdn.b.com/x.js'></script><img src=\"http://a.com/i.png\">");
        let mut rules: Vec<String> = page_findings(&u, &bad).into_iter().chain(header_findings("x", &u, &bad)).map(|f| { assert!(!f.evidence.contains("abc123")); f.rule }).collect();
        rules.sort();
        assert_eq!(rules, ["web.cookie-httponly", "web.cookie-samesite", "web.cookie-secure", "web.csp", "web.csrf", "web.frame", "web.hsts", "web.mixed", "web.nosniff", "web.password-http", "web.referrer", "web.sri"]);
        let good = page(&[("content-type", "text/html"), ("set-cookie", "SESSIONID=a; Secure; HttpOnly; SameSite=Lax"), ("strict-transport-security", "max-age=31536000"), ("content-security-policy", "default-src 'self'; frame-ancestors 'none'"), ("x-content-type-options", "nosniff"), ("referrer-policy", "no-referrer")], "<form method=post><input type=hidden name=csrf_token value=1><input type=password name=p></form><script src=/x.js></script>");
        assert!(page_findings(&u, &good).is_empty() && header_findings("x", &u, &good).is_empty());
    }
}
