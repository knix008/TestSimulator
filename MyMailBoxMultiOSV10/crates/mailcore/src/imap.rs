//! An IMAP4rev1 client: just what a mail program needs, with the extensions IDLE, MOVE, UIDPLUS,
//! SPECIAL-USE and LITERAL+ when the server has them.
use crate::error::{err, Error, Result};
use crate::net::{xoauth2, Conn, Login, Security, Server};
use std::collections::HashSet;
use std::time::{Duration, Instant};

/// A piece of a server answer.
#[derive(Debug, Clone, PartialEq)]
pub enum Val {
    Atom(String),
    Str(Vec<u8>),
    List(Vec<Val>),
    Nil,
}
impl Val {
    pub fn text(&self) -> String {
        match self {
            Val::Atom(s) => s.clone(),
            Val::Str(b) => String::from_utf8_lossy(b).into_owned(),
            _ => String::new(),
        }
    }
    fn list(&self) -> &[Val] {
        if let Val::List(l) = self { l } else { &[] }
    }
}

/// Splits one complete answer (its literals included, as `{n}` + CRLF + bytes) into values.
pub fn parse(input: &[u8]) -> Vec<Val> {
    let mut at = 0;
    values(input, &mut at, 0)
}

fn values(b: &[u8], at: &mut usize, depth: usize) -> Vec<Val> {
    let mut out = Vec::new();
    while *at < b.len() {
        match b[*at] {
            b' ' | b'\r' | b'\n' => *at += 1,
            b')' => {
                *at += 1;
                if depth > 0 {
                    return out;
                }
            }
            b'(' => {
                *at += 1;
                if depth > 60 {
                    return out;
                }
                out.push(Val::List(values(b, at, depth + 1)));
            }
            b'"' => {
                *at += 1;
                let mut s = Vec::new();
                while *at < b.len() && b[*at] != b'"' {
                    if b[*at] == b'\\' && *at + 1 < b.len() {
                        *at += 1;
                    }
                    s.push(b[*at]);
                    *at += 1;
                }
                *at += 1;
                out.push(Val::Str(s));
            }
            b'{' => {
                let end = b[*at..].iter().position(|&c| c == b'}').map(|i| *at + i).unwrap_or(b.len());
                let n: usize = String::from_utf8_lossy(&b[(*at + 1).min(end)..end]).trim_end_matches('+').parse().unwrap_or(0);
                let from = (end + 3).min(b.len());
                let to = from.saturating_add(n).min(b.len());
                out.push(Val::Str(b[from..to].to_vec()));
                *at = to;
            }
            _ => {
                let from = *at;
                let mut square = 0;
                while *at < b.len() {
                    match b[*at] {
                        b'[' => square += 1,
                        b']' => square -= 1,
                        b' ' | b'(' | b')' | b'\r' | b'\n' if square <= 0 => break,
                        _ => {}
                    }
                    *at += 1;
                }
                let s = String::from_utf8_lossy(&b[from..*at]).into_owned();
                out.push(if s.eq_ignore_ascii_case("NIL") { Val::Nil } else { Val::Atom(s) });
            }
        }
    }
    out
}

#[derive(Debug, Clone, Default)]
pub struct RemoteFolder {
    pub path: String,
    /// The path as shown (decoded from modified UTF-7).
    pub name: String,
    pub delim: String,
    pub role: String,
    pub selectable: bool,
}

#[derive(Debug, Clone, Default)]
pub struct Selected {
    pub exists: u32,
    pub uid_validity: u32,
    pub uid_next: u32,
}

#[derive(Debug, Clone, Default)]
pub struct Fetched {
    pub uid: u32,
    pub flags: Vec<String>,
    pub size: u64,
    pub internal_date: i64,
    pub body: Option<Vec<u8>>,
}
impl Fetched {
    pub fn has(&self, flag: &str) -> bool {
        self.flags.iter().any(|f| f.eq_ignore_ascii_case(flag))
    }
}

pub struct Imap {
    conn: Conn,
    tag: u32,
    caps: HashSet<String>,
    selected: Option<String>,
    pub greeting: String,
}

const TIMEOUT: Duration = Duration::from_secs(60);

