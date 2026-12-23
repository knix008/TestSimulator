//! Reads one page as text.
//!
//! Only the sites the program knows (`SITES`) are read, so neither the web server nor a page
//! can be used to reach anything else. Some Korean sites still answer in EUC-KR; everything
//! is handed over as UTF-8.

use std::io::Read;
use std::sync::OnceLock;
use std::time::Duration;

/// Every host the program reads, with its subdomains. A test checks it against the catalog.
pub const SITES: &[&str] = &[
  "naver.com",
  "daum.net",
  "nate.com",
  "yna.co.kr",
  "sbs.co.kr",
  "jtbc.co.kr",
  "hani.co.kr",
  "khan.co.kr",
  "donga.com",
  "chosun.com",
  "mk.co.kr",
  "hankyung.com",
  "etnews.com",
  "aitimes.com",
  "aitimes.kr",
  "inven.co.kr",
  "gamemeca.com",
  "techcrunch.com",
  "feedburner.com",
  "google.com",
  "bbci.co.uk",
  "nytimes.com",
  "open-meteo.com",
  "finance.yahoo.com",
  "yes24.com",
  "wikipedia.org",
];

const USER_AGENT: &str = "Mozilla/5.0 (compatible; MyOnul/1.0)";
const WAIT: Duration = Duration::from_secs(15);
/// The largest page the program reads is under 1 MB.
const BODY_LIMIT: u64 = 8 * 1024 * 1024;

/// True for an https address on one of `SITES`.
pub fn is_known_site(address: &str) -> bool {
  let Ok(url) = url::Url::parse(address) else { return false };
  if url.scheme() != "https" || url.port().is_some() || !url.username().is_empty() {
    return false;
  }
  let Some(host) = url.host_str() else { return false };
  let host = host.to_ascii_lowercase();
  SITES.iter().any(|site| host == *site || host.strip_suffix(site).is_some_and(|head| head.ends_with('.')))
}

/// True for an address that may be handed to the default browser. Headlines come from other
/// people's pages, so a link that is not plain http(s) is never opened.
pub fn is_web_link(address: &str) -> bool {
  url::Url::parse(address).is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.host_str().is_some())
}

fn charset_after(text: &str, marker: &str) -> Option<String> {
  let at = text.to_ascii_lowercase().find(marker)? + marker.len();
  let name: String = text[at..].trim_start_matches(['"', '\'', ' ']).chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).collect();
  (!name.is_empty()).then_some(name)
}

/// The text of a page: by its Content-Type, else by what its first lines declare, else UTF-8.
pub fn decode(bytes: &[u8], content_type: &str) -> String {
  let head: String = bytes.iter().take(1024).map(|b| if b.is_ascii() { *b as char } else { ' ' }).collect();
  let named = charset_after(content_type, "charset=")
    .or_else(|| charset_after(&head, "encoding="))
    .or_else(|| charset_after(&head, "charset="));
  let encoding = named.and_then(|name| encoding_rs::Encoding::for_label(name.as_bytes())).unwrap_or(encoding_rs::UTF_8);
  encoding.decode(bytes).0.into_owned()
}

/// Headlines kept from one feed. A card takes 20 of them at most.
const FEED_ITEMS: usize = 40;
/// Kept of an article a feed carries in full: enough for the picture at its start.
const ARTICLE_KEPT: usize = 1500;

/// Cuts every `open` ... `close` out of a page. `lower` is `text` in small letters, byte for byte.
fn without(text: &str, open: &str, close: &str) -> String {
  let lower = text.to_ascii_lowercase();
  let mut out = String::with_capacity(text.len());
  let mut at = 0;
  while let Some(start) = lower[at..].find(open).map(|n| n + at) {
    out.push_str(&text[at..start]);
    // A block that never closes runs to the end of the page, as a browser reads it.
    at = lower[start..].find(close).map_or(text.len(), |n| start + n + close.len());
  }
  out.push_str(&text[at..]);
  out
}

/// Leaves out what no reader looks at, before the page is taken apart:
/// scripts, styles and drawings of an HTML page, and the tail of a long feed. That is most
/// of the text.
fn trim(text: &str) -> String {
  let head = text.trim_start();
  if head.starts_with('{') || head.starts_with('[') {
    return text.to_string();
  }
  if text.contains("<item>") || text.contains("<item ") {
    let end = text.match_indices("</item>").nth(FEED_ITEMS - 1).map_or(text.len(), |(at, tag)| at + tag.len());
    let mut out = String::new();
    let mut rest = &text[..end];
    while let Some((before, after)) = rest.split_once("<content:encoded>") {
      let (article, tail) = after.split_once("</content:encoded>").unwrap_or((after, ""));
      let kept = article.char_indices().nth(ARTICLE_KEPT).map_or(article, |(at, _)| &article[..at]);
      out.push_str(before);
      out.push_str("<content:encoded>");
      out.push_str(kept);
      out.push_str("</content:encoded>");
      rest = tail;
    }
    out.push_str(rest);
    return out;
  }
  [("<script", "</script>"), ("<style", "</style>"), ("<svg", "</svg>"), ("<!--", "-->")].iter().fold(text.to_string(), |page, (open, close)| without(&page, open, close))
}

