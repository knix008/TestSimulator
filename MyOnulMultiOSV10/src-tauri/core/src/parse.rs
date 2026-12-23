//! Turns what a site answers into headlines.
//!
//! Everything here comes from other people's pages. Titles become plain text, and a link or
//! picture that is not http(s) is dropped.

use chrono::{DateTime, Datelike, Duration, FixedOffset, TimeZone, Utc};
use regex_lite::{Captures, Regex};
use scraper::{ElementRef, Html, Selector};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::sync::OnceLock;
use url::Url;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Headline {
  pub title: String,
  pub url: String,
  /// The paper or station that wrote it, when the page names one.
  pub source: String,
  /// Milliseconds since 1970, or nothing when the page does not say.
  pub time: Option<i64>,
  pub image: String,
  pub summary: String,
  pub site: String,
}

/// A pattern compiled once.
macro_rules! pattern {
  ($text:expr) => {{
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new($text).unwrap())
  }};
}

fn decode(text: &str) -> String {
  html_escape::decode_html_entities(text).into_owned()
}

fn uncdata(text: &str) -> String {
  text.replace("<![CDATA[", "").replace("]]>", "")
}

/// Plain text on one line: no tags, no entities, no doubled spaces.
pub fn plain_text(raw: &str) -> String {
  // Decoded twice: feeds often escape markup that already held entities.
  let decoded = decode(&uncdata(raw));
  let bare = pattern!(r"(?is)<script.*?</script>|<style.*?</style>").replace_all(&decoded, " ");
  let bare = pattern!(r"(?i)</?[a-z!][^>]*>").replace_all(&bare, " ");
  decode(&bare).replace(['\u{200b}', '\u{feff}'], " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn web_url(raw: &str, base: &str) -> String {
  let text = decode(&uncdata(raw));
  let text = text.trim();
  if text.is_empty() {
    return String::new();
  }
  let base = Url::parse(base).ok();
  match Url::options().base_url(base.as_ref()).parse(text) {
    Ok(url) if matches!(url.scheme(), "http" | "https") => url.into(),
    _ => String::new(),
  }
}

/// A card shows a picture 62 pixels wide, but several papers name the original, up to 5000
/// pixels across. Each of these has a small copy at an address made from the large one.
pub fn small_picture(url: &str) -> String {
  let small = |pattern: &Regex, to: &str| pattern.is_match(url).then(|| pattern.replace(url, to).into_owned());
  small(pattern!(r"^(https://www\.chosun\.com/resizer/.*[?&]width=)\d+&height=\d+"), "${1}240&height=160")
    .or_else(|| small(pattern!(r"^(https://dimg\.donga\.com)/wps/"), "${1}/a/232/131/95/1/wps/"))
    .or_else(|| small(pattern!(r"^(https://static01\.nyt\.com/.*)-mediumSquareAt3X\."), "${1}-thumbLarge."))
    .or_else(|| small(pattern!(r"^(https://img\.sbs\.co\.kr/.*)_(?:500|640|700|1280)\.jpg$"), "${1}_300.jpg"))
    .or_else(|| small(pattern!(r"^(https://mimgnews\.pstatic\.net/image/origin/[^?]+)(?:\?.*)?$"), "${1}?type=nf176_120"))
    .or_else(|| small(pattern!(r"^(https://image\.yes24\.com/goods/\d+)/L$"), "${1}/M"))
    .or_else(|| small(pattern!(r"^(https://img1\.daumcdn\.net/thumb/)[SC]\d+x\d+a?\.q80(?:\.fwebp)?/"), "${1}C176x120.q80/"))
    .unwrap_or_else(|| url.to_string())
}

/// Pictures are only loaded over https, so a page never mixes in plain http.
pub fn image_url(raw: &str, base: &str) -> String {
  let url = web_url(raw, base);
  small_picture(&match url.strip_prefix("http://") {
    Some(rest) => format!("https://{rest}"),
    None => url,
  })
}

/// "24분전", "1시간 전", "3 hours ago", or any date a feed writes.
pub fn parse_time(raw: &str, now: i64) -> Option<i64> {
  let text = plain_text(raw);
  if text.is_empty() {
    return None;
  }
  if let Some(ago) = pattern!(r"(?i)(\d+)\s*(초|분|시간|일|sec|min|hour|day)[a-z]*\s*(?:전|ago)").captures(&text) {
    let unit = match ago[2].to_ascii_lowercase().as_str() {
      "초" | "sec" => 1_000,
      "분" | "min" => 60_000,
      "시간" | "hour" => 3_600_000,
      _ => 86_400_000,
    };
    return ago[1].parse::<i64>().ok().map(|count| now - count * unit);
  }
  if text.starts_with("방금") || text.to_ascii_lowercase().starts_with("just now") {
    return Some(now);
  }
  // Naver's own answers and some Korean feeds carry Korean time without saying so.
  let local = if pattern!(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}$").is_match(&text) { format!("{}+09:00", text.replace(' ', "T")) } else { text.clone() };
  if let Ok(time) = DateTime::parse_from_rfc3339(&local) {
    return Some(time.timestamp_millis());
  }
  // One feed writes "+09:00" where the mail format has "+0900".
  let mail = pattern!(r"([+-]\d{2}):(\d{2})$").replace(&text, "${1}${2}");
  DateTime::parse_from_rfc2822(&mail).ok().map(|time| time.timestamp_millis())
}

/// "12월 23일 08:20", in Korean time, of this year (or the last one in early January).
pub fn parse_korean_stamp(raw: &str, now: i64) -> Option<i64> {
  let Some(found) = pattern!(r"(\d{1,2})월\s*(\d{1,2})일\s*(\d{1,2}):(\d{2})").captures(raw) else { return parse_time(raw, now) };
  let part = |at: usize| found[at].parse::<u32>().unwrap_or(0);
  let korea = FixedOffset::east_opt(9 * 3600)?;
  let today = Utc.timestamp_millis_opt(now).single()?.with_timezone(&korea);
  let at = |year: i32| korea.with_ymd_and_hms(year, part(1), part(2), part(3), part(4), 0).single().map(|time| time.timestamp_millis());
  let this_year = at(today.year());
  match this_year {
    Some(time) if time <= now + Duration::days(1).num_milliseconds() => Some(time),
    _ => at(today.year() - 1),
  }
}

/// Drops what cannot be shown or opened, and the same link twice.
fn usable(list: impl IntoIterator<Item = Headline>) -> Vec<Headline> {
  let mut seen = HashSet::new();
  list
    .into_iter()
    .filter(|item| !item.title.is_empty() && !item.url.is_empty() && seen.insert(item.url.clone()))
    .collect()
}

fn summary_of(raw: &str) -> String {
  plain_text(raw).chars().take(220).collect()
}

/// The inside of the first `<name ...>` element of a block of XML.
pub fn tag<'a>(block: &'a str, name: &str) -> &'a str {
  let mut at = 0;
  while let Some(start) = block[at..].find(&format!("<{name}")).map(|n| n + at) {
    let after = start + 1 + name.len();
    at = after;
    if !block[after..].starts_with(['>', ' ', '\t', '\n', '\r']) {
      continue;
    }
    let Some(open) = block[after..].find('>').map(|n| after + n + 1) else { return "" };
    return block[open..].find(&format!("</{name}>")).map_or("", |end| &block[open..open + end]);
  }
  ""
}

