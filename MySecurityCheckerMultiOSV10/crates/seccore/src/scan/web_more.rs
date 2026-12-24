//! More about a web site: what its pages give away, how it lets people in, and, with permission, further test input.
use super::source;
use super::web::{alike, attribute, clip_at, forms, links, try_value, Form, Site, Spot, Url};
use crate::error::Result;
use crate::http::{fetch, Page};
use crate::model::{Confidence, Finding};
use crate::util::{clip, mask};
use regex::Regex;
use std::collections::BTreeSet;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

macro_rules! re {
    ($t:expr) => {{
        static R: OnceLock<Regex> = OnceLock::new();
        R.get_or_init(|| Regex::new($t).unwrap())
    }};
}

/// Rules looked at only when active tests are allowed.
pub const ACTIVE: &[&str] = &["web.login-unlimited", "web.host-header", "web.graphql", "web.command", "web.sqli-time", "web.ldap-injection", "web.xpath-injection", "web.nosql-error", "web.ssi-injection", "web.xxe", "web.ssrf"];

// ── personal data ──

/// Resident registration, foreigner and card numbers with a right check digit: what it is and where.
pub fn personal(text: &str) -> Vec<(&'static str, usize, String)> {
    let mut out = vec![];
    for m in re!(r"\b(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[- ]?([1-8]\d{6})\b").find_iter(text) {
        let d: Vec<u32> = m.as_str().chars().filter_map(|c| c.to_digit(10)).collect();
        let sum: u32 = d[..12].iter().zip([2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5]).map(|(a, b)| a * b).sum();
        // Those given from October 2020 on have no check digit; they need the dash to be told apart.
        let foreign = matches!(d[6], 5..=8);
        let fits = (11 - sum % 11) % 10 == d[12] || foreign && (13 - sum % 11) % 10 == d[12];
        let new = d[0] * 10 + d[1] >= 20 && matches!(d[6], 3 | 4) && m.as_str().contains('-');
        if fits && m.as_str().contains('-') || new { out.push(("resident", m.start(), m.as_str().to_string())) }
    }
    for m in re!(r"\b(?:4\d{3}|5[1-5]\d{2}|2[2-7]\d{2}|3[47]\d{2}|35\d{2}|6[025]\d{2}|9\d{3})(?:[- ]?\d{4}){2}[- ]?\d{2,4}\b").find_iter(text) {
        let d: Vec<u32> = m.as_str().chars().filter_map(|c| c.to_digit(10)).collect();
        if !(14..=16).contains(&d.len()) || d.iter().all(|x| *x == d[0]) { continue }
        let sum: u32 = d.iter().rev().enumerate().map(|(i, n)| if i % 2 == 1 { let x = n * 2; if x > 9 { x - 9 } else { x } } else { *n }).sum();
        // Long bare numbers fit by chance one time in ten: only those written as cards are.
        if sum % 10 == 0 && m.as_str().contains(['-', ' ']) { out.push(("card", m.start(), m.as_str().to_string())) }
    }
    out
}

// ── what pages show ──

