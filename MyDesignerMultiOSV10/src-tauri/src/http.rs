//! HTTP for the AI assistant: the page asks a model's API through here on the desktop, so the
//! request is not a browser request (no CORS; local servers such as Ollama answer as they are).

use serde::Serialize;
use std::time::Duration;

#[derive(Serialize)]
pub struct HttpReply {
    pub status: u16,
    pub body: String,
}

/// One request: method, address, headers and a text body; the answer's status and text.
pub fn request(method: &str, url: &str, headers: &[(String, String)], body: Option<&str>, timeout_secs: u64) -> Result<HttpReply, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(format!("not an http(s) address: {url}"));
    }
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(timeout_secs.clamp(5, 600))).build();
    let mut req = agent.request(method, url);
    for (name, value) in headers {
        req = req.set(name, value);
    }
    let result = match body {
        Some(text) => req.send_string(text),
        None => req.call(),
    };
    match result {
        Ok(response) => {
            let status = response.status();
            let body = response.into_string().map_err(|error| error.to_string())?;
            Ok(HttpReply { status, body })
        }
        Err(ureq::Error::Status(status, response)) => Ok(HttpReply { status, body: response.into_string().unwrap_or_default() }),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_addresses_that_are_not_http() {
        assert!(request("GET", "file:///etc/passwd", &[], None, 5).is_err());
        assert!(request("GET", "ftp://example.com", &[], None, 5).is_err());
    }

    #[test]
    fn a_server_that_is_not_there_is_an_error_not_a_hang() {
        // Port 9 (discard) on this machine: nothing listens there.
        assert!(request("GET", "http://127.0.0.1:9/", &[], None, 5).is_err());
    }
}
