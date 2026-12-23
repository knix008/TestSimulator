//! A POP3 client (mail is copied down; it can stay on the server).
use crate::error::{err, Error, Result};
use crate::net::{xoauth2, Conn, Login, Security, Server};
use std::time::Duration;

pub struct Pop3 {
    conn: Conn,
}

impl Pop3 {
    pub fn connect(server: &Server, user: &str, login: &Login) -> Result<Pop3> {
        let mut pop = Pop3 { conn: Conn::open(server, Duration::from_secs(60))? };
        pop.ok()?;
        if server.security == Security::StartTls {
            pop.run("STLS").map_err(|e| Error::new("no-starttls", e.detail))?;
            pop.conn.start_tls()?;
        }
        let result = match login {
            Login::Token(token) => pop.run(&format!("AUTH XOAUTH2 {}", xoauth2(user, token))),
            Login::Password(password) => pop.run(&format!("USER {user}")).and_then(|_| pop.run(&format!("PASS {password}"))),
        };
        result.map_err(|e| if e.code == "server" { Error::new("login", e.detail) } else { e })?;
        Ok(pop)
    }

    fn ok(&mut self) -> Result<String> {
        let line = String::from_utf8_lossy(&self.conn.read_line()?).into_owned();
        if line.starts_with("+OK") { Ok(line) } else { err("server", line) }
    }

    fn run(&mut self, command: &str) -> Result<String> {
        if command.contains(['\r', '\n']) {
            return err("protocol", "line break in a command");
        }
        self.conn.write(format!("{command}\r\n").as_bytes())?;
        self.ok()
    }

    fn lines(&mut self) -> Result<Vec<Vec<u8>>> {
        let mut out = Vec::new();
        let mut size = 0;
        loop {
            let mut line = self.conn.read_line()?;
            if line == b"." {
                return Ok(out);
            }
            if line.starts_with(b"..") {
                line.remove(0);
            }
            size += line.len();
            if size > crate::net::MAX_LITERAL {
                return err("too-big", size);
            }
            out.push(line);
        }
    }

    /// (number, unique id) of every message on the server.
    pub fn list(&mut self) -> Result<Vec<(u32, String)>> {
        self.run("UIDL")?;
        Ok(self.lines()?.iter().filter_map(|l| {
            let text = String::from_utf8_lossy(l).into_owned();
            let (n, id) = text.split_once(' ')?;
            Some((n.parse().ok()?, id.trim().to_string()))
        }).collect())
    }

    pub fn retrieve(&mut self, number: u32) -> Result<Vec<u8>> {
        self.run(&format!("RETR {number}"))?;
        let mut out = Vec::new();
        for line in self.lines()? {
            out.extend(line);
            out.extend_from_slice(b"\r\n");
        }
        Ok(out)
    }

    pub fn delete(&mut self, number: u32) -> Result<()> {
        self.run(&format!("DELE {number}")).map(|_| ())
    }

    /// Ends the session; only now does the server really delete.
    pub fn quit(mut self) -> Result<()> {
        self.run("QUIT").map(|_| ())
    }
}