impl Imap {
    pub fn connect(server: &Server, user: &str, login: &Login) -> Result<Imap> {
        let mut conn = Conn::open(server, TIMEOUT)?;
        let greeting = String::from_utf8_lossy(&conn.read_line()?).into_owned();
        if greeting.starts_with("* BYE") {
            return err("refused", greeting);
        }
        let mut imap = Imap { conn, tag: 0, caps: HashSet::new(), selected: None, greeting };
        imap.capability()?;
        if server.security == Security::StartTls {
            if !imap.has("STARTTLS") {
                return err("no-starttls", &server.host);
            }
            imap.run("STARTTLS")?;
            imap.conn.start_tls()?;
            imap.capability()?;
        }
        imap.login(user, login)?;
        imap.capability()?;
        // Some servers (163.com, naver…) want to know who is calling before they open a folder.
        if imap.has("ID") {
            let _ = imap.run("ID (\"name\" \"MyMailBox\" \"version\" \"1.0\")");
        }
        Ok(imap)
    }

    fn login(&mut self, user: &str, login: &Login) -> Result<()> {
        let result = match login {
            Login::Token(token) => {
                let line = xoauth2(user, token);
                self.run(&format!("AUTHENTICATE XOAUTH2 {line}"))
            }
            Login::Password(password) => {
                if self.has("LOGINDISABLED") {
                    return err("login-disabled", "");
                }
                if user.is_ascii() && password.is_ascii() {
                    self.run(&format!("LOGIN {} {}", quote(user), quote(password)))
                } else {
                    use base64::Engine;
                    let line = base64::engine::general_purpose::STANDARD.encode(format!("\0{user}\0{password}"));
                    self.auth_plain(&line)
                }
            }
        };
        result.map(|_| ()).map_err(|e| if e.code == "server" { Error::new("login", e.detail) } else { e })
    }

    fn auth_plain(&mut self, line: &str) -> Result<Vec<Vec<u8>>> {
        let tag = self.send("AUTHENTICATE PLAIN")?;
        let first = self.answer()?;
        if first.starts_with(b"+") {
            self.conn.write(format!("{line}\r\n").as_bytes())?;
            return self.collect(&tag);
        }
        err("server", String::from_utf8_lossy(&first))
    }

    fn capability(&mut self) -> Result<()> {
        self.caps.clear();
        for line in self.run("CAPABILITY")? {
            let text = String::from_utf8_lossy(&line).to_uppercase();
            if let Some(rest) = text.strip_prefix("* CAPABILITY ") {
                self.caps.extend(rest.split_whitespace().map(String::from));
            }
        }
        Ok(())
    }

    pub fn has(&self, cap: &str) -> bool {
        self.caps.contains(cap)
    }

    fn send(&mut self, command: &str) -> Result<String> {
        if command.contains(['\r', '\n']) {
            return err("protocol", "line break in a command");
        }
        self.tag += 1;
        let tag = format!("a{}", self.tag);
        self.conn.write(format!("{tag} {command}\r\n").as_bytes())?;
        Ok(tag)
    }

    /// One whole answer: a line and the literals it announces.
    fn answer(&mut self) -> Result<Vec<u8>> {
        let mut out = self.conn.read_line()?;
        while let Some(n) = literal_size(&out) {
            out.extend_from_slice(b"\r\n");
            out.extend(self.conn.read_exact(n)?);
            out.extend(self.conn.read_line()?);
            if out.len() > crate::net::MAX_LITERAL {
                return err("too-big", out.len());
            }
        }
        Ok(out)
    }

    fn collect(&mut self, tag: &str) -> Result<Vec<Vec<u8>>> {
        let mut lines = Vec::new();
        self.collect_each(tag, |line| lines.push(line))?;
        Ok(lines)
    }

    fn collect_each(&mut self, tag: &str, mut each: impl FnMut(Vec<u8>)) -> Result<()> {
        let prefix = format!("{tag} ");
        loop {
            let line = self.answer()?;
            if let Some(rest) = line.strip_prefix(prefix.as_bytes()) {
                let text = String::from_utf8_lossy(rest).into_owned();
                let ok = text.get(..2).is_some_and(|s| s.eq_ignore_ascii_case("OK"));
                each(line);
                return if ok { Ok(()) } else { err("server", text) };
            }
            if line.starts_with(b"+") {
                // The server asks for more than it was given (a failed XOAUTH2 explains itself this way).
                self.conn.write(b"\r\n")?;
                continue;
            }
            if line.starts_with(b"* BYE") && self.tag > 0 {
                each(line);
                continue;
            }
            each(line);
        }
    }