/// Every `<name> ... </name>` block of a document.
pub fn blocks<'a>(text: &'a str, name: &str) -> Vec<&'a str> {
  let close = format!("</{name}>");
  text
    .split(&close)
    .filter_map(|part| part.rfind(&format!("<{name}>")).or_else(|| part.rfind(&format!("<{name} "))).map(|at| &part[at..]))
    .collect()
}

fn feed_image(block: &str, base: &str) -> String {
  if let Some(media) = pattern!(r#"<(?:media:content|media:thumbnail|enclosure)\b[^>]*\burl=["']([^"']+)["'][^>]*>"#).captures(block) {
    if !media[0].contains("\"audio") && !media[0].contains("\"video") {
      return image_url(&media[1], base);
    }
  }
  let body = decode(&format!("{}{}", tag(block, "description"), tag(block, "content:encoded")));
  let found = pattern!(r#"(?i)<img\b[^>]*?\bsrc=(?:"([^"]+)"|'([^']+)'|([^\s>]+))"#).captures(&body);
  let picked = found.as_ref().and_then(|img: &Captures| img.get(1).or(img.get(2)).or(img.get(3))).map_or("", |src| src.as_str());
  image_url(picked, base)
}

/// RSS 2.0. Read with patterns rather than an XML parser: a single stray "&" in one headline
/// would otherwise throw the whole feed away.
pub fn rss(text: &str, base: &str, now: i64) -> Vec<Headline> {
  let google = base.contains("news.google.com");
  usable(blocks(text, "item").into_iter().map(|block| {
    let mut title = plain_text(tag(block, "title"));
    let mut source = plain_text(tag(block, "source"));
    // Google puts the paper after the headline: "... - 한겨레".
    if google {
      if let Some((head, tail)) = title.clone().rsplit_once(" - ") {
        if source.is_empty() {
          source = tail.to_string();
        }
        title = head.to_string();
      }
    }
    let when = Some(tag(block, "pubDate")).filter(|text| !text.is_empty()).unwrap_or_else(|| tag(block, "dc:date"));
    Headline {
      url: web_url(tag(block, "link"), base),
      time: parse_time(when, now),
      image: feed_image(block, base),
      // Google's description is a list of the same headline again.
      summary: if google { String::new() } else { summary_of(tag(block, "description")) },
      title,
      source,
      site: String::new(),
    }
  }))
}

fn select(css: &str) -> Selector {
  Selector::parse(css).expect("a selector written here is valid")
}

fn first<'a>(node: ElementRef<'a>, css: &str) -> Option<ElementRef<'a>> {
  node.select(&select(css)).next()
}

