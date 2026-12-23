//! The information cards: weather, trends, markets, books and this day in history. Each has
//! the pages it reads (`addresses`) and what it makes of them (`read`). The date card needs
//! no network; the page works it out by itself.

use crate::catalog::{catalog, encode, Market};
use crate::parse::{blocks, image_url, parse_time, plain_text, tag, web_url};
use chrono::{Datelike, Local, NaiveDate, TimeZone};
use scraper::{ElementRef, Html, Selector};
use serde_json::{json, Value};

/// The day where the reader is.
fn local_day(now: i64) -> NaiveDate {
  Local.timestamp_millis_opt(now).single().map_or(NaiveDate::MIN, |time| time.date_naive())
}

fn markets(area: &str) -> impl Iterator<Item = &'static Market> + '_ {
  catalog().markets.iter().filter(move |market| market.group == area)
}

/// The Korean Wikipedia keeps its "Did you know" lines by year.
const TRIVIA_YEARS: std::ops::RangeInclusive<i32> = 2005..=2025;

pub fn addresses(area: &str, language: &str, city: &str, now: i64) -> Vec<String> {
  match area {
    "weather" => {
      let city = catalog().city(city);
      let place = format!("latitude={}&longitude={}&timezone=auto", city.lat, city.lon);
      vec![
        format!("https://api.open-meteo.com/v1/forecast?{place}&forecast_days=6&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day&hourly=temperature_2m,precipitation_probability,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&wind_speed_unit=ms"),
        format!("https://air-quality-api.open-meteo.com/v1/air-quality?{place}&current=pm10,pm2_5"),
      ]
    }
    "trends" => vec![format!("https://trends.google.com/trending/rss?geo={}", if language == "en" { "US" } else { "KR" })],
    "markets" | "rates" => markets(area).map(|market| format!("https://query1.finance.yahoo.com/v8/finance/chart/{}?range=5d&interval=1d", encode(&market.symbol))).collect(),
    "books" => vec!["https://www.yes24.com/Product/Category/BestSeller?categoryNumber=001".into()],
    "history" => {
      let today = local_day(now);
      let (month, day) = (today.month(), today.day());
      vec![if language == "en" {
        format!("https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/{month:02}/{day:02}")
      } else {
        format!("https://ko.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&redirects=1&titles={}", encode(&format!("{month}월 {day}일")))
      }]
    }
    "trivia" => {
      let today = local_day(now);
      vec![if language == "en" {
        format!("https://en.wikipedia.org/api/rest_v1/feed/featured/{}", today.format("%Y/%m/%d"))
      } else {
        let pages: Vec<String> = TRIVIA_YEARS.map(|year| format!("위키백과:알고 계십니까/역사/{year}")).collect();
        format!("https://ko.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&titles={}", encode(&pages.join("|")))
      }]
    }
    _ => Vec::new(),
  }
}

/// The card can do without this page: the dust beside the weather, one quote among many.
pub fn is_optional(area: &str, index: usize) -> bool {
  matches!(area, "markets" | "rates") || (area == "weather" && index == 1)
}

/// What the card shows, from the text of its pages (empty for an optional one that failed).
pub fn read(area: &str, texts: &[String], language: &str, now: i64) -> Option<Value> {
  let first = texts.first()?;
  match area {
    "weather" => weather(first, texts.get(1).map(String::as_str).unwrap_or_default()),
    "trends" => Some(trends(first, now)),
    "markets" | "rates" => {
      let quotes = texts.iter().zip(markets(area)).filter_map(|(text, market)| quote(text, &market.symbol, market.times));
      Some(json!({ "rows": quotes.collect::<Vec<_>>() }))
    }
    "books" => Some(books(first)),
    "history" if language == "en" => english_history(first),
    "history" => korean_history(first),
    "trivia" if language == "en" => english_trivia(first),
    "trivia" => korean_trivia(first, local_day(now).num_days_from_ce() as usize),
    _ => None,
  }
}

/// WMO weather codes, grouped into the pictures the card draws.
pub fn weather_kind(code: &Value) -> &'static str {
  match code.as_f64().map(|code| code as i64) {
    Some(0) => "clear",
    Some(1 | 2) => "partly",
    Some(45 | 48) => "fog",
    Some(71..=77 | 85 | 86) => "snow",
    Some(95..) => "storm",
    Some(51..=82) => "rain",
    _ => "cloudy",
  }
}