/// A form for signing in: one password, nothing that says it is new.
fn signs_in(f: &Form) -> bool {
    f.passwords == 1 && !f.new_password
}
fn session_name(n: &str) -> bool {
    re!(r"(?i)sess|sid$|^sid|auth|login|jwt|remember").is_match(n) && !re!(r"(?i)csrf|xsrf").is_match(n)
}
pub fn page(u: &Url, p: &Page) -> Vec<Finding> {
    let mut out = vec![];
    let at = format!("{}{}", u.origin(), u.path);
    if !u.secure && p.status == 401 && p.header("www-authenticate").is_some_and(|h| h.to_lowercase().starts_with("basic")) { out.push(Finding::of("web.basic-http", &at).evidence("WWW-Authenticate: Basic")) }
    for c in p.all("set-cookie") {
        let (name, rest) = c.split_once('=').unwrap_or((c, ""));
        let (value, flags) = rest.split_once(';').unwrap_or((rest, ""));
        let name = name.trim();
        let age = re!(r"(?i)max-age=(\d+)").captures(flags).and_then(|c| c[1].parse::<i64>().ok()).or_else(|| {
            let when = re!(r"(?i)expires=([^;]+)").captures(flags)?;
            Some((chrono::DateTime::parse_from_rfc2822(&when[1].replace('-', " ")).ok()?.timestamp()) - crate::util::now() / 1000)
        });
        if session_name(name) && age.is_some_and(|s| s > 86400 * 31) { out.push(Finding::of("web.cookie-long", u.origin()).param("name", name).param("days", age.unwrap() / 86400).evidence(format!("Set-Cookie: {name}=****; {}", flags.trim()))) }
        if re!(r"(?i)^(?:is_?)?(?:admin|role|level|grade|auth_?level|user_?(?:id|type|level|role)|member_?(?:id|type|level)|uid|permission)$").is_match(name) && value.len() < 24 && !value.is_empty() { out.push(Finding::of("web.cookie-tamper", u.origin()).param("name", name).evidence(format!("Set-Cookie: {name}={}", mask(value)))) }
    }
    let text = re!(r"(?is)<script\b.*?</script>|<style\b.*?</style>").replace_all(&p.body, " ");
    let mut told = BTreeSet::new();
    for (what, _, value) in personal(&text) {
        if told.insert(what) { out.push(Finding::of("web.personal-data", &at).param("name", if what == "card" { "card number / 카드 번호" } else { "resident registration number / 주민등록번호" }).param("key", what).evidence(mask(&value))) }
    }
    if let Some(m) = re!(r"\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b").find(&p.body).filter(|m| m.as_str() != u.host && !u.host.starts_with("127.") || u.host.starts_with("127.") && !m.as_str().ends_with(".0")) { out.push(Finding::of("web.private-ip", &at).param("name", m.as_str()).evidence(clip_at(&p.body, m.start()))) }
    if !p.is_html() { return out }
    if let Some(c) = re!(r"(?is)<!--(.*?)-->").captures_iter(&p.body).find(|c| re!(r"(?i)(?:password|passwd|pwd|비밀번호|암호|계정)\s*[:=]\s*\S{3,}").is_match(&c[1])) { out.push(Finding::of("web.comment-secret", &at).evidence(source::hide(&clip(c[1].trim(), 200)))) }
    if let Some(l) = links(u, &p.body).into_iter().chain([u.clone()]).find_map(|l| re!(r"(?i)[;?&](jsessionid|phpsessid|aspsessionid\w*|sessionid|session_id|sid|cftoken|access_token)=([^&;]{8,})").captures(&format!("{}?{}", l.path, l.query)).map(|c| c[1].to_string())) { out.push(Finding::of("web.session-url", &at).param("name", l.to_lowercase()).evidence(format!("{l}=****"))) }
    let all = forms(u, &p.body);
    let kept = p.header("cache-control").is_none_or(|c| !c.contains("no-store") && !c.contains("private"));
    if kept && all.iter().any(|f| f.password) { out.push(Finding::of("web.cache-login", &at).evidence(format!("Cache-Control: {}", p.header("cache-control").unwrap_or("-")))) }
    for f in &all {
        let shown = format!("{} {} ({})", if f.post { "POST" } else { "GET" }, f.to.path, f.fields.iter().map(|x| x.0.as_str()).collect::<Vec<_>>().join(", "));
        let mut add = |rule: &str, name: &str, sure| out.push(Finding::of(rule, &at).param("name", name).param("key", format!("{} {name}", f.to.path)).confidence(sure).evidence(&shown));
        if (f.new_password || f.passwords > 1) && f.least_password < 8 { add("web.password-rules", "", Confidence::Low) }
        if f.fields.iter().any(|x| re!(r"(?i)(?:secret|security|hint|pw|password)_?-?(?:question|answer|quiz)|^(?:question|answer)$").is_match(&x.0)) && re!(r"(?i)forgot|recover|reset|find|lost|pw|password").is_match(&format!("{}{}", u.path, f.to.path)) { add("web.recovery-question", "", Confidence::Medium) }
        if f.upload { add("web.upload-form", "", Confidence::Low) }
        if let Some(h) = f.hidden.iter().find(|h| re!(r"(?i)^(?:(?:total|unit|item|sale|goods|product)_?)?(?:price|amount|cost|total|discount)$|^(?:is_?admin|role|user_?level|grade)$").is_match(h)) { add("web.hidden-price", h, Confidence::Low) }
    }
    out
}