    pub fn run(&mut self, command: &str) -> Result<Vec<Vec<u8>>> {
        let tag = self.send(command)?;
        self.collect(&tag)
    }

    pub fn noop(&mut self) -> Result<()> {
        self.run("NOOP").map(|_| ())
    }

    pub fn folders(&mut self) -> Result<Vec<RemoteFolder>> {
        let mut out: Vec<RemoteFolder> = Vec::new();
        let command = if self.has("SPECIAL-USE") && self.has("LIST-EXTENDED") { "LIST \"\" \"*\" RETURN (SPECIAL-USE)" } else { "LIST \"\" \"*\"" };
        for line in self.run(command)? {
            let v = parse(&line);
            if v.len() < 5 || !matches!(v[1].text().to_uppercase().as_str(), "LIST" | "LSUB" | "XLIST") {
                continue;
            }
            let flags: Vec<String> = v[2].list().iter().map(|f| f.text().to_lowercase()).collect();
            let path = v[4].text();
            let delim = v[3].text();
            let name = utf7_decode(&path);
            let role = role_of(&flags, &name, &delim);
            out.push(RemoteFolder { selectable: !flags.iter().any(|f| f == "\\noselect" || f == "\\nonexistent"), path, name, delim, role });
        }
        // One folder a role: what the server marks wins over what the name suggests.
        let mut taken = HashSet::new();
        for f in &mut out {
            if !f.role.is_empty() && f.role.starts_with('!') {
                f.role.remove(0);
                taken.insert(f.role.clone());
            }
        }
        let mut guessed = HashSet::new();
        for f in &mut out {
            if let Some(role) = f.role.strip_prefix('?').map(String::from) {
                f.role = if taken.contains(&role) || !guessed.insert(role.clone()) { String::new() } else { role };
            }
        }
        Ok(out)
    }

    pub fn select(&mut self, path: &str) -> Result<Selected> {
        self.selected = None;
        let mut s = Selected::default();
        for line in self.run(&format!("SELECT {}", quote(path)))? {
            let text = String::from_utf8_lossy(&line).into_owned();
            let upper = text.to_uppercase();
            let number = |key: &str| upper.find(key).and_then(|i| upper[i + key.len()..].split(|c: char| !c.is_ascii_digit()).next().and_then(|n| n.parse().ok()));
            if let Some(n) = number("[UIDVALIDITY ") {
                s.uid_validity = n;
            }
            if let Some(n) = number("[UIDNEXT ") {
                s.uid_next = n;
            }
            if upper.ends_with(" EXISTS") {
                s.exists = text[2..].split(' ').next().and_then(|n| n.parse().ok()).unwrap_or(0);
            }
        }
        self.selected = Some(path.to_string());
        Ok(s)
    }

    pub fn ensure(&mut self, path: &str) -> Result<()> {
        if self.selected.as_deref() == Some(path) { Ok(()) } else { self.select(path).map(|_| ()) }
    }

    pub fn search(&mut self, criteria: &str) -> Result<Vec<u32>> {
        let mut out = Vec::new();
        for line in self.run(&format!("UID SEARCH {criteria}"))? {
            let text = String::from_utf8_lossy(&line).into_owned();
            if let Some(rest) = text.strip_prefix("* SEARCH") {
                out.extend(rest.split_whitespace().filter_map(|n| n.parse::<u32>().ok()));
            }
        }
        out.sort_unstable();
        Ok(out)
    }

    /// UID FETCH; `each` gets every message as it arrives.
    pub fn fetch(&mut self, uids: &str, items: &str, mut each: impl FnMut(Fetched)) -> Result<()> {
        let tag = self.send(&format!("UID FETCH {uids} ({items})"))?;
        self.collect_each(&tag, |line| {
            if let Some(f) = fetched(&line) {
                each(f);
            }
        })
    }