fn text_of(node: ElementRef) -> String {
  node.text().collect::<Vec<_>>().join(" ")
}

fn inner(node: ElementRef, css: &str) -> String {
  first(node, css).map(text_of).unwrap_or_default()
}

fn attr(node: Option<ElementRef>, name: &str) -> String {
  node.and_then(|node| node.value().attr(name)).unwrap_or_default().to_string()
}

fn picture(node: Option<ElementRef>, base: &str) -> String {
  let Some(img) = node.and_then(|node| first(node, "img")) else { return String::new() };
  image_url(img.value().attr("data-src").or(img.value().attr("src")).unwrap_or_default(), base)
}

/// Naver's front page: the lead story of each paper's own selection.
pub fn naver_home(text: &str, base: &str, now: i64) -> Vec<Headline> {
  let page = Html::parse_document(text);
  let links = select("a.cnf_news_area");
  usable(page.select(&links).map(|link| {
    // The paper's name stands above the story, in the same box or the one around it.
    let above = |css: &str| link.ancestors().take(2).filter_map(ElementRef::wrap).map(|boxed| inner(boxed, css)).find(|text| !text.is_empty()).unwrap_or_default();
    Headline {
      title: plain_text(&inner(link, ".cnf_news_title")),
      url: web_url(link.value().attr("href").unwrap_or_default(), base),
      source: plain_text(&above(".cnf_journal_name")),
      time: parse_korean_stamp(&above(".cnf_journal_sub"), now),
      image: picture(Some(link), base),
      ..Headline::default()
    }
  }))
}

