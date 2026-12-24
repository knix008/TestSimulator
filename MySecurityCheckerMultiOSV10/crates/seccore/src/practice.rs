//! A small shop to practise a web check on, so that nobody has to try the first one on a real site.
//! It answers only this computer, keeps nothing, runs nothing it is sent, and every weakness is an
//! answer written beforehand. A browser never gets one: only the checker's own requests do.
use crate::error::{Error, Result};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tiny_http::{Header, Request, Response, Server};

const PORTS: std::ops::Range<u16> = 8391..8399;

struct Shop {
    url: String,
    state: Arc<State>,
}
#[derive(Default)]
struct State {
    /// The same shop with its faults repaired.
    fixed: AtomicBool,
    korean: AtomicBool,
}
static SHOP: Mutex<Option<Shop>> = Mutex::new(None);

/// Opens the shop, or changes the one that is open. Its address; it stays until the program ends.
pub fn start(fixed: bool, korean: bool) -> Result<String> {
    let mut shop = SHOP.lock().unwrap_or_else(|e| e.into_inner());
    if shop.is_none() { *shop = Some(open(PORTS.chain([0]))?) }
    let s = shop.as_ref().unwrap();
    s.state.fixed.store(fixed, Ordering::Relaxed);
    s.state.korean.store(korean, Ordering::Relaxed);
    Ok(s.url.clone())
}
fn open(ports: impl Iterator<Item = u16>) -> Result<Shop> {
    let server = ports.into_iter().find_map(|p| Server::http(("127.0.0.1", p)).ok()).ok_or_else(|| Error::new("connect", "127.0.0.1"))?;
    let (server, state) = (Arc::new(server), Arc::new(State::default()));
    let url = format!("http://{}/", server.server_addr());
    for _ in 0..4 {
        let (server, state) = (server.clone(), state.clone());
        std::thread::spawn(move || while let Ok(r) = server.recv() { answer(r, &state) });
    }
    Ok(Shop { url, state })
}