fn agent() -> &'static ureq::Agent {
  static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
  AGENT.get_or_init(|| ureq::AgentBuilder::new().timeout(WAIT).user_agent(USER_AGENT).max_idle_connections_per_host(2).build())
}

/// Why a page could not be read.
#[derive(Clone, Debug, PartialEq)]
pub enum Fault {
  /// The network did not answer.
  Offline,
  /// The site answered with this status instead of a page.
  Status(u16),
  Failed(String),
}

/// One page, trimmed. `language` is what the reader prefers ("ko" or "en").
pub fn fetch(address: &str, language: &str) -> Result<String, Fault> {
  if !is_known_site(address) {
    return Err(Fault::Failed(format!("not a site this program reads: {address}")));
  }
  let accept = if language == "en" { "en-US,en;q=0.9,ko;q=0.5" } else { "ko-KR,ko;q=0.9,en;q=0.5" };
  let response = match agent().get(address).set("Accept-Language", accept).call() {
    Ok(response) => response,
    Err(ureq::Error::Status(status, _)) => return Err(Fault::Status(status)),
    Err(ureq::Error::Transport(error)) => {
      return Err(match error.kind() {
        ureq::ErrorKind::Dns | ureq::ErrorKind::ConnectionFailed | ureq::ErrorKind::Io | ureq::ErrorKind::ProxyConnect => Fault::Offline,
        _ => Fault::Failed(error.to_string()),
      })
    }
  };
  let content_type = response.header("content-type").unwrap_or_default().to_string();
  let mut bytes = Vec::new();
  response.into_reader().take(BODY_LIMIT).read_to_end(&mut bytes).map_err(|_| Fault::Offline)?;
  Ok(trim(&decode(&bytes, &content_type)))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_known_sites_are_read() {
    assert!(is_known_site("https://news.naver.com/section/100"));
    assert!(is_known_site("https://naver.com/"));
    assert!(!is_known_site("http://news.naver.com/section/100"));
    assert!(!is_known_site("https://evilnaver.com/"));
    assert!(!is_known_site("https://naver.com.evil.example/"));
    assert!(!is_known_site("https://naver.com@evil.example/"));
    assert!(!is_known_site("https://news.naver.com:8443/"));
    assert!(!is_known_site("https://127.0.0.1/"));
    assert!(!is_known_site("file:///C:/x"));
    assert!(fetch("https://example.com/", "ko").is_err());
  }

  #[test]
  fn only_web_links_are_opened() {
    assert!(is_web_link("https://example.com/a?b=c"));
    assert!(is_web_link("http://example.com"));
    assert!(!is_web_link("file:///C:/Windows/System32/calc.exe"));
    assert!(!is_web_link("javascript:alert(1)"));
    assert!(!is_web_link("C:\\Windows\\System32\\calc.exe"));
    assert!(!is_web_link(""));
  }

  #[test]
  fn pages_are_trimmed_to_what_is_read() {
    let page = "<p>가</p><SCRIPT src=x>var a = '<b>';</Script><style>p{}</style><!-- 나 --><svg><path/></svg><a>다</a>";
    assert_eq!(trim(page), "<p>가</p><a>다</a>");
    assert_eq!(trim("<p>a</p><script>never closed"), "<p>a</p>");
    assert_eq!(trim("{\"html\":\"<script>x</script>\"}"), "{\"html\":\"<script>x</script>\"}");
    let long = "글".repeat(5000);
    let feed: String = (0..60).map(|n| format!("<item><title>{n}</title><content:encoded><img src=\"p\">{long}</content:encoded><link>l</link></item>")).collect();
    let cut = trim(&format!("<rss>{feed}</rss>"));
    assert_eq!(cut.matches("</item>").count(), FEED_ITEMS);
    assert_eq!(cut.matches("</content:encoded><link>l</link>").count(), FEED_ITEMS);
    assert!(cut.contains("<img src=\"p\">글") && cut.len() < feed.len() / 4);
  }

  #[test]
  fn text_is_decoded_by_what_the_page_says() {
    let (korean, _, _) = encoding_rs::EUC_KR.encode("오늘의 뉴스");
    assert_eq!(decode(&korean, "text/html;charset=EUC-KR"), "오늘의 뉴스");
    let mut page = b"<meta charset=\"euc-kr\">".to_vec();
    page.extend_from_slice(&korean);
    assert!(decode(&page, "text/html").ends_with("오늘의 뉴스"));
    assert_eq!(decode("오늘".as_bytes(), "text/html; charset=utf-8"), "오늘");
    assert_eq!(decode("오늘".as_bytes(), ""), "오늘");
    assert!(decode("<?xml version=\"1.0\" encoding=\"UTF-8\"?>오늘".as_bytes(), "text/xml").ends_with("오늘"));
  }
}