fn weather(forecast: &str, air: &str) -> Option<Value> {
  let forecast: Value = serde_json::from_str(forecast).ok()?;
  let current = forecast.get("current")?;
  let air: Value = serde_json::from_str(air).unwrap_or_default();
  let column = |group: &str, name: &str| forecast.pointer(&format!("/{group}/{name}")).and_then(Value::as_array).cloned().unwrap_or_default();
  let (hours, temperatures, rain, codes) = (column("hourly", "time"), column("hourly", "temperature_2m"), column("hourly", "precipitation_probability"), column("hourly", "weather_code"));
  let at = |list: &[Value], index: usize| list.get(index).cloned().unwrap_or_default();
  // "2026-12-23T09" and later, compared as text.
  let hour_now: String = current.get("time").and_then(Value::as_str).unwrap_or_default().chars().take(13).collect();
  let from = hours.iter().position(|time| time.as_str().unwrap_or_default() >= hour_now.as_str()).unwrap_or(0);
  let hourly: Vec<Value> = (from..hours.len().min(from + 24))
    .step_by(3)
    .map(|index| {
      let hour = hours[index].as_str().and_then(|time| time.get(11..13)).and_then(|hour| hour.parse::<u32>().ok()).unwrap_or(0);
      json!({ "hour": hour, "temperature": at(&temperatures, index), "rain": at(&rain, index), "kind": weather_kind(&at(&codes, index)) })
    })
    .collect();
  let (lows, highs, wet, kinds) = (column("daily", "temperature_2m_min"), column("daily", "temperature_2m_max"), column("daily", "precipitation_probability_max"), column("daily", "weather_code"));
  let days: Vec<Value> = column("daily", "time")
    .into_iter()
    .enumerate()
    .map(|(index, date)| json!({ "date": date, "min": at(&lows, index), "max": at(&highs, index), "rain": at(&wet, index), "kind": weather_kind(&at(&kinds, index)) }))
    .collect();
  let clock = |name: &str| column("daily", name).first().and_then(Value::as_str).and_then(|time| time.get(11..16)).unwrap_or_default().to_string();
  let now = |name: &str| current.get(name).cloned().unwrap_or_default();
  Some(json!({
    "temperature": now("temperature_2m"),
    "feels": now("apparent_temperature"),
    "humidity": now("relative_humidity_2m"),
    "wind": now("wind_speed_10m"),
    "kind": weather_kind(&now("weather_code")),
    "day": now("is_day").as_f64() != Some(0.0),
    "pm10": air.pointer("/current/pm10"),
    "pm25": air.pointer("/current/pm2_5"),
    "sunrise": clock("sunrise"),
    "sunset": clock("sunset"),
    "hours": hourly,
    "days": days,
  }))
}

fn trends(text: &str, now: i64) -> Value {
  let rows = blocks(text, "item").into_iter().filter_map(|block| {
    let story = blocks(block, "ht:news_item").into_iter().next().unwrap_or_default();
    // The word stands before the stories, whose titles have a tag of their own.
    let word = plain_text(tag(block, "title"));
    let link = web_url(tag(story, "ht:news_item_url"), "");
    let link = if link.is_empty() { format!("https://search.naver.com/search.naver?query={}", encode(&word)) } else { link };
    (!word.is_empty()).then(|| {
      json!({
        "word": word,
        "traffic": plain_text(tag(block, "ht:approx_traffic")),
        "time": parse_time(tag(block, "pubDate"), now),
        "story": plain_text(tag(story, "ht:news_item_title")),
        "source": plain_text(tag(story, "ht:news_item_source")),
        "image": image_url(tag(block, "ht:picture"), ""),
        "url": link,
      })
    })
  });
  json!({ "rows": rows.collect::<Vec<_>>() })
}

fn quote(text: &str, symbol: &str, times: f64) -> Option<Value> {
  let answer: Value = serde_json::from_str(text).ok()?;
  let result = answer.pointer("/chart/result/0")?;
  let price = result.pointer("/meta/regularMarketPrice")?.as_f64()?;
  let said = result.pointer("/meta/regularMarketChangePercent").and_then(Value::as_f64);
  let raw = result.pointer("/indicators/quote/0/close").and_then(Value::as_array).cloned().unwrap_or_default();
  // The last place is today's: the price now stands in for it, whether it is filled yet or not.
  let mut closes: Vec<f64> = raw.iter().take(raw.len().saturating_sub(1)).filter_map(Value::as_f64).collect();
  // Without Yahoo's own figure, compare with the last close before today's.
  let before = said.map(|percent| price / (1.0 + percent / 100.0)).or_else(|| closes.last().copied()).filter(|close| *close > 0.0);
  closes.push(price);
  Some(json!({
    "symbol": symbol,
    "price": price * times,
    "change": before.map(|close| (price - close) * times),
    "percent": said.or_else(|| before.map(|close| (price / close - 1.0) * 100.0)),
    "closes": closes,
    "url": format!("https://finance.yahoo.com/quote/{}", encode(symbol)),
  }))
}

