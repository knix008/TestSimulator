//! Errors as "code|detail": the page has a sentence in the user's language for each code, and
//! shows the detail (what the server said) under it.
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub code: &'static str,
    pub detail: String,
}

pub type Result<T> = std::result::Result<T, Error>;

pub fn err<T>(code: &'static str, detail: impl fmt::Display) -> Result<T> {
    Err(Error::new(code, detail))
}

impl Error {
    pub fn new(code: &'static str, detail: impl fmt::Display) -> Error {
        Error { code, detail: detail.to_string() }
    }
    /// The server or the network could not be reached: worth trying again later.
    pub fn is_network(&self) -> bool {
        matches!(self.code, "connect" | "timeout" | "closed" | "dns")
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}|{}", self.code, self.detail)
    }
}

impl std::error::Error for Error {}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        use std::io::ErrorKind::*;
        let text = e.to_string();
        let code = match e.kind() {
            TimedOut | WouldBlock => "timeout",
            UnexpectedEof | ConnectionReset | ConnectionAborted | BrokenPipe | NotConnected => "closed",
            ConnectionRefused | HostUnreachable | NetworkUnreachable => "connect",
            InvalidData if text.contains("ertificate") => "certificate",
            InvalidData => "tls",
            _ => "io",
        };
        Error::new(code, text)
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::new("storage", e)
    }
}
impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        Error::new("data", e)
    }
}