pub fn naver_section(text: &str, base: &str, now: i64) -> Vec<Headline> {
  let page = Html::parse_document(text);
  usable(page.select(&select(".sa_item")).map(|item| {
    let link = first(item, "a.sa_text_title");
    Headline {
      title: plain_text(&link.map(text_of).unwrap_or_default()),
      url: web_url(&attr(link, "href"), base),
      source: plain_text(&inner(item, ".sa_text_press")),
      time: parse_time(&inner(item, ".sa_text_datetime"), now),
      image: picture(first(item, ".sa_thumb"), base),
      summary: summary_of(&inner(item, ".sa_text_lede")),
      ..Headline::default()
    }
  }))
}

/// The most read of every paper: first all the number ones, then the number twos.
pub fn naver_rank(text: &str, base: &str, now: i64) -> Vec<Headline> {
  let page = Html::parse_document(text);
  let row = select(".rankingnews_list > li");
  let boxes = select(".rankingnews_box");
  let papers = page.select(&boxes).map(|paper| {
    let source = plain_text(&inner(paper, ".rankingnews_name"));
    let story = |item: ElementRef| {
      let link = first(item, "a.list_title");
      Headline {
        title: plain_text(&link.map(text_of).unwrap_or_default()),
        url: web_url(&attr(link, "href"), base),
        source: source.clone(),
        time: parse_time(&inner(item, ".list_time"), now),
        image: picture(first(item, ".list_img"), base),
        ..Headline::default()
      }
    };
    paper.select(&row).map(story).collect()
  });
  usable(deal(papers.collect()))
}

fn word(value: &Value, key: &str) -> String {
  match value.get(key) {
    Some(Value::String(text)) => text.clone(),
    Some(Value::Number(number)) => number.to_string(),
    _ => String::new(),
  }
}

pub fn naver_sports(text: &str, now: i64) -> Vec<Headline> {
  let answer: Value = serde_json::from_str(text).unwrap_or_default();
  let list = answer.pointer("/result/newsList").and_then(Value::as_array).cloned().unwrap_or_default();
  usable(list.iter().map(|item| {
    let (paper, number, kind) = (word(item, "oid"), word(item, "aid"), word(item, "sportsSection"));
    let plain = |text: &str| !text.is_empty() && text.chars().all(|c| c.is_ascii_alphanumeric());
    let kind = if plain(&kind) { kind } else { "general".into() };
    let small = word(item, "thumbnail");
    Headline {
      title: plain_text(&word(item, "title")),
      url: if plain(&paper) && plain(&number) { format!("https://m.sports.naver.com/{kind}/article/{paper}/{number}") } else { String::new() },
      source: plain_text(&word(item, "sourceName")),
      time: parse_time(&word(item, "dateTime"), now),
      image: image_url(&if small.is_empty() { word(item, "image") } else { small }, ""),
      summary: summary_of(&word(item, "subContent")),
      ..Headline::default()
    }
  }))
}

pub fn naver_stars(text: &str) -> Vec<Headline> {
  let answer: Value = serde_json::from_str(text).unwrap_or_default();
  let list = match answer.get("result") {
    Some(Value::Array(list)) => list.clone(),
    Some(Value::Object(result)) => result.values().find_map(Value::as_array).cloned().unwrap_or_default(),
    _ => Vec::new(),
  };
  usable(list.iter().map(|item| Headline {
    title: plain_text(&word(item, "title")),
    url: web_url(&word(item, "url"), ""),
    source: plain_text(&word(item, "officeName")),
    image: image_url(&word(item, "thumbnail"), ""),
    summary: summary_of(&word(item, "subContent")),
    ..Headline::default()
  }))
}