    pub fn store(&mut self, uids: &[u32], add: bool, flags: &str) -> Result<()> {
        if uids.is_empty() {
            return Ok(());
        }
        self.run(&format!("UID STORE {} {}FLAGS.SILENT ({flags})", uid_set(uids), if add { '+' } else { '-' })).map(|_| ())
    }

    /// Moves messages; answers their new UIDs when the server says them (UIDPLUS).
    pub fn mv(&mut self, uids: &[u32], to: &str) -> Result<Vec<(u32, u32)>> {
        if uids.is_empty() {
            return Ok(Vec::new());
        }
        let set = uid_set(uids);
        if self.has("MOVE") {
            let lines = self.run(&format!("UID MOVE {set} {}", quote(to)))?;
            return Ok(copyuid(&lines));
        }
        let pairs = self.copy(uids, to)?;
        self.expunge(uids)?;
        Ok(pairs)
    }

    pub fn copy(&mut self, uids: &[u32], to: &str) -> Result<Vec<(u32, u32)>> {
        let lines = self.run(&format!("UID COPY {} {}", uid_set(uids), quote(to)))?;
        Ok(copyuid(&lines))
    }

    pub fn expunge(&mut self, uids: &[u32]) -> Result<()> {
        if uids.is_empty() {
            return Ok(());
        }
        self.store(uids, true, "\\Deleted")?;
        if self.has("UIDPLUS") {
            self.run(&format!("UID EXPUNGE {}", uid_set(uids))).map(|_| ())
        } else {
            self.run("EXPUNGE").map(|_| ())
        }
    }

    /// Puts a message into a folder; its UID when the server says it.
    pub fn append(&mut self, path: &str, flags: &str, raw: &[u8]) -> Result<Option<u32>> {
        let tag = self.send(&format!("APPEND {} ({flags}) {{{}}}", quote(path), raw.len()))?;
        let first = self.answer()?;
        if !first.starts_with(b"+") {
            return err("server", String::from_utf8_lossy(&first));
        }
        self.conn.write(raw)?;
        self.conn.write(b"\r\n")?;
        for line in self.collect(&tag)? {
            let text = String::from_utf8_lossy(&line).to_uppercase();
            if let Some(i) = text.find("[APPENDUID ") {
                return Ok(text[i + 11..].split(']').next().and_then(|s| s.split(' ').nth(1)).and_then(|n| n.parse().ok()));
            }
        }
        Ok(None)
    }

    pub fn create(&mut self, path: &str) -> Result<()> {
        self.run(&format!("CREATE {}", quote(path)))?;
        let _ = self.run(&format!("SUBSCRIBE {}", quote(path)));
        Ok(())
    }
    pub fn rename(&mut self, from: &str, to: &str) -> Result<()> {
        self.selected = None;
        self.run(&format!("RENAME {} {}", quote(from), quote(to))).map(|_| ())
    }
    pub fn delete(&mut self, path: &str) -> Result<()> {
        self.selected = None;
        self.run(&format!("DELETE {}", quote(path))).map(|_| ())
    }

    /// Waits for news in the selected folder until `until`, or until `wake` says there is work to do.
    /// True: something changed on the server.
    pub fn idle(&mut self, until: Instant, wake: impl Fn() -> bool) -> Result<bool> {
        let tag = self.send("IDLE")?;
        let first = self.answer()?;
        if !first.starts_with(b"+") {
            return err("server", String::from_utf8_lossy(&first));
        }
        self.conn.set_read_timeout(Duration::from_millis(400))?;
        let mut news = false;
        let mut failed = None;
        while !news && Instant::now() < until && !wake() {
            match self.conn.read_line() {
                Ok(line) => {
                    let text = String::from_utf8_lossy(&line).to_uppercase();
                    news = text.contains(" EXISTS") || text.contains(" EXPUNGE") || text.contains(" FETCH ");
                    if text.starts_with("* BYE") {
                        failed = Some(Error::new("closed", text));
                        break;
                    }
                }
                Err(e) if e.code == "timeout" => {}
                Err(e) => {
                    failed = Some(e);
                    break;
                }
            }
        }
        self.conn.set_read_timeout(TIMEOUT)?;
        if let Some(e) = failed {
            return Err(e);
        }
        self.conn.write(b"DONE\r\n")?;
        self.collect(&tag)?;
        Ok(news)
    }