fn decode(t: &str) -> String {
    let b = t.as_bytes();
    let (mut out, mut i) = (vec![], 0);
    while i < b.len() {
        match (b[i], b.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok())) {
            (b'%', Some(n)) => { out.push(n); i += 3 }
            (b'+', _) => { out.push(b' '); i += 1 }
            (c, _) => { out.push(c); i += 1 }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn page(korean: bool, title: &str, body: &str) -> String {
    let l = |ko: &'static str, en: &'static str| if korean { ko } else { en };
    format!(
        "<!doctype html><html lang={}><head><meta charset=utf-8><title>{title}</title><link rel=stylesheet href=/shop.css></head><body><header><b>{}</b> <nav><a href=/>{}</a> <a href='/search?q=bicycle'>{}</a> <a href='/item?id=1'>{}</a> <a href=/my>{}</a> <a href=/login>{}</a></nav></header><main>{body}</main><footer>{}</footer><script src=/shop.js></script></body></html>",
        l("ko", "en"), l("연습 쇼핑몰", "Practice shop"), l("처음", "Home"), l("찾기", "Search"), l("상품", "Product"), l("내 주문", "My orders"), l("로그인", "Sign in"), l("검사를 연습하는 사이트입니다. 이 컴퓨터에서만 열립니다.", "A site to practise checks on. It opens on this computer only."))
}

/// Status, headers and body for an address; `checker`: asked by a check, not by a browser; `signed`: with the
/// cookie of the sign-in.
fn reply(method: &str, whole: &str, fixed: bool, korean: bool, checker: bool, signed: bool) -> (u16, Vec<(&'static str, String)>, String) {
    let l = |ko: &'static str, en: &'static str| if korean { ko } else { en };
    let (path, query) = whole.split_once('?').unwrap_or((whole, ""));
    let q = query.split('&').next().unwrap_or("").split_once('=').map(|p| decode(p.1)).unwrap_or_default();
    let safe = q.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;");
    // What a browser sees is always the careful answer: nothing sent here ever runs in one.
    let weak = checker && !fixed;
    let shown = if weak { &q } else { &safe };
    let html = |title: &str, body: String| (200, vec![("content-type", "text/html; charset=utf-8".to_string())], page(korean, title, &body));
    let plain = |kind: &str, body: &str| (200, vec![("content-type", kind.to_string())], body.to_string());
    let (code, mut heads, body) = match path {
        "/" => html(l("연습 쇼핑몰", "Practice shop"), format!("<h1>{}</h1><p>{}</p><ul><li><a href='/item?id=1'>{}</a></li><li><a href='/item?id=2'>{}</a></li></ul><p><a href='/go?to=/notice'>{}</a> · <a href='/file?name=guide.txt'>{}</a></p>", l("어서 오세요", "Welcome"), l("자전거와 부품을 팝니다.", "Bicycles and parts."), l("빨간 자전거", "Red bicycle"), l("헬멧", "Helmet"), l("알림", "News"), l("이용 안내", "Guide"))),
        "/notice" => html(l("알림", "News"), format!("<h1>{}</h1><p>{}</p>{}", l("알림", "News"), l("연말에는 배송이 늦어질 수 있습니다.", "Deliveries may be late at the end of the year."), if fixed { "" } else { "<!-- test account password: shop1234 -->" })),
        "/search" => html(l("찾기", "Search"), format!("<h1>{}</h1><form action=/search><input name=q></form><p>{}: {shown}</p>", l("찾기", "Search"), l("찾은 말", "You searched for"))),
        "/item" if weak && q.contains(['\'', '"']) => (500, vec![("content-type", "text/html; charset=utf-8".to_string())], page(korean, "Error", "You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version")),
        "/item" => html(l("상품", "Product"), match q.as_str() { "1" => format!("<h1>{}</h1><p>{}</p>", l("빨간 자전거", "Red bicycle"), l("종과 전조등이 달려 있습니다.", "With a bell and lights.")), "2" => format!("<h1>{}</h1><p>{}</p>", l("헬멧", "Helmet"), l("머리를 지켜 줍니다.", "Keeps your head safe.")), _ => format!("<h1>{}</h1>", l("없는 상품입니다", "No such product")) }),
        "/file" if weak && q.ends_with("etc/passwd") => plain("text/plain; charset=utf-8", "root:x:0:0:root:/root:/bin/sh\n"),
        "/file" => plain("text/plain; charset=utf-8", l("월요일부터 금요일까지 문을 엽니다.", "Open from Monday to Friday.")),
        "/go" => (302, vec![("location", if weak { q.clone() } else { "/notice".into() })], String::new()),
        // Behind the sign-in, which only people pass: a check gets here with the cookie of a visit.
        "/my" | "/my/orders" if !signed => (302, vec![("location", "/login".into())], String::new()),
        "/my/orders" if weak && q.contains(['\'', '"']) => (500, vec![("content-type", "text/html; charset=utf-8".to_string())], page(korean, "Error", "You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version")),
        "/my" | "/my/orders" => {
            let (c, mut h, b) = html(l("내 주문", "My orders"), if path == "/my" { format!("<h1>{}</h1><ul><li><a href='/my/orders?id=7'>{}</a></li></ul>", l("내 주문", "My orders"), l("주문 7번", "Order no. 7")) } else if q != "7" { format!("<h1>{}</h1>", l("없는 주문입니다", "No such order")) } else { format!("<h1>{}</h1><p>{}</p>", l("주문 7번", "Order no. 7"), l("빨간 자전거 1대, 배송 중", "1 red bicycle, on its way")) });
            h.push(("cache-control", "no-store".into()));
            (c, h, b)
        }
        "/login" if method == "POST" && !checker => (302, vec![("location", "/my".into()), ("set-cookie", "shop_session=signed-in; Path=/; HttpOnly; SameSite=Lax".into())], String::new()),
        "/login" => {
            let many = fixed && method == "POST";
            let (c, mut h, b) = html(l("로그인", "Sign in"), if many { format!("<p>{}</p>", l("너무 많이 시도했습니다. 잠시 뒤에 다시 하세요.", "Too many attempts. Try again later.")) } else { format!("<h1>{}</h1><form method=post action=/login><input type=hidden name=csrf value=7d1f><input name=user><input type=password name=pw><button>{}</button></form>", l("로그인", "Sign in"), l("로그인", "Sign in")) });
            h.push(("set-cookie", if fixed { "shop_session=practice; Path=/; HttpOnly; SameSite=Lax".into() } else { "shop_session=practice; Path=/".into() }));
            if fixed { h.push(("cache-control", "no-store".into())) }
            (if many { 429 } else { c }, h, b)
        }
        "/shop.css" => plain("text/css", "body{font-family:sans-serif;margin:0}header{background:#0d9488;color:#fff;padding:14px 24px}nav a{color:#fff;margin-left:14px}main,footer{padding:18px 24px}footer{color:#666}"),
        "/shop.js" => plain("text/javascript", if fixed { "document.title;" } else { "document.title;\n//# sourceMappingURL=shop.js.map" }),
        "/shop.js.map" if weak => plain("application/json", r#"{"version":3,"sources":["shop.ts"],"mappings":""}"#),
        "/openapi.json" if weak => plain("application/json", r#"{"openapi":"3.0.3","info":{"title":"Practice shop","version":"1.0"},"servers":[{"url":"/api"}],"paths":{"/products":{"get":{"parameters":[{"name":"q","in":"query","schema":{"type":"string","example":"bicycle"}}]}},"/orders/{id}":{"get":{"security":[{"key":[]}],"parameters":[{"name":"id","in":"path","schema":{"type":"integer"}}]}},"/orders":{"post":{"security":[{"key":[]}]}}},"components":{"securitySchemes":{"key":{"type":"http","scheme":"bearer"}}}}"#),
        "/api/products" if weak => plain("application/json", r#"[{"id":1,"name":"Red bicycle"},{"id":2,"name":"Bell"}]"#),
        "/api/orders/1" if weak => plain("application/json", r#"{"id":1,"customer":"Practice","total":120}"#),
        "/.env" if weak => plain("text/plain", "DB_HOST=127.0.0.1\nDB_PASSWORD=practice-only-9f3c\n"),
        _ => (404, vec![("content-type", "text/html; charset=utf-8".to_string())], page(korean, "404", l("없는 페이지입니다", "Not found"))),
    };
    // A made-up program: a real one's name would bring its known vulnerabilities into the lesson.
    heads.push(("server", if fixed { "shop".into() } else { "PracticeShop/1.0".into() }));
    if fixed || !checker {
        heads.push(("content-security-policy", "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'".into()));
        heads.push(("x-content-type-options", "nosniff".into()));
        heads.push(("referrer-policy", "no-referrer".into()));
    }
    (code, heads, body)
}

fn answer(r: Request, state: &State) {
    let method = r.method().to_string();
    let checker = r.headers().iter().any(|h| h.field.equiv("User-Agent") && h.value.as_str() == crate::http::AGENT);
    let signed = r.headers().iter().any(|h| h.field.equiv("Cookie") && h.value.as_str().contains("shop_session=signed-in"));
    let (code, heads, body) = if matches!(method.as_str(), "GET" | "HEAD" | "POST") { reply(&method, r.url(), state.fixed.load(Ordering::Relaxed), state.korean.load(Ordering::Relaxed), checker, signed) } else { (405, vec![], String::new()) };
    let mut a = Response::from_string(body).with_status_code(code);
    a = heads.into_iter().filter_map(|(k, v)| Header::from_bytes(k, v).ok()).fold(a, |a, h| a.with_header(h));
    let _ = r.respond(a);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_browser_only_gets_the_careful_answers() {
        for fixed in [true, false] {
            let get = |whole: &str| reply("GET", whole, fixed, false, false, true);
            assert!(!get("/search?q=%3Cscript%3Ealert(1)%3C/script%3E").2.contains("<script>alert"));
            assert_eq!(get("/go?to=https://example.com").1[0].1, "/notice");
            assert_eq!((get("/.env").0, get("/item?id=1'").0, get("/my/orders?id=7'").0), (404, 200, 200));
            assert_eq!((reply("GET", "/my", fixed, false, false, false).0, get("/my").0, reply("POST", "/login", fixed, false, false, false).0), (302, 200, 302));
            assert!(get("/").1.iter().any(|h| h.0 == "content-security-policy"));
        }
        assert_eq!(decode("a%20b+c%zz%"), "a b c%zz%");
    }
}