pub fn daum(text: &str, base: &str, now: i64) -> Vec<Headline> {
  let page = Html::parse_document(text);
  let info = select(".txt_info");
  usable(page.select(&select(r#"a[class*="item_news"][href*="v.daum.net/v/"]"#)).map(|link| {
    let notes: Vec<String> = link.select(&info).map(text_of).collect();
    let note = |at: usize| notes.get(at).map(String::as_str).unwrap_or_default();
    let source = first(link, "source:not([type])").or_else(|| first(link, "source"));
    Headline {
      title: plain_text(&inner(link, ".tit_txt")),
      url: web_url(link.value().attr("href").unwrap_or_default(), base),
      source: plain_text(note(0)),
      time: parse_time(note(1), now),
      image: image_url(&attr(source, "srcset"), base),
      summary: summary_of(&inner(link, ".desc_txt")),
      ..Headline::default()
    }
  }))
}

pub fn nate(text: &str, base: &str) -> Vec<Headline> {
  let page = Html::parse_document(text);
  // The first five carry a picture; the rest are lines of a list.
  let (pictured, listed) = (select(".mlt01"), select(".mduSubject li"));
  let lead = page.select(&pictured).map(|item| Headline {
    title: plain_text(&inner(item, ".tit")),
    url: web_url(&attr(first(item, "a"), "href"), base),
    // The paper's name, without the date that follows it.
    source: plain_text(first(item, ".medium").and_then(|medium| medium.text().next()).unwrap_or_default()),
    image: picture(Some(item), base),
    ..Headline::default()
  });
  let rest = page.select(&listed).map(|item| {
    let link = first(item, "a");
    Headline { title: plain_text(&link.map(text_of).unwrap_or_default()), url: web_url(&attr(link, "href"), base), source: plain_text(&inner(item, ".medium")), ..Headline::default() }
  });
  usable(lead.chain(rest).collect::<Vec<_>>())
}

/// The headlines of a page, by the reader catalog.js names for it.
pub fn read(reader: &str, text: &str, base: &str, now: i64) -> Vec<Headline> {
  match reader {
    "naverHome" => naver_home(text, base, now),
    "naverSection" => naver_section(text, base, now),
    "naverRank" => naver_rank(text, base, now),
    "naverSports" => naver_sports(text, now),
    "naverStars" => naver_stars(text),
    "daum" => daum(text, base, now),
    "nate" => nate(text, base),
    _ => rss(text, base, now),
  }
}

