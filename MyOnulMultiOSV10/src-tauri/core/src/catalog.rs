//! The areas, sites, cities and markets, compiled in from the file the pages import.

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::OnceLock;

const SOURCE: &str = include_str!("../../../src/today/catalog.js");

#[derive(Debug, Deserialize)]
pub struct Area {
  pub id: String,
  pub kind: String,
}

/// How one site covers one area.
#[derive(Debug, Deserialize)]
pub struct Coverage {
  pub read: String,
  pub urls: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct Site {
  pub id: String,
  pub areas: HashMap<String, Coverage>,
}

#[derive(Debug, Deserialize)]
pub struct City {
  pub id: String,
  pub lat: f64,
  pub lon: f64,
}

#[derive(Debug, Deserialize)]
pub struct Market {
  pub symbol: String,
  #[serde(default = "one")]
  pub times: f64,
}

fn one() -> f64 {
  1.0
}

#[derive(Debug, Deserialize)]
pub struct Catalog {
  pub areas: Vec<Area>,
  pub sites: Vec<Site>,
  pub cities: Vec<City>,
  pub markets: Vec<Market>,
}

impl Catalog {
  pub fn site(&self, id: &str) -> Option<&Site> {
    self.sites.iter().find(|site| site.id == id)
  }

  pub fn is_news(&self, area: &str) -> bool {
    self.areas.iter().any(|entry| entry.id == area && entry.kind == "news")
  }

  /// The chosen city, or the first one.
  pub fn city(&self, id: &str) -> &City {
    self.cities.iter().find(|city| city.id == id).unwrap_or(&self.cities[0])
  }
}

impl Coverage {
  /// The addresses in the edition of the reader's language.
  pub fn addresses(&self, language: &str) -> Vec<String> {
    let edition = if language == "en" { "hl=en-US&gl=US&ceid=US:en" } else { "hl=ko&gl=KR&ceid=KR:ko" };
    self.urls.iter().map(|url| url.replace("{edition}", edition)).collect()
  }
}

pub fn catalog() -> &'static Catalog {
  static CATALOG: OnceLock<Catalog> = OnceLock::new();
  CATALOG.get_or_init(|| {
    let source = SOURCE.replace("\r\n", "\n");
    let (_, json) = source.split_once("\nexport default ").expect("catalog.js has a default export");
    serde_json::from_str(json.trim_end().trim_end_matches(';')).expect("catalog.js is JSON below its default export")
  })
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::fetch::{is_known_site, SITES};

  #[test]
  fn naver_and_daum_cover_the_main_areas() {
    for site in ["naver", "daum"] {
      for area in ["top", "politics", "economy", "society", "world", "culture", "tech", "entertainment"] {
        assert!(catalog().site(site).unwrap().areas.contains_key(area), "{site} {area}");
      }
    }
  }

  #[test]
  fn every_address_is_on_a_known_site_and_every_known_site_is_used() {
    let mut hosts = Vec::new();
    for site in &catalog().sites {
      for (area, coverage) in &site.areas {
        assert!(catalog().is_news(area), "{} {area}", site.id);
        for language in ["ko", "en"] {
          for url in coverage.addresses(language) {
            assert!(is_known_site(&url), "{url}");
            hosts.push(url);
          }
        }
      }
    }
    for area in ["weather", "trends", "markets", "books", "history"] {
      for language in ["ko", "en"] {
        for url in crate::info::addresses(area, language, "seoul", 0) {
          assert!(is_known_site(&url), "{url}");
          hosts.push(url);
        }
      }
    }
    for known in SITES {
      assert!(hosts.iter().any(|url| url.split('/').nth(2).is_some_and(|host| host == *known || host.ends_with(&format!(".{known}")))), "nothing reads {known}");
    }
  }
}
