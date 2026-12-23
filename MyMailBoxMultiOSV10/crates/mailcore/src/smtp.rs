//! An SMTP client: EHLO, STARTTLS, AUTH (PLAIN, LOGIN, XOAUTH2), 8BITMIME, SMTPUTF8, DSN.
use crate::error::{err, Error, Result};
use crate::net::{xoauth2, Conn, Login, Security, Server};
use base64::Engine;
use std::time::Duration;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

pub struct Smtp {
    conn: Conn,
    caps: Vec<String>,
}

impl Smtp {
    /// `login`: None for a server that takes mail without signing in.
    pub fn connect(server: &Server, user: &str, login: Option<&Login>) -> Result<Smtp> {
        let mut smtp = Smtp { conn: Conn::open(server, Duration::from_secs(90))?, caps: Vec::new() };
        smtp.expect(&[220])?;
        smtp.ehlo()?;
        if server.security == Security::StartTls {
            if !smtp.has("STARTTLS") {
                return err("no-starttls", &server.host);
            }
            smtp.run("STARTTLS", &[220])?;
            smtp.conn.start_tls()?;
            smtp.ehlo()?;
        }
        if let Some(login) = login {
            smtp.auth(user, login)?;
        }
        Ok(smtp)
    }

    fn has(&self, cap: &str) -> bool {
        self.caps.iter().any(|c| c == cap || c.starts_with(&format!("{cap} ")))
    }

    fn ehlo(&mut self) -> Result<()> {
        // The computer's name is nobody's business: an address literal is allowed instead.
        let text = self.run("EHLO [127.0.0.1]", &[250])?;
        self.caps = text.lines().skip(1).map(|l| l.trim().to_uppercase()).collect();
        Ok(())
    }

    fn auth(&mut self, user: &str, login: &Login) -> Result<()> {
        let result = match login {
            Login::Token(token) => {
                let r = self.run(&format!("AUTH XOAUTH2 {}", xoauth2(user, token)), &[235, 334]);
                match r {
                    Ok(text) if text.starts_with("334") => self.run("", &[235]),
                    r => r,
                }
            }
            Login::Password(password) => {
                let methods = self.caps.iter().find(|c| c.starts_with("AUTH")).cloned().unwrap_or_default();
                if methods.contains("LOGIN") && !methods.contains("PLAIN") {
                    self.run("AUTH LOGIN", &[334])
                        .and_then(|_| self.run(&B64.encode(user), &[334]))
                        .and_then(|_| self.run(&B64.encode(password), &[235]))
                } else {
                    self.run(&format!("AUTH PLAIN {}", B64.encode(format!("\0{user}\0{password}"))), &[235])
                }
            }
        };
        result.map(|_| ()).map_err(|e| if e.code == "server" { Error::new("login", e.detail) } else { e })
    }

    fn run(&mut self, command: &str, codes: &[u16]) -> Result<String> {
        if command.contains(['\r', '\n']) {
            return err("protocol", "line break in a command");
        }
        self.conn.write(format!("{command}\r\n").as_bytes())?;
        self.expect(codes)
    }

    fn expect(&mut self, codes: &[u16]) -> Result<String> {
        let mut text = String::new();
        loop {
            let line = String::from_utf8_lossy(&self.conn.read_line()?).into_owned();
            let code: u16 = line.get(..3).and_then(|c| c.parse().ok()).ok_or_else(|| Error::new("protocol", &line))?;
            let more = line.as_bytes().get(3) == Some(&b'-');
            if text.is_empty() {
                text = format!("{code} ");
            } else {
                text.push('\n');
            }
            text.push_str(line.get(4..).unwrap_or(""));
            if !more {
                return if codes.contains(&code) { Ok(text) } else { err("server", text) };
            }
        }
    }

    pub fn send(&mut self, from: &str, to: &[String], raw: &[u8], delivery_receipt: bool) -> Result<()> {
        if to.is_empty() {
            return err("no-recipient", "");
        }
        let utf8 = !from.is_ascii() || to.iter().any(|a| !a.is_ascii());
        if utf8 && !self.has("SMTPUTF8") {
            return err("smtputf8", to.join(", "));
        }
        let mut options = String::new();
        if self.has("8BITMIME") {
            options.push_str(" BODY=8BITMIME");
        }
        if utf8 {
            options.push_str(" SMTPUTF8");
        }
        self.run(&format!("MAIL FROM:<{}>{options}", clean(from)?), &[250])?;
        let notify = if delivery_receipt && self.has("DSN") { " NOTIFY=SUCCESS,FAILURE,DELAY" } else { "" };
        for address in to {
            self.run(&format!("RCPT TO:<{}>{notify}", clean(address)?), &[250, 251]).map_err(|e| if e.code == "server" { Error::new("recipient", format!("{address}: {}", e.detail)) } else { e })?;
        }
        self.run("DATA", &[354])?;
        self.conn.write(&stuff(raw))?;
        self.expect(&[250]).map(|_| ())
    }

    pub fn quit(mut self) {
        let _ = self.conn.set_read_timeout(Duration::from_secs(3));
        let _ = self.run("QUIT", &[221]);
    }
}

fn clean(address: &str) -> Result<&str> {
    if address.contains(['<', '>', '\r', '\n', ' ']) || !address.contains('@') { err("address", address) } else { Ok(address) }
}

/// CRLF line ends, dots doubled at the start of a line, and the closing dot.
fn stuff(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(raw.len() + raw.len() / 50 + 8);
    let mut start = true;
    let mut last = 0u8;
    for &b in raw {
        if start && b == b'.' {
            out.push(b'.');
        }
        if b == b'\n' && last != b'\r' {
            out.push(b'\r');
        }
        out.push(b);
        start = b == b'\n';
        last = b;
    }
    if !start {
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(b".\r\n");
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn smtp_dots_and_line_ends() {
        assert_eq!(super::stuff(b"a\n.b\r\n..c"), b"a\r\n..b\r\n...c\r\n.\r\n");
        assert!(super::clean("a@b>\r\nRCPT TO:<x@y").is_err());
    }
}