/// One from each list in turn, until every list is used up.
pub fn deal<T>(lists: Vec<Vec<T>>) -> Vec<T> {
  let mut lists: Vec<_> = lists.into_iter().map(Vec::into_iter).collect();
  let mut out = Vec::new();
  loop {
    let before = out.len();
    out.extend(lists.iter_mut().filter_map(Iterator::next));
    if out.len() == before {
      return out;
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn utc(y: i32, m: u32, d: u32, h: u32, min: u32) -> i64 {
    Utc.with_ymd_and_hms(y, m, d, h, min, 0).unwrap().timestamp_millis()
  }

  fn now() -> i64 {
    utc(2026, 12, 23, 0, 0)
  }

  #[test]
  fn feeds_with_cdata_entities_pictures_and_a_stray_ampersand() {
    let xml = r#"<rss><channel><item><title><![CDATA[[단독] A & B]]></title><link>https://a.kr/1?x=1&amp;y=2</link><pubDate>Wed, 23 Dec 2026 08:00:00 +0900</pubDate><description><![CDATA[<img src='https://a.kr/p.jpg'>Body &quot;text&quot;]]></description></item>
      <item><title>R&D rises</title><link><![CDATA[https://a.kr/2]]></link><dc:date>2026-12-23T07:00:00+09:00</dc:date><media:content url="http://a.kr/q.jpg" type="image/jpeg"/></item>
      <item><title>No link</title></item></channel></rss>"#;
    let items = rss(xml, "https://a.kr/rss", now());
    assert_eq!(items.len(), 2);
    assert_eq!((items[0].title.as_str(), items[0].url.as_str(), items[0].image.as_str(), items[0].summary.as_str()), ("[단독] A & B", "https://a.kr/1?x=1&y=2", "https://a.kr/p.jpg", "Body \"text\""));
    assert_eq!(items[0].time, Some(utc(2026, 12, 22, 23, 0)));
    assert_eq!((items[1].title.as_str(), items[1].image.as_str(), items[1].time), ("R&D rises", "https://a.kr/q.jpg", Some(utc(2026, 12, 22, 22, 0))));
    assert!(rss("not a feed", "", now()).is_empty());
  }

  #[test]
  fn google_news_names_the_paper_after_the_headline() {
    let items = rss("<item><title>A - B story - 한겨레</title><link>https://news.google.com/x</link></item>", "https://news.google.com/rss", now());
    assert_eq!((items[0].title.as_str(), items[0].source.as_str()), ("A - B story", "한겨레"));
  }

  #[test]
  fn a_dangerous_link_or_markup_never_gets_through() {
    let xml = "<item><title>&lt;img src=x onerror=alert(1)&gt;Hi</title><link>javascript:alert(1)</link></item><item><title>&lt;script&gt;bad()&lt;/script&gt;Ok</title><link>https://a.kr/3</link></item>";
    assert_eq!(rss(xml, "", now()).iter().map(|item| item.title.as_str()).collect::<Vec<_>>(), ["Ok"]);
    assert_eq!(web_url("file:///c:/x", ""), "");
    assert_eq!(web_url("data:text/html,x", "https://a.kr"), "");
    assert_eq!(web_url("//b.kr/1", "https://a.kr"), "https://b.kr/1");
  }

  #[test]
  fn naver_pages() {
    let home = naver_home(r#"<div class="card"><div><a class="cnf_journal"><em class="cnf_journal_name">더팩트</em><span class="cnf_journal_sub">12월 23일 08:20</span></a></div><a href="https://n.news.naver.com/article/1" class="cnf_news_area"><img data-src="https://mimgnews.pstatic.net/image/origin/1.jpg?type=x"><strong class="cnf_news_title">Lead</strong></a></div>"#, "", now());
    assert_eq!((home[0].title.as_str(), home[0].source.as_str(), home[0].time, home[0].image.as_str()), ("Lead", "더팩트", Some(utc(2026, 12, 22, 23, 20)), "https://mimgnews.pstatic.net/image/origin/1.jpg?type=nf176_120"));
    let section = naver_section(r#"<li class="sa_item"><div class="sa_thumb"><img data-src="https://x.kr/a.jpg"></div><a href="https://n.news.naver.com/2" class="sa_text_title"><strong>Section</strong></a><div class="sa_text_lede">Lede</div><div class="sa_text_press">KBS</div><div class="sa_text_datetime"><b>24분전</b></div></li>"#, "", now());
    assert_eq!((section[0].title.as_str(), section[0].source.as_str(), section[0].time, section[0].summary.as_str()), ("Section", "KBS", Some(now() - 24 * 60_000), "Lede"));
    let paper = |name: &str, titles: &[&str]| format!(r#"<div class="rankingnews_box"><strong class="rankingnews_name">{name}</strong><ul class="rankingnews_list">{}</ul></div>"#, titles.iter().map(|t| format!(r#"<li><a class="list_title" href="https://n.news.naver.com/{t}">{t}</a><span class="list_time">3시간전</span></li>"#)).collect::<String>());
    let rank = naver_rank(&(paper("P", &["p1", "p2"]) + &paper("Q", &["q1"])), "", now());
    assert_eq!(rank.iter().map(|item| format!("{} {}", item.source, item.title)).collect::<Vec<_>>(), ["P p1", "Q q1", "P p2"]);
    let sports = naver_sports(r#"{"result":{"newsList":[{"oid":"413","aid":"0001","title":"Goal","sourceName":"S","sportsSection":"wfootball","dateTime":"2026-12-23T08:00:00"},{"oid":"../x","aid":"1","title":"Bad"}]}}"#, now());
    assert_eq!(sports.len(), 1);
    assert_eq!((sports[0].url.as_str(), sports[0].time), ("https://m.sports.naver.com/wfootball/article/413/0001", Some(utc(2026, 12, 22, 23, 0))));
    assert_eq!(naver_stars(r#"{"result":{"articles":[{"title":"Star","url":"https://m.entertain.naver.com/a","officeName":"O"}]}}"#)[0].source, "O");
    assert!(naver_sports("<html>", now()).is_empty());
  }

  #[test]
  fn daum_and_nate_pages() {
    let items = daum(r#"<a class="item_newsheadline2" href="https://v.daum.net/v/2026"><picture><source srcset="//img1.daumcdn.net/thumb/S686x440a.q80.fwebp/?fname=x" type="image/webp"><source srcset="//img1.daumcdn.net/thumb/S686x440a.q80/?fname=x"></picture><strong class="tit_txt">Daum</strong><p class="desc_txt">D</p><span class="txt_info">YTN</span><span class="txt_info">2분 전</span></a>"#, "https://news.daum.net/politics", now());
    assert_eq!((items[0].title.as_str(), items[0].source.as_str(), items[0].time, items[0].image.as_str()), ("Daum", "YTN", Some(now() - 120_000), "https://img1.daumcdn.net/thumb/C176x120.q80/?fname=x"));
    let items = nate(r#"<div class="mlt01"><a href="//news.nate.com/view/1"><h2 class="tit">One</h2></a><span class="medium">JTBC<em>2026-12-22</em></span></div><ul class="mduSubject"><li><a href="//news.nate.com/view/6"><h2>Six</h2></a><span class="medium">YTN</span></li></ul>"#, "https://news.nate.com/rank");
    assert_eq!(items.iter().map(|item| (item.title.as_str(), item.source.as_str(), item.url.as_str())).collect::<Vec<_>>(), [("One", "JTBC", "https://news.nate.com/view/1"), ("Six", "YTN", "https://news.nate.com/view/6")]);
  }

  #[test]
  fn times() {
    assert_eq!(parse_time("3 hours ago", now()), Some(now() - 3 * 3_600_000));
    assert_eq!(parse_time("방금 전", now()), Some(now()));
    assert_eq!(parse_time("2026-12-23 07:00:00", now()), Some(utc(2026, 12, 22, 22, 0)));
    assert_eq!(parse_time("nonsense", now()), None);
    assert_eq!(parse_time("", now()), None);
    assert_eq!(parse_time("Wed, 23 Dec 2026 08:22:00 +09:00", now()), Some(utc(2026, 12, 22, 23, 22)));
    assert_eq!(parse_time("Tue, 22 Dec 2026 21:08:00 GMT", now()), Some(utc(2026, 12, 22, 21, 8)));
    // Read on the 1st of January, a stamp of the 31st of December is last year's.
    assert_eq!(parse_korean_stamp("12월 31일 23:00", utc(2027, 1, 1, 1, 0)), Some(utc(2026, 12, 31, 14, 0)));
  }

  #[test]
  fn text_and_small_pictures() {
    assert_eq!(plain_text("a &lt;b&gt; c<br>d  1 < 2 &#39;&hellip;"), "a c d 1 < 2 '…");
    assert_eq!(small_picture("https://www.chosun.com/resizer/v2/A.jpg?auth=1&smart=true&width=5470&height=4000"), "https://www.chosun.com/resizer/v2/A.jpg?auth=1&smart=true&width=240&height=160");
    assert_eq!(small_picture("https://dimg.donga.com/wps/NEWS/1.jpg"), "https://dimg.donga.com/a/232/131/95/1/wps/NEWS/1.jpg");
    assert_eq!(small_picture("https://img.sbs.co.kr/newimg/news/2_1280.jpg"), "https://img.sbs.co.kr/newimg/news/2_300.jpg");
    assert_eq!(small_picture("https://other.kr/a.jpg"), "https://other.kr/a.jpg");
    assert_eq!(deal(vec![vec![1, 2, 3], vec![4], vec![5, 6]]), [1, 4, 5, 2, 6, 3]);
  }
}