fn books(text: &str) -> Value {
  let base = "https://www.yes24.com/";
  let page = Html::parse_document(text);
  let css = |text: &str| Selector::parse(text).expect("a selector written here is valid");
  let (unit, name, rank, author, press, cover) = (css(".itemUnit"), css("a.gd_name"), css(".ico.rank"), css(".info_auth"), css(".info_pub"), css(".img_bdr img"));
  let text_at = |item: ElementRef, at: &Selector| item.select(at).next().map(|node| plain_text(&node.text().collect::<String>())).unwrap_or_default();
  let attr_at = |item: ElementRef, at: &Selector, name: &str| item.select(at).next().and_then(|node| node.value().attr(name)).unwrap_or_default().to_string();
  let rows = page.select(&unit).filter_map(|item| {
    let (title, link) = (text_at(item, &name), web_url(&attr_at(item, &name, "href"), base));
    (!title.is_empty() && !link.is_empty()).then(|| {
      json!({ "rank": text_at(item, &rank).parse::<u32>().unwrap_or(0), "title": title, "author": text_at(item, &author), "publisher": text_at(item, &press), "image": image_url(&attr_at(item, &cover, "data-original"), base), "url": link })
    })
  });
  json!({ "rows": rows.take(20).collect::<Vec<_>>() })
}

fn newest_first(mut rows: Vec<(i64, Value)>) -> Option<Value> {
  rows.sort_by_key(|(year, _)| -year);
  Some(json!({ "rows": rows.into_iter().map(|(_, row)| row).collect::<Vec<_>>() }))
}

/// The day's page of the Korean Wikipedia as text: "1888년 - ..." lines under headings.
fn korean_history(text: &str) -> Option<Value> {
  let answer: Value = serde_json::from_str(text).ok()?;
  let page = answer.pointer("/query/pages")?.as_object()?.values().next()?;
  let title = page.get("title").and_then(Value::as_str).unwrap_or_default();
  let url = format!("https://ko.wikipedia.org/wiki/{}", encode(&title.replace(' ', "_")));
  let mut section = "";
  let mut rows = Vec::new();
  for line in page.get("extract").and_then(Value::as_str).unwrap_or_default().lines() {
    if line.starts_with("==") {
      section = line.trim_matches(['=', ' ']);
      continue;
    }
    if !matches!(section, "사건" | "문화") {
      continue;
    }
    let Some((year, rest)) = line.split_once('년') else { continue };
    let Some(text) = rest.trim_start().strip_prefix(['-', '–', '—']) else { continue };
    let (sign, digits) = year.strip_prefix("기원전").map_or((1, year), |digits| (-1, digits));
    let Ok(year) = digits.trim().parse::<i64>() else { continue };
    rows.push((sign * year, json!({ "year": sign * year, "text": plain_text(text), "url": url })));
  }
  newest_first(rows)
}

fn english_history(text: &str) -> Option<Value> {
  let answer: Value = serde_json::from_str(text).ok()?;
  let rows = answer.get("events")?.as_array()?.iter().filter_map(|event| {
    let year = event.get("year")?.as_i64()?;
    let url = event.pointer("/pages/0/content_urls/desktop/page").and_then(Value::as_str).unwrap_or("https://en.wikipedia.org/");
    Some((year, json!({ "year": year, "text": plain_text(event.get("text")?.as_str()?), "url": web_url(url, "") })))
  });
  newest_first(rows.collect())
}

/// Lines of the "trivia" card for one day.
const TRIVIA_ROWS: usize = 12;

/// "* 2011년 1월 14일: [[스위스 연방|스위스]]는 ..." as plain text, with the page it is about.
fn trivia_line(line: &str) -> Option<Value> {
  let dated = line.strip_prefix('*')?.trim();
  let text = regex_lite::Regex::new(r"^(?:\d{4}년\s*)?\d{1,2}월\s*\d{1,2}일\s*[:：]\s*").ok()?.replace(dated, "");
  let link = regex_lite::Regex::new(r"\[\[([^\]|#]*)[^\]|]*(?:\|([^\]]*))?\]\]").ok()?;
  let page = link.captures_iter(&text).map(|found| found[1].trim().to_string()).find(|page| !page.is_empty() && !page.contains(':'))?;
  let bare = link.replace_all(&text, |found: &regex_lite::Captures| found.get(2).filter(|shown| !shown.as_str().is_empty()).or(found.get(1)).map_or("", |shown| shown.as_str()).to_string());
  let bare = regex_lite::Regex::new(r"(?s)\{\{[^{}]*\}\}|<ref.*?(?:</ref>|/>)|'{2,}").ok()?.replace_all(&bare, "");
  let text = plain_text(&bare);
  // A line cut short by markup this does not know is worse than none, and a long one is an essay.
  let whole = (15..=140).contains(&text.chars().count()) && !text.contains(['[', ']', '{', '}', '|']);
  whole.then(|| json!({ "text": text, "url": format!("https://ko.wikipedia.org/wiki/{}", encode(&page.replace(' ', "_"))) }))
}