    pub fn logout(&mut self) {
        let _ = self.conn.set_read_timeout(Duration::from_secs(3));
        let _ = self.run("LOGOUT");
    }
}

/// The size of the literal a line ends with: `… {123}`.
fn literal_size(line: &[u8]) -> Option<usize> {
    if line.last() != Some(&b'}') {
        return None;
    }
    let open = line.iter().rposition(|&b| b == b'{')?;
    std::str::from_utf8(&line[open + 1..line.len() - 1]).ok()?.trim_end_matches('+').parse().ok()
}

fn fetched(line: &[u8]) -> Option<Fetched> {
    let v = parse(line);
    if v.len() < 4 || !v[2].text().eq_ignore_ascii_case("FETCH") {
        return None;
    }
    let mut out = Fetched::default();
    for pair in v[3].list().chunks(2) {
        let [key, value] = pair else { continue };
        let key = key.text().to_uppercase();
        match key.as_str() {
            "UID" => out.uid = value.text().parse().ok()?,
            "FLAGS" => out.flags = value.list().iter().map(Val::text).collect(),
            "RFC822.SIZE" => out.size = value.text().parse().unwrap_or(0),
            "INTERNALDATE" => out.internal_date = chrono::DateTime::parse_from_str(value.text().trim(), "%d-%b-%Y %H:%M:%S %z").map(|d| d.timestamp_millis()).unwrap_or(0),
            k if k.starts_with("BODY[") || k.starts_with("RFC822") => {
                if let Val::Str(b) = value {
                    out.body = Some(b.clone());
                }
            }
            _ => {}
        }
    }
    (out.uid > 0).then_some(out)
}

fn copyuid(lines: &[Vec<u8>]) -> Vec<(u32, u32)> {
    for line in lines {
        let text = String::from_utf8_lossy(line).to_uppercase();
        if let Some(i) = text.find("[COPYUID ") {
            let body = text[i + 9..].split(']').next().unwrap_or("");
            let mut parts = body.split(' ').skip(1);
            if let (Some(a), Some(b)) = (parts.next(), parts.next()) {
                return expand(a).into_iter().zip(expand(b)).collect();
            }
        }
    }
    Vec::new()
}

fn expand(set: &str) -> Vec<u32> {
    let mut out = Vec::new();
    for part in set.split(',') {
        let mut ends = part.split(':').filter_map(|n| n.parse::<u32>().ok());
        if let Some(a) = ends.next() {
            let b = ends.next().unwrap_or(a);
            if a.abs_diff(b) < 1_000_000 {
                if a <= b { out.extend(a..=b) } else { out.extend((b..=a).rev()) }
            }
        }
    }
    out
}

/// 1,2,3,7 → "1:3,7".
pub fn uid_set(uids: &[u32]) -> String {
    let mut sorted = uids.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    let mut out = String::new();
    let mut i = 0;
    while i < sorted.len() {
        let mut j = i;
        while j + 1 < sorted.len() && sorted[j + 1] == sorted[j] + 1 {
            j += 1;
        }
        if !out.is_empty() {
            out.push(',');
        }
        if i == j { out.push_str(&sorted[i].to_string()) } else { out.push_str(&format!("{}:{}", sorted[i], sorted[j])) }
        i = j + 1;
    }
    out
}

