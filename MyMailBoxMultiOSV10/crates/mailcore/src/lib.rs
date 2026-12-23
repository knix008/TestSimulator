//! MyMailBox's engine. The desktop program and the web server both run it; the page only talks to
//! `api::call` and listens to `Engine::bus`.
pub mod actions;
pub mod api;
pub mod dav;
pub mod demo;
pub mod discover;
pub mod engine;
pub mod error;
pub mod ical;
pub mod imap;
pub mod mime;
pub mod net;
pub mod oauth;
pub mod outbox;
pub mod pim;
pub mod places;
pub mod pop3;
pub mod rules;
pub mod secrets;
pub mod smtp;
pub mod store;
pub mod sync;
pub mod util;
pub mod vcard;
pub mod web;