/// Twelve of the lines collected over the years, others every day until all have been shown.
fn korean_trivia(text: &str, day: usize) -> Option<Value> {
  let answer: Value = serde_json::from_str(text).ok()?;
  let mut pages: Vec<(&str, &str)> = answer.pointer("/query/pages")?.as_object()?.values().filter_map(|page| Some((page.get("title")?.as_str()?, page.pointer("/revisions/0/slots/main/*")?.as_str()?))).collect();
  pages.sort();
  let lines: Vec<Value> = pages.iter().flat_map(|(_, text)| text.lines()).filter_map(trivia_line).collect();
  // Steps of a prime number mix the years without showing one line twice.
  let step = if lines.len() % 241 == 0 { 239 } else { 241 };
  let picked: Vec<Value> = (0..TRIVIA_ROWS.min(lines.len())).map(|n| lines[(day * TRIVIA_ROWS + n) * step % lines.len()].clone()).collect();
  (!picked.is_empty()).then(|| json!({ "rows": picked }))
}

/// Today's "Did you know ..." of the English Wikipedia.
fn english_trivia(text: &str) -> Option<Value> {
  let answer: Value = serde_json::from_str(text).ok()?;
  let href = regex_lite::Regex::new(r#"<b[^>]*>\s*<a[^>]*href="([^"]+)""#).ok()?;
  let rows: Vec<Value> = answer
    .get("dyk")?
    .as_array()?
    .iter()
    .filter_map(|fact| {
      let html = fact.get("html").and_then(Value::as_str).unwrap_or_default();
      let link = href.captures(html).map(|found| web_url(&found[1], "https://en.wikipedia.org/wiki/")).unwrap_or_else(|| "https://en.wikipedia.org/".into());
      let text = plain_text(fact.get("text")?.as_str()?);
      Some(json!({ "text": text.trim_start_matches(['.', '…', ' ']), "url": link }))
    })
    .collect();
  (!rows.is_empty()).then(|| json!({ "rows": rows }))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn weather_starts_with_this_hour_and_does_without_the_dust() {
    let hours: Vec<String> = (0..48).map(|n| format!("2026-12-{}T{:02}:00", 23 + n / 24, n % 24)).collect();
    let forecast = json!({ "current": { "time": "2026-12-23T09:15", "temperature_2m": 3, "weather_code": 3, "is_day": 1 }, "hourly": { "time": hours, "temperature_2m": (0..48).collect::<Vec<_>>(), "weather_code": vec![0; 48] }, "daily": { "time": ["2026-12-23"], "weather_code": [71], "temperature_2m_max": [5], "temperature_2m_min": [-3], "precipitation_probability_max": [null], "sunrise": ["2026-12-23T07:43"], "sunset": ["2026-12-23T17:18"] } });
    let data = weather(&forecast.to_string(), "").unwrap();
    assert_eq!(data["hours"][0], json!({ "hour": 9, "temperature": 9, "rain": null, "kind": "clear" }));
    assert_eq!((data["hours"][1]["hour"].as_u64(), data["hours"].as_array().unwrap().len()), (Some(12), 8));
    assert_eq!((data["kind"].as_str(), data["days"][0]["kind"].as_str(), data["sunrise"].as_str()), (Some("cloudy"), Some("snow"), Some("07:43")));
    assert!(data["pm10"].is_null());
    assert!(weather("<html>", "").is_none());
    assert_eq!([0, 2, 45, 63, 75, 96].map(|code| weather_kind(&json!(code))), ["clear", "partly", "fog", "rain", "snow", "storm"]);
  }

  #[test]
  fn trivia_is_plain_and_different_every_day() {
    let line = trivia_line("* 2011년 1월 14일: '''[[스위스 연방|스위스]]'''는 [[1971년]]까지 여성에게 투표 권리를 주지 않았습니다.{{출처}}").unwrap();
    assert_eq!((line["text"].as_str(), line["url"].as_str()), (Some("스위스는 1971년까지 여성에게 투표 권리를 주지 않았습니다."), Some("https://ko.wikipedia.org/wiki/%EC%8A%A4%EC%9C%84%EC%8A%A4_%EC%97%B0%EB%B0%A9")));
    assert!(trivia_line("== 2011년 ==").is_none() && trivia_line("* 짧은 [[글]]").is_none() && trivia_line("* 1월 2일: 고리가 하나도 없는 문장은 어디로도 이어지지 않습니다.").is_none());
    let text: String = (0..50).map(|n| format!("* 1월 {}일: [[문서{n}]]에 대한 충분히 긴 상식 문장입니다.\n", n % 28 + 1)).collect();
    let page = json!({ "query": { "pages": { "1": { "title": "a", "revisions": [{ "slots": { "main": { "*": text } } }] } } } }).to_string();
    let day = |day: usize| korean_trivia(&page, day).unwrap()["rows"].as_array().unwrap().iter().map(|row| row["url"].to_string()).collect::<Vec<_>>();
    let mut four: Vec<String> = (0..4).flat_map(day).collect();
    assert_eq!(day(7), day(7));
    four.sort();
    four.dedup();
    assert_eq!(four.len(), 48, "four days, nothing twice");
    let english = english_trivia(r#"{"dyk":[{"html":"... that <b><a href=\"https://en.wikipedia.org/wiki/X\">X</a></b> is?","text":"... that X is?"}]}"#).unwrap();
    assert_eq!(english["rows"][0], json!({ "text": "that X is?", "url": "https://en.wikipedia.org/wiki/X" }));
  }

  #[test]
  fn quotes_with_a_missing_close_and_without_a_percentage() {
    let answer = |price: f64, percent: Value, closes: Value| json!({ "chart": { "result": [{ "meta": { "regularMarketPrice": price, "regularMarketChangePercent": percent }, "indicators": { "quote": [{ "close": closes }] } }] } }).to_string();
    let kospi = quote(&answer(110.0, json!(10), json!([90, 95, 100, null])), "^KS11", 1.0).unwrap();
    assert_eq!((kospi["change"].as_f64().unwrap().round(), &kospi["closes"]), (10.0, &json!([90.0, 95.0, 100.0, 110.0])));
    let yen = quote(&answer(9.0, Value::Null, json!([8, 9])), "JPYKRW=X", 100.0).unwrap();
    assert_eq!((yen["price"].as_f64(), yen["change"].as_f64(), yen["percent"].as_f64()), (Some(900.0), Some(100.0), Some(12.5)));
    assert!(quote("", "x", 1.0).is_none());
  }

  #[test]
  fn trends_books_and_history() {
    let rows = trends("<item><title>word</title><ht:approx_traffic>500+</ht:approx_traffic><ht:news_item><ht:news_item_title>Story</ht:news_item_title><ht:news_item_url>https://p.kr/1</ht:news_item_url></ht:news_item><ht:news_item><ht:news_item_title>Second</ht:news_item_title></ht:news_item></item><item><title>plain word</title></item>", 0);
    assert_eq!((rows["rows"][0]["word"].as_str(), rows["rows"][0]["story"].as_str(), rows["rows"][0]["url"].as_str()), (Some("word"), Some("Story"), Some("https://p.kr/1")));
    assert_eq!(rows["rows"][1]["url"], "https://search.naver.com/search.naver?query=plain%20word");
    let rows = books(r#"<div class="itemUnit"><em class="ico rank">1</em><em class="img_bdr"><img data-original="https://image.yes24.com/goods/1/L"></em><a class="gd_name" href="/product/goods/1">Book</a><span class="info_auth">Kim 저</span></div>"#);
    assert_eq!(rows["rows"][0], json!({ "rank": 1, "title": "Book", "author": "Kim 저", "publisher": "", "image": "https://image.yes24.com/goods/1/M", "url": "https://www.yes24.com/product/goods/1" }));
    let page = json!({ "query": { "pages": { "1": { "title": "12월 23일", "extract": "== 사건 ==\n기원전 5년 - 더 옛일.\n619년 - 옛일.\n1947년 - 트랜지스터.\n== 탄생 ==\n1745년 - 사람." } } } });
    let years: Vec<i64> = korean_history(&page.to_string()).unwrap()["rows"].as_array().unwrap().iter().map(|row| row["year"].as_i64().unwrap()).collect();
    assert_eq!(years, [1947, 619, -5]);
    assert!(korean_history("{}").is_none() && english_history("<html>").is_none());
  }
}
