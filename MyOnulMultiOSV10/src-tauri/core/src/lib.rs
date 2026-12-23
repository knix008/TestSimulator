//! MyOnul's reader, shared by the desktop program and the web server.
//!
//! `catalog` knows the areas and sites (from `src/today/catalog.js`, which the pages use
//! too), `fetch` reads one page of a known site, `parse` and `info` make sense of it, and
//! `reader` fills a card. What comes out is JSON, ready to draw:
//!   news: { kind: "news", time, items: [headline], sites: [{ id, ok, count, error? }] }
//!   info: { kind: "info", time, data }
//! with `error` when nothing could be read.

pub mod catalog;
pub mod fetch;
pub mod info;
pub mod parse;
pub mod reader;

pub use fetch::is_web_link;
pub use reader::{keep_old, Options, Reader};