/// Scripts of the site itself: secrets and source maps. Then pages for administrators, and methods.
pub fn site(site: &Site, start: &Url, pages: &[(Url, Page)]) -> Result<()> {
    let job = site.job;
    let scripts: BTreeSet<String> = pages.iter().flat_map(|(u, p)| re!(r"(?is)<script\b([^>]*)>").captures_iter(&p.body).filter_map(|c| u.join(&attribute(&c[1], "src")?)).filter(|s| s.host == start.host && s.port == start.port).map(|s| s.text()).collect::<Vec<_>>()).take(40).collect();
    job.pool(6, scripts.into_iter().collect(), |_, s| {
        let at = Url::parse(&s)?;
        let p = site.get(&at).filter(|p| p.status == 200 && !p.is_html())?;
        for f in source::secrets_in(&at.path, &p.body).into_iter().take(5) {
            job.add(Finding::of("web.js-secret", &s).param("name", &f.rule).param("key", f.params.get("key").cloned().unwrap_or_default()).evidence(f.evidence.clone()).confidence(f.confidence));
        }
        let map = at.join(re!(r"(?m)//[#@]\s*sourceMappingURL=(\S+)\s*$").captures_iter(&p.body).last().map(|c| c[1].to_string()).filter(|m| !m.starts_with("data:"))?.as_str())?;
        let m = site.get(&map).filter(|m| m.status == 200 && m.body.contains("\"sources\"") && m.body.contains("\"mappings\""))?;
        job.add(Finding::of("web.source-map", map.text()).evidence(format!("GET {} → 200, {} bytes", map.path, m.body.len())));
        Some(())
    });
    // Seen as nobody: that is how a stranger comes.
    let nobody = |u: &Url| fetch(&site.agent, "GET", &u.text(), &[], "").ok();
    job.pool(6, ["/admin", "/admin/", "/admin/login", "/administrator/", "/manager/html", "/wp-login.php", "/phpmyadmin/", "/adminer.php", "/console/login/LoginForm.jsp", "/admin.php", "/adm/", "/master/", "/webadmin/", "/system/login"].to_vec(), |_, path| {
        let u = start.join(path)?;
        let p = nobody(&u)?;
        let asks = p.status == 200 && p.is_html() && forms(&u, &p.body).iter().any(|f| f.password) || p.status == 401 && p.header("www-authenticate").is_some();
        // A site that shows its login form at every address says nothing here.
        if !asks || nobody(&start.join(&format!("{}-seccheck-none", path.trim_end_matches('/')))?).is_some_and(|q| q.status == p.status) { return None }
        job.add(Finding::of("web.admin-page", u.text()).param("name", path).evidence(format!("GET {path} → {}", p.status)));
        Some(())
    });
    if let Some(allow) = site.send("OPTIONS", start, "", &[]).and_then(|p| p.header("allow").map(str::to_uppercase)) {
        let bad: Vec<&str> = allow.split(',').map(str::trim).filter(|m| ["PUT", "DELETE", "TRACE", "TRACK", "CONNECT", "MOVE", "COPY", "PROPFIND", "MKCOL"].contains(m)).collect();
        if !bad.is_empty() { job.add(Finding::of("web.methods", start.origin()).param("list", bad.join(", ")).evidence(format!("Allow: {allow}"))) }
    }
    // With the user's own session: is a personal page the same for somebody without it?
    if !site.headers.is_empty() {
        let own: Vec<&(Url, Page)> = pages.iter().filter(|(u, p)| p.status == 200 && p.is_html() && re!(r"(?i)admin|manage|account|my-?page|member|profile|order|dashboard|setting|invoice|billing").is_match(&u.path)).take(40).collect();
        job.pool(6, own, |_, (u, p)| {
            let q = nobody(u)?;
            if alike(p, &q) > 0.97 && !forms(u, &q.body).iter().any(signs_in) { job.add(Finding::of("web.no-login-needed", format!("{}{}", u.origin(), u.path)).param("name", &u.path).confidence(Confidence::Low).evidence(format!("GET {} → {}", u.path, q.status))) }
            Some(())
        });
    }
    job.check()
}

