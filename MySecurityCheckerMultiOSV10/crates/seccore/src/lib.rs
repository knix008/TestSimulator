//! MySecurityChecker's engine. The desktop program, the web server and the command line tool all call
//! it through `api::call`. Every check works without an AI model; `ai` only adds to the results.
pub mod ai;
pub mod api;
pub mod catalog;
pub mod cvss;
pub mod engine;
pub mod error;
pub mod http;
pub mod model;
pub mod report;
pub mod scan;
pub mod standards;
pub mod secrets;
pub mod store;
pub mod util;
pub mod version;
pub mod vulndb;