fn quote(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

/// The role of a folder: "!role" when the server marks it, "?role" when only its name suggests it.
fn role_of(flags: &[String], name: &str, delim: &str) -> String {
    if name.eq_ignore_ascii_case("INBOX") {
        return "!inbox".into();
    }
    for f in flags {
        let role = match f.as_str() {
            "\\sent" => "sent",
            "\\drafts" => "drafts",
            "\\trash" => "trash",
            "\\junk" | "\\spam" => "junk",
            "\\archive" => "archive",
            "\\all" | "\\allmail" => "all",
            "\\inbox" => "inbox",
            _ => continue,
        };
        return format!("!{role}");
    }
    let last = if delim.is_empty() { name } else { name.rsplit(delim).next().unwrap_or(name) };
    let role = match last.to_lowercase().as_str() {
        "sent" | "sent items" | "sent messages" | "sent mail" | "보낸 편지함" | "보낸편지함" | "보낸메일함" | "보낸 메일함" | "送信済み" => "sent",
        "drafts" | "draft" | "임시 보관함" | "임시보관함" | "下書き" => "drafts",
        "trash" | "deleted items" | "deleted messages" | "deleted" | "bin" | "휴지통" | "지운 편지함" | "지운편지함" | "ゴミ箱" => "trash",
        "junk" | "spam" | "junk e-mail" | "junk email" | "bulk mail" | "스팸메일함" | "스팸 메일함" | "스팸함" | "정크 메일" | "迷惑メール" => "junk",
        "archive" | "archives" | "보관함" | "보관" => "archive",
        _ => return String::new(),
    };
    format!("?{role}")
}

/// Folder names travel in "modified UTF-7" (RFC 3501, 5.1.3).
pub fn utf7_decode(s: &str) -> String {
    use base64::Engine;
    let engine = base64::engine::GeneralPurpose::new(&base64::alphabet::IMAP_MUTF7, base64::engine::general_purpose::NO_PAD.with_decode_allow_trailing_bits(true));
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i + 1..];
        let Some(end) = rest.find('-') else {
            out.push('&');
            break;
        };
        if end == 0 {
            out.push('&');
        } else {
            match engine.decode(&rest[..end]) {
                Ok(bytes) => {
                    let units: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
                    out.push_str(&String::from_utf16_lossy(&units));
                }
                Err(_) => {
                    out.push('&');
                    out.push_str(&rest[..=end]);
                }
            }
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

pub fn utf7_encode(s: &str) -> String {
    use base64::Engine;
    let engine = base64::engine::GeneralPurpose::new(&base64::alphabet::IMAP_MUTF7, base64::engine::general_purpose::NO_PAD);
    let mut out = String::new();
    let mut wide: Vec<u8> = Vec::new();
    let flush = |wide: &mut Vec<u8>, out: &mut String| {
        if !wide.is_empty() {
            out.push('&');
            out.push_str(&engine.encode(&*wide));
            out.push('-');
            wide.clear();
        }
    };
    for c in s.chars() {
        if (' '..='~').contains(&c) {
            flush(&mut wide, &mut out);
            out.push(c);
            if c == '&' {
                out.push('-');
            }
        } else {
            let mut units = [0u16; 2];
            for u in c.encode_utf16(&mut units) {
                wide.extend(u.to_be_bytes());
            }
        }
    }
    flush(&mut wide, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imap_parses_literals_quotes_and_lists() {
        let v = parse(b"* 1 FETCH (UID 7 FLAGS (\\Seen $x) BODY[HEADER.FIELDS (SUBJECT)] {5}\r\na)b\"c X \"q\\\"z\" Y NIL)");
        let l = v[3].list();
        assert_eq!(l[1].text(), "7");
        assert_eq!(l[3].list().len(), 2);
        assert_eq!(l[5], Val::Str(b"a)b\"c".to_vec()));
        assert_eq!(l[7].text(), "q\"z");
        assert_eq!(l[9], Val::Nil);
    }

    #[test]
    fn imap_folder_names_round_trip_in_modified_utf7() {
        for s in ["INBOX", "보낸 편지함", "A&B", "旅行/2026 & 📬", "~peter/mail/台北/日本語"] {
            assert_eq!(utf7_decode(&utf7_encode(s)), s);
        }
        assert_eq!(utf7_decode("~peter/mail/&U,BTFw-/&ZeVnLIqe-"), "~peter/mail/台北/日本語");
    }

    #[test]
    fn imap_uid_sets_are_compact_and_expand_again() {
        assert_eq!(uid_set(&[7, 1, 2, 3, 3]), "1:3,7");
        assert_eq!(expand("1:3,7"), vec![1, 2, 3, 7]);
        assert_eq!(copyuid(&[b"* OK [COPYUID 9 1:2,5 11:13] done".to_vec()]), vec![(1, 11), (2, 12), (5, 13)]);
    }

    #[test]
    fn imap_broken_answers_do_not_panic() {
        for s in [&b"* 1 FETCH (UID"[..], b"{99999}", b"\"open", b"((((", b"* 1 FETCH (UID x)", b"{", b"]]]", b"* 2 FETCH (BODY[] {3}\r\nab"] {
            let _ = parse(s);
            let _ = fetched(s);
        }
    }
}