// ── active ──

/// Tests of the site as a whole.
pub fn active(site: &Site, start: &Url, pages: &[(Url, Page)]) -> Result<()> {
    let job = site.job;
    let place = start.origin();
    let false_name = "host-check.invalid";
    for (name, h) in [("Host", [("host", false_name)]), ("X-Forwarded-Host", [("x-forwarded-host", false_name)])] {
        if !job.on("web.host-header") { break }
        let Some(p) = site.send("GET", start, "", &h) else { continue };
        if p.status < 400 && (p.body.contains(&format!("//{false_name}")) || p.header("location").is_some_and(|l| l.contains(&format!("//{false_name}")))) {
            job.add(Finding::of("web.host-header", &place).param("key", name).evidence(format!("{name}: {false_name}\n→ //{false_name}")));
            break;
        }
    }
    for path in ["/graphql", "/api/graphql", "/v1/graphql", "/query"] {
        let Some(u) = start.join(path).filter(|_| job.on("web.graphql")) else { continue };
        if let Some(p) = site.send("POST", &u, r#"{"query":"{__schema{queryType{name}}}"}"#, &[("content-type", "application/json")]) {
            if p.body.contains("\"queryType\"") && p.body.contains("\"__schema\"") { job.add(Finding::of("web.graphql", u.text()).evidence("{__schema{queryType{name}}} → 200")) }
        }
    }
    // Places that take XML: an entity made of two halves, so that an echo of the question is no answer.
    let xml = "<?xml version=\"1.0\"?><!DOCTYPE a [<!ENTITY b \"zq667\"><!ENTITY c \"403zq\">]><a>&b;&c;</a>";
    let places: BTreeSet<String> = pages.iter().filter(|_| job.on("web.xxe")).filter(|(u, p)| p.header("content-type").is_some_and(|t| t.contains("xml")) || re!(r"(?i)xml|soap|wsdl|/rpc|/ws/").is_match(&u.path)).map(|(u, _)| Url { query: String::new(), ..u.clone() }.text()).take(20).collect();
    job.pool(4, places.into_iter().collect(), |_, u| {
        let to = Url::parse(&u)?;
        let p = site.send("POST", &to, xml, &[("content-type", "text/xml")])?;
        if p.body.contains("zq667403zq") { job.add(Finding::of("web.xxe", u).evidence(format!("{xml}\n→ zq667403zq"))) }
        Some(())
    });
    job.check()?;
    // Wrong sign-ins with an account that cannot exist, so nobody is locked out.
    let mut seen = BTreeSet::new();
    for (u, p) in pages.iter().filter(|_| job.on("web.login-unlimited")) {
        for f in forms(u, &p.body).into_iter().filter(|f| signs_in(f) && f.post && f.to.same_site(start)) {
            if !seen.insert(f.to.path.clone()) || seen.len() > 3 { continue }
            if re!(r"(?i)captcha|turnstile").is_match(&p.body) { continue }
            let who = format!("seccheck-{}", crate::util::random_id());
            let body = f.fields.iter().map(|(k, v)| format!("{}={}", crate::vulndb::encode(k), crate::vulndb::encode(if v.is_empty() { &who } else { v }))).collect::<Vec<_>>().join("&");
            const TIMES: usize = 10;
            let mut got = vec![];
            for _ in 0..TIMES {
                let from = Instant::now();
                match site.send("POST", &f.to, &body, &[("content-type", "application/x-www-form-urlencoded")]) { Some(p) => got.push((p, from.elapsed())), None => break }
            }
            let (Some(first), Some(last)) = (got.first(), got.last()) else { continue };
            let stopped = got.iter().any(|(p, _)| matches!(p.status, 403 | 423 | 429) || re!(r"(?i)too many|captcha|locked|blocked|try again later|잠금|잠겼|초과|잠시 후").is_match(&p.body));
            if got.len() == TIMES && !stopped && first.0.status < 500 && alike(&first.0, &last.0) > 0.95 && last.1 < first.1 + Duration::from_secs(2) {
                job.add(Finding::of("web.login-unlimited", format!("{}{}", f.to.origin(), f.to.path)).param("count", TIMES).confidence(Confidence::Medium).evidence(format!("POST {} × {TIMES} → {}", f.to.path, last.0.status)));
            }
        }
    }
    job.check()
}

/// One place that takes input. `home`: the front page, to know it again.
pub fn probe(site: &Site, s: &Spot, base: &Page, sql: bool, home: &(Url, Page)) -> Vec<Finding> {
    let mut out = vec![];
    let at = format!("{}{}", s.to.origin(), s.to.path);
    let ask = |rule: &str, value: &str| site.job.on(rule).then(|| try_value(site, s, value)).flatten();
    let hit = |rule: &str, value: &str, seen: &str| Finding::of(rule, &at).param("name", s.name()).param("key", s.name()).evidence(format!("{} {}\n{} = {value}\n→ {}", if s.post { "POST" } else { "GET" }, s.to.path, s.name(), clip(seen, 300)));
    let own = if s.value().is_empty() { "1" } else { s.value() };
    // A sum only a shell works out.
    for value in [format!("{own};echo zq$((913*731))"), format!("{own}|echo zq$((913*731))"), format!("{own}$(echo zq$((913*731)))"), format!("{own}'\";echo zq$((913*731));'\""), format!("{own}&set /a 913*731&")] {
        let Some(p) = ask("web.command", &value) else { continue };
        let sign = if value.contains("set /a") { "667403" } else { "zq667403" };
        if p.body.contains(sign) && !base.body.contains(sign) {
            out.push(hit("web.command", &value, &clip_at(&p.body, p.body.find(sign).unwrap_or(0))));
            break;
        }
    }
    let errors = |p: &Page, r: &Regex| r.find(&p.body).filter(|_| !r.is_match(&base.body)).map(|m| clip_at(&p.body, m.start()));
    if let Some(p) = ask("web.ldap-injection", &format!("{own}*)(|(&")) {
        if let Some(t) = errors(&p, re!(r"(?i)javax\.naming\.|LDAPException|com\.sun\.jndi\.ldap|Invalid DN syntax|not a valid ldap|Bad search filter|ldap_search\(\)|IPWorksASP\.LDAP|DSID-0C")) { out.push(hit("web.ldap-injection", "*)(|(&", &t)) }
    }
    if let Some(p) = ask(if site.job.on("web.xpath-injection") { "web.xpath-injection" } else { "web.nosql-error" }, &format!("{own}'\"]")) {
        if let Some(t) = errors(&p, re!(r"(?i)XPathException|xmlXPathEval|SimpleXMLElement::xpath|MS\.Internal\.Xml|XPath syntax error|XPathExpressionException|Invalid predicate|Expression must evaluate to a node-set")) { out.push(hit("web.xpath-injection", "'\"]", &t)) }
        if let Some(t) = errors(&p, re!(r"(?i)MongoError|MongoServerError|MongoDB\\Driver\\Exception|com\.mongodb\.|unknown top level operator|\$where")) { out.push(hit("web.nosql-error", "'\"]", &t)) }
    }
    let include = "zq<!--#set var=\"zq\" value=\"667403\" --><!--#echo var=\"zq\" -->zq";
    if let Some(p) = ask("web.ssi-injection", include) { if p.body.contains("zq667403zq") { out.push(hit("web.ssi-injection", include, "zq667403zq")) } }
    if re!(r"(?i)^(?:url|uri|link|src|source|target|dest|feed|image|img|page|proxy|fetch|site|host|callback|path|load|remote)(?:_?ur[li])?$").is_match(s.name()) && site.job.on("web.ssrf") {
        let front = home.0.text();
        if let (Some(a), Some(b)) = (try_value(site, s, &front), try_value(site, s, "http://fetch-check.invalid/")) {
            // The front page came back inside this one, and only for its own address.
            if home.1.body.len() > 60 && a.status == 200 && alike(&home.1, &a) > 0.9 && alike(&home.1, &b) < 0.6 && alike(&home.1, base) < 0.6 { out.push(hit("web.ssrf", &front, "the front page of the site").confidence(Confidence::Medium)) }
        }
    }
    if !sql && base.status < 500 && site.job.on("web.sqli-time") {
        let time = |value: &str| { let from = Instant::now(); try_value(site, s, value).map(|_| from.elapsed().as_secs_f64()) };
        let quick = time(own).unwrap_or(9.0).max(time(own).unwrap_or(9.0));
        if quick < 1.5 {
            for (db, wait) in [("MySQL", "' AND SLEEP(N)-- -"), ("MySQL", " AND SLEEP(N)-- -"), ("PostgreSQL", "';SELECT pg_sleep(N)-- -"), ("PostgreSQL", ";SELECT pg_sleep(N)-- -"), ("SQL Server", "';WAITFOR DELAY '0:0:N'-- -"), ("SQL Server", ";WAITFOR DELAY '0:0:N'-- -")] {
                let with = |n: &str| format!("{own}{}", wait.replace('N', n));
                // Waits as told, not at all when told so, and a second time.
                if time(&with("3")).is_some_and(|t| t >= 3.0) && time(&with("0")).is_some_and(|t| t < 2.0) && time(&with("4")).is_some_and(|t| t >= 4.0) {
                    out.push(hit("web.sqli-time", &with("3"), "3 s, 0 s, 4 s").param("db", db));
                    break;
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn get(path: &str, headers: &[(&str, &str)], body: &str) -> BTreeSet<String> {
        let u = Url::parse(&format!("http://a.com{path}")).unwrap();
        let mut h: Vec<(String, String)> = headers.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        h.push(("content-type".into(), "text/html".into()));
        page(&u, &Page { url: String::new(), status: 200, headers: h, body: body.into() }).into_iter().map(|f| f.rule.trim_start_matches("web.").to_string()).collect()
    }
    #[test]
    fn numbers_of_people() {
        // Made up; the check digits fit.
        assert_eq!(personal("주민 900101-1234568 카드 4111-1111-1111-1111").iter().map(|p| p.0).collect::<Vec<_>>(), ["resident", "card"]);
        assert!(personal("900101-1234567 4111-1111-1111-1112 20240101123456 4111111111111111").is_empty());
    }
    #[test]
    fn pages_that_give_away() {
        let got = get("/find-password", &[("set-cookie", "role=user; Path=/"), ("set-cookie", "sessionid=abcdef; Max-Age=31536000")], "<!-- test password: abcd1234 --><p>900101-1234568 at 192.168.3.4</p><a href='/a;jsessionid=0123456789ABCDEF'>x</a><form method=post><input name=security_question><input type=password name=a autocomplete=new-password><input type=hidden name=price value=1><input type=file name=f></form>");
        assert_eq!(got.iter().map(String::as_str).collect::<Vec<_>>(), ["cache-login", "comment-secret", "cookie-long", "cookie-tamper", "hidden-price", "password-rules", "personal-data", "private-ip", "recovery-question", "session-url", "upload-form"]);
        let fine = get("/join", &[("cache-control", "no-store"), ("set-cookie", "sessionid=abcdef; HttpOnly")], "<!-- password rules below --><form method=post><input type=password name=a minlength=10 autocomplete=new-password><input type=file name=f accept='.png'></form><p>v10.1.2</p>");
        assert!(fine.is_empty(), "{fine:?}");
    }
}
