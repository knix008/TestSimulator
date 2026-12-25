//! Inside a database, with an account its owner gives: accounts, rights and settings, asked with
//! questions that only read. No row of a user's table is ever read; personal data is judged by the
//! names of columns alone. The questions are in rules/db-questions.txt.
use super::Job;
use crate::error::{err, Error, Result};
use crate::http::crypto;
use crate::model::{Finding, Severity};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::net::ToSocketAddrs;
use std::sync::Arc;
use std::time::Duration;

const WAIT: Duration = Duration::from_secs(15);

/// (engine, rule, question)
fn questions() -> impl Iterator<Item = (&'static str, &'static str, &'static str)> {
    include_str!("../../rules/db-questions.txt").lines().filter(|l| !l.is_empty() && !l.starts_with('#')).filter_map(|l| {
        let mut p = l.splitn(3, " :: ");
        Some((p.next()?.trim(), p.next()?.trim(), p.next()?.trim()))
    })
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Address {
    pub engine: &'static str,
    pub user: String,
    pub host: String,
    pub port: u16,
    pub database: String,
    /// rediss:// asks for TLS by its name.
    pub tls: bool,
}
impl Address {
    pub fn parse(text: &str) -> Result<Address> {
        let bad = || Error::new("address", text);
        let (scheme, rest) = text.trim().split_once("://").ok_or_else(bad)?;
        let (engine, port) = match scheme.to_ascii_lowercase().as_str() {
            "postgres" | "postgresql" => ("postgres", 5432),
            "mysql" | "mariadb" => ("mysql", 3306),
            "mssql" | "sqlserver" => ("mssql", 1433),
            "oracle" => ("oracle", 1521),
            "redis" | "rediss" => ("redis", 6379),
            _ => return Err(bad()),
        };
        let rest = rest.split(['?', '#']).next().unwrap_or("");
        let (place, database) = rest.split_once('/').unwrap_or((rest, ""));
        let (user, place) = place.rsplit_once('@').unwrap_or(("", place));
        // A password in an address ends up in lists, reports and logs.
        if user.contains(':') { return err("password-in-address", "") }
        let (host, port) = if let Some(v6) = place.strip_prefix('[') {
            let (h, p) = v6.split_once(']').ok_or_else(bad)?;
            (h, p.strip_prefix(':').map_or(Ok(port), |p| p.parse().map_err(|_| bad()))?)
        } else {
            match place.split_once(':') { Some((h, p)) => (h, p.parse().map_err(|_| bad())?), None => (place, port) }
        };
        let fine = |t: &str, more: &str| t.chars().all(|c| c.is_alphanumeric() || more.contains(c));
        if host.is_empty() || !fine(host, ".-:_") || !fine(database, "._-$#") || user.chars().any(char::is_control) { return Err(bad()) }
        Ok(Address { engine, user: crate::util::unescape(user), host: host.into(), port, database: database.into(), tls: scheme.eq_ignore_ascii_case("rediss") })
    }
    pub fn place(&self) -> String {
        format!("{}:{}", if self.host.contains(':') { format!("[{}]", self.host) } else { self.host.clone() }, self.port)
    }
}

/// How the certificate of the server is judged.
pub struct Trust {
    pub any: bool,
    /// The certificate authority of a company, as a PEM file.
    pub own: String,
}

type Ask<'a> = Box<dyn FnMut(&str) -> std::result::Result<Vec<String>, String> + 'a>;
struct Open<'a> {
    ask: Ask<'a>,
    /// mysql8, mariadb: questions for this one only.
    dialect: &'static str,
    /// Name and version, as programs are called.
    program: (&'static str, String),
    encrypted: bool,
}

pub fn scan(job: &Job) -> Result<()> {
    let at = Address::parse(&job.target.address)?;
    let password = job.secret("password").or_else(|| std::env::var("SECCHECK_PASSWORD").ok()).unwrap_or_default();
    let trust = Trust { any: job.target.flag("anyCertificate", false), own: job.target.text("caFile").into() };
    // The drivers take the crypto of the whole program; a second time this changes nothing.
    let _ = (*crypto()).clone().install_default();
    // Without encryption the password and the answers could be read on the way.
    let plain = super::network::private(&at.host);
    job.step("connect", 0, 1);
    if at.engine == "redis" { return redis(job, &at, &password, &trust, plain) }
    let mut open = match at.engine {
        "postgres" => postgres(&at, &password, &trust, plain),
        "mysql" => mysql(&at, &password, &trust, plain),
        "mssql" => mssql(&at, &password, &trust),
        _ => oracle(&at, &password),
    }?;
    job.asset("database", open.program.0, &open.program.1, at.place(), if open.encrypted { "TLS" } else { "" });
    let list: Vec<_> = questions().filter(|q| q.0 == at.engine || q.0 == open.dialect).collect();
    let (found, looked, failed) = judge(&at.place(), &list, &mut open.ask, |n| { job.step("questions", n, list.len()); job.check() })?;
    if !failed.is_empty() { job.note("db-rights", failed.into_iter().collect::<Vec<_>>().join("\n")) }
    job.add_all(found);
    looked.iter().for_each(|r| job.looked(r));
    drop(open.ask);
    job.look_up_software(&[(open.program.0.into(), open.program.1, at.place())], "vuln.service")
}

type Judged = (Vec<Finding>, BTreeSet<&'static str>, BTreeSet<String>);
/// Asks everything. A rule counts as looked at only when none of its questions failed.
fn judge(place: &str, list: &[(&str, &'static str, &str)], ask: &mut Ask, mut turn: impl FnMut(usize) -> Result<()>) -> Result<Judged> {
    let mut rows: BTreeMap<&'static str, BTreeSet<String>> = BTreeMap::new();
    let mut failed = BTreeSet::new();
    let mut unknown = BTreeSet::new();
    for (n, (_, rule, question)) in list.iter().enumerate() {
        turn(n)?;
        match ask(question) {
            Ok(l) => rows.entry(rule).or_default().extend(l.into_iter().map(|r| r.trim().to_string()).filter(|r| !r.is_empty())),
            Err(e) => {
                unknown.insert(*rule);
                failed.insert(format!("{rule}: {}", crate::util::clip(e.lines().next().unwrap_or(""), 160)));
            }
        }
    }
    let looked: BTreeSet<&'static str> = rows.keys().copied().filter(|r| !unknown.contains(r)).collect();
    let found = rows.into_iter().filter(|(_, l)| !l.is_empty()).map(|(rule, l)| {
        let shown = l.iter().take(8).cloned().collect::<Vec<_>>().join(", ");
        let shown = if l.len() > 8 { format!("{shown} … ({})", l.len()) } else { shown };
        Finding::of(rule, place).param("list", shown).evidence(l.into_iter().take(60).collect::<Vec<_>>().join("\n")).confidence(crate::model::Confidence::High)
    }).collect();
    Ok((found, looked, failed))
}

fn refused(at: &Address, e: impl std::fmt::Display) -> Error {
    let text = e.to_string();
    let l = text.to_lowercase();
    let has = |w: &[&str]| w.iter().any(|w| l.contains(w));
    let code = if has(&["unknown database", "cannot open database"]) || (l.contains("database \"") && l.contains("does not exist")) { "db-unknown" }
        else if has(&["certificate", "unknownissuer", "notvalidforname"]) { "certificate" }
        else if has(&["password", "access denied", "login failed", "authentication", "ora-01017", "ora-28000", "wrongpass", "noauth", "no pg_hba"]) { "refused" }
        else if has(&["timed out", "timeout"]) { "timeout" }
        else { "connect" };
    Error::new(code, format!("{}: {text}", at.place()))
}
fn first_address(at: &Address) -> Result<std::net::SocketAddr> {
    (at.host.as_str(), at.port).to_socket_addrs().ok().and_then(|mut l| l.next()).ok_or_else(|| Error::new("dns", &at.host))
}
fn pem(file: &str) -> Result<Vec<rustls::pki_types::CertificateDer<'static>>> {
    use rustls::pki_types::pem::PemObject;
    let l: Vec<_> = rustls::pki_types::CertificateDer::pem_file_iter(file).map_err(|e| Error::new("certificate", format!("{file}: {e}")))?.flatten().collect();
    if l.is_empty() { err("certificate", file) } else { Ok(l) }
}
fn tls(trust: &Trust) -> Result<rustls::ClientConfig> {
    let bad = |e: rustls::Error| Error::new("certificate", e);
    let b = rustls::ClientConfig::builder_with_provider(crypto()).with_safe_default_protocol_versions().map_err(bad)?;
    if trust.any { return Ok(b.dangerous().with_custom_certificate_verifier(Arc::new(super::tls::Look::default())).with_no_client_auth()) }
    if !trust.own.is_empty() {
        let mut roots = rustls::RootCertStore::empty();
        roots.add_parsable_certificates(pem(&trust.own)?);
        return Ok(b.with_root_certificates(roots).with_no_client_auth());
    }
    let v = rustls_platform_verifier::Verifier::new(crypto()).map_err(bad)?;
    Ok(b.dangerous().with_custom_certificate_verifier(Arc::new(v)).with_no_client_auth())
}

pub(crate) fn postgres_said(e: ::postgres::Error) -> String {
    e.as_db_error().map(|d| d.message().to_string()).unwrap_or_else(|| std::error::Error::source(&e).map(|s| format!("{e}: {s}")).unwrap_or_else(|| e.to_string()))
}
/// A session, and whether it is encrypted. `options` are settings of the session.
pub(crate) fn postgres_client(at: &Address, password: &str, trust: &Trust, plain: bool, options: &str) -> Result<(::postgres::Client, bool)> {
    use ::postgres::config::SslMode;
    let mut c = ::postgres::Config::new();
    c.host(&at.host).port(at.port).user(if at.user.is_empty() { "postgres" } else { &at.user }).dbname(if at.database.is_empty() { "postgres" } else { &at.database });
    c.password(password).connect_timeout(WAIT).application_name("MySecurityChecker").options(options).ssl_mode(SslMode::Require);
    let said = postgres_said;
    let mut encrypted = true;
    let client = match c.connect(tokio_postgres_rustls::MakeRustlsConnect::new(tls(trust)?)) {
        Ok(c) => c,
        Err(e) => {
            let e = said(e);
            if !e.contains("does not support TLS") { return Err(refused(at, e)) }
            if !plain { return err("needs-tls", at.place()) }
            encrypted = false;
            c.ssl_mode(SslMode::Disable).connect(::postgres::NoTls).map_err(|e| refused(at, said(e)))?
        }
    };
    Ok((client, encrypted))
}
fn postgres<'a>(at: &Address, password: &str, trust: &Trust, plain: bool) -> Result<Open<'a>> {
    let (mut client, encrypted) = postgres_client(at, password, trust, plain, "-c default_transaction_read_only=on -c statement_timeout=20000 -c lock_timeout=3000")?;
    let mut ask = move |q: &str| -> std::result::Result<Vec<String>, String> {
        Ok(client.simple_query(q).map_err(postgres_said)?.into_iter().filter_map(|m| match m { ::postgres::SimpleQueryMessage::Row(r) => Some(r.get(0).unwrap_or("").to_string()), _ => None }).collect())
    };
    let version = ask("show server_version").unwrap_or_default().pop().unwrap_or_default();
    Ok(Open { ask: Box::new(ask), dialect: "", program: ("PostgreSQL", numbers(&version)), encrypted })
}

/// "17.2 (Debian 17.2-1)" → "17.2".
fn numbers(text: &str) -> String {
    text.trim().chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect::<String>().trim_matches('.').into()
}

pub(crate) fn mysql_conn(at: &Address, password: &str, trust: &Trust, plain: bool) -> Result<(::mysql::Conn, bool)> {
    use ::mysql::{Conn, OptsBuilder, SslOpts};
    let base = OptsBuilder::new().ip_or_hostname(Some(&at.host)).tcp_port(at.port).user(Some(if at.user.is_empty() { "root" } else { &at.user })).pass(Some(password)).prefer_socket(false).tcp_connect_timeout(Some(WAIT)).read_timeout(Some(Duration::from_secs(30))).write_timeout(Some(WAIT));
    let base = if at.database.is_empty() { base } else { base.db_name(Some(&at.database)) };
    let mut ssl = SslOpts::default().with_danger_accept_invalid_certs(trust.any).with_danger_skip_domain_validation(trust.any);
    if !trust.own.is_empty() { ssl = ssl.with_root_cert_path(Some(std::path::PathBuf::from(&trust.own))) }
    let mut encrypted = true;
    let conn = match Conn::new(base.clone().ssl_opts(ssl)) {
        Ok(c) => c,
        Err(::mysql::Error::DriverError(::mysql::DriverError::TlsNotSupported)) if plain => {
            encrypted = false;
            Conn::new(base).map_err(|e| refused(at, e))?
        }
        Err(::mysql::Error::DriverError(::mysql::DriverError::TlsNotSupported)) => return err("needs-tls", at.place()),
        Err(e) => return Err(refused(at, e)),
    };
    Ok((conn, encrypted))
}
fn mysql<'a>(at: &Address, password: &str, trust: &Trust, plain: bool) -> Result<Open<'a>> {
    use ::mysql::prelude::Queryable;
    use ::mysql::Value;
    let (mut conn, encrypted) = mysql_conn(at, password, trust, plain)?;
    let mut ask = move |q: &str| -> std::result::Result<Vec<String>, String> {
        let l: Vec<::mysql::Row> = conn.query(q).map_err(|e| e.to_string())?;
        Ok(l.into_iter().map(|r| match r.as_ref(0) { Some(Value::Bytes(b)) => String::from_utf8_lossy(b).into_owned(), Some(Value::NULL) | None => String::new(), Some(v) => v.as_sql(true).trim_matches('\'').to_string() }).collect())
    };
    let version = ask("select version()").unwrap_or_default().pop().unwrap_or_default();
    let maria = version.to_lowercase().contains("mariadb");
    let _ = ask("set session transaction read only");
    let _ = ask(if maria { "set session max_statement_time = 20" } else { "set session max_execution_time = 20000" });
    // Old MariaDB servers write "5.5.5-" before their own number.
    let version = numbers(version.strip_prefix("5.5.5-").unwrap_or(&version));
    Ok(Open { ask: Box::new(ask), dialect: if maria { "mariadb" } else { "mysql8" }, program: (if maria { "MariaDB" } else { "MySQL" }, version), encrypted })
}

pub(crate) trait Stream: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send {}
impl<T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send> Stream for T {}

pub(crate) type Mssql = tiberius::Client<tokio_util::compat::Compat<Box<dyn Stream>>>;
pub(crate) fn mssql_client(at: &Address, password: &str, trust: &Trust, readonly: bool) -> Result<(tokio::runtime::Runtime, Mssql)> {
    use tiberius::{AuthMethod, Client, Config, EncryptionLevel};
    use tokio_util::compat::TokioAsyncWriteCompatExt;
    let mut c = Config::new();
    c.host(&at.host);
    c.port(at.port);
    c.database(if at.database.is_empty() || at.database.starts_with("LOCALDB#") { "master" } else { &at.database });
    c.application_name("MySecurityChecker");
    c.encryption(EncryptionLevel::Required);
    c.readonly(readonly);
    if trust.any { c.trust_cert() } else if !trust.own.is_empty() { c.trust_cert_ca(&trust.own) }
    #[cfg(windows)]
    if at.user.is_empty() { c.authentication(AuthMethod::Integrated) }
    if !at.user.is_empty() { c.authentication(AuthMethod::sql_server(&at.user, password)) }
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    let to = first_address(at)?;
    // The edition for developers listens at a pipe only, without encryption: good for trying the questions.
    #[cfg(all(windows, test))]
    if at.database.starts_with("LOCALDB#") { c.encryption(EncryptionLevel::NotSupported) }
    #[cfg(all(windows, test))]
    let pipe = at.database.strip_prefix("LOCALDB#").map(|n| format!(r"\\.\pipe\LOCALDB#{n}\tsql\query"));
    let client = rt.block_on(async {
        tokio::time::timeout(WAIT * 2, async {
            #[cfg(all(windows, test))]
            if let Some(pipe) = pipe {
                let pipe = tokio::net::windows::named_pipe::ClientOptions::new().open(pipe).map_err(|e| e.to_string())?;
                return Client::connect(c, (Box::new(pipe) as Box<dyn Stream>).compat_write()).await.map_err(|e| e.to_string());
            }
            let tcp = tokio::net::TcpStream::connect(to).await.map_err(|e| e.to_string())?;
            let _ = tcp.set_nodelay(true);
            Client::connect(c, (Box::new(tcp) as Box<dyn Stream>).compat_write()).await.map_err(|e| e.to_string())
        }).await
    }).map_err(|_| Error::new("timeout", at.place()))?.map_err(|e| refused(at, e))?;
    Ok((rt, client))
}
fn mssql<'a>(at: &Address, password: &str, trust: &Trust) -> Result<Open<'a>> {
    let (rt, mut client) = mssql_client(at, password, trust, true)?;
    let mut ask = move |q: &str| -> std::result::Result<Vec<String>, String> {
        rt.block_on(async {
            tokio::time::timeout(Duration::from_secs(20), async {
                let rows = client.simple_query(q).await.map_err(|e| e.to_string())?.into_first_result().await.map_err(|e| e.to_string())?;
                rows.iter().map(|r| r.try_get::<&str, _>(0).map(|t| t.unwrap_or("").to_string()).map_err(|e| e.to_string())).collect()
            }).await.unwrap_or_else(|_| Err("timeout".into()))
        })
    };
    let version = ask("select cast(serverproperty('ProductVersion') as nvarchar(40))").unwrap_or_default().pop().unwrap_or_default();
    // The vulnerability data has a product for each edition.
    let name = match version.split('.').next().unwrap_or("") { "17" => "Microsoft SQL Server 2025", "16" => "Microsoft SQL Server 2022", "15" => "Microsoft SQL Server 2019", "14" => "Microsoft SQL Server 2017", "13" => "Microsoft SQL Server 2016", _ => "Microsoft SQL Server" };
    Ok(Open { ask: Box::new(ask), dialect: "", program: (name, numbers(&version)), encrypted: true })
}

/// Oracle has no free driver without its own libraries, so its command line does the talking. The
/// password goes in through stdin: arguments can be seen by other users of this computer.
fn oracle<'a>(at: &Address, password: &str) -> Result<Open<'a>> {
    if at.user.is_empty() || at.user.contains(['"', '\n']) || password.contains(['"', '\n', '\r']) { return err("refused", at.place()) }
    let version = std::cell::RefCell::new(String::new());
    let login = format!("connect \"{}\"/\"{password}\"@//{}/{}{}", at.user.to_uppercase(), at.place(), if at.database.is_empty() { "ORCL" } else { &at.database }, if at.user.eq_ignore_ascii_case("sys") { " as sysdba" } else { "" });
    // One session for everything; the answers are kept apart by a line of our own.
    let list: Vec<&str> = questions().filter(|q| q.0 == "oracle").map(|q| q.2).collect();
    let mut text = format!("set define off echo off heading off feedback off pagesize 0 linesize 4000 trimspool on verify off sqlprompt \"\" sqlblanklines on\nwhenever oserror exit 9\n{login}\nset transaction read only;\nprompt ##version\nselect version_full from product_component_version where rownum = 1;\n");
    for (n, q) in list.iter().enumerate() { text.push_str(&format!("prompt ##{n}\n{q};\n")) }
    text.push_str("prompt ##end\nexit\n");
    let (_, out, _) = crate::util::talk("sqlplus", &["-S", "-L", "/nolog"], &text, &[("NLS_LANG", "AMERICAN_AMERICA.AL32UTF8")], 180).ok_or_else(|| Error::new("no-program", "sqlplus"))?;
    let answers = oracle_answers(&out).map_err(|e| refused(at, e))?;
    if let Some(Ok(v)) = answers.get("version") { *version.borrow_mut() = v.first().map(|v| numbers(v)).unwrap_or_default() }
    let ask = move |q: &str| -> std::result::Result<Vec<String>, String> {
        let n = list.iter().position(|x| *x == q).ok_or("?")?;
        answers.get(&n.to_string()).cloned().unwrap_or_else(|| Err("no answer".into()))
    };
    Ok(Open { ask: Box::new(ask), dialect: "", program: ("Oracle Database", version.into_inner()), encrypted: false })
}
type Answers = BTreeMap<String, std::result::Result<Vec<String>, String>>;
fn oracle_answers(out: &str) -> std::result::Result<Answers, String> {
    let error = |l: &str| ["ORA-", "SP2-", "TNS-"].iter().any(|p| l.starts_with(p));
    let mut parts = out.split("\n##");
    let head = parts.next().unwrap_or("");
    let (head, first) = match head.strip_prefix("##") { Some(f) => ("", Some(f)), None => (head, None) };
    if let Some(l) = head.lines().find(|l| error(l)) { return Err(l.into()) }
    let mut all = Answers::new();
    for p in first.into_iter().chain(parts) {
        let (name, body) = p.split_once('\n').unwrap_or((p, ""));
        // "ERROR at line 1:" comes before the code; the statement is repeated before that.
        let answer = match body.lines().find(|l| error(l)) { Some(e) => Err(e.to_string()), None => Ok(body.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect()) };
        all.insert(name.trim().into(), answer);
    }
    if !all.contains_key("version") { return Err(out.lines().find(|l| error(l)).unwrap_or("sqlplus").into()) }
    Ok(all)
}

/// The parts of a Redis answer, flat.
#[derive(Debug, Clone, PartialEq)]
enum Reply {
    Text(String),
    Error(String),
    List(Vec<Reply>),
}
impl Reply {
    fn texts(&self) -> Vec<String> {
        match self { Reply::Text(t) => vec![t.clone()], Reply::Error(_) => vec![], Reply::List(l) => l.iter().flat_map(Reply::texts).collect() }
    }
}
fn reply(r: &mut impl std::io::BufRead, depth: usize) -> std::io::Result<Reply> {
    let bad = || std::io::Error::from(std::io::ErrorKind::InvalidData);
    let mut line = String::new();
    std::io::BufRead::read_line(&mut r.take(1 << 16), &mut line)?;
    let l = line.trim_end();
    let kind = l.chars().next().ok_or_else(bad)?;
    let rest = l.get(1..).unwrap_or("");
    Ok(match kind {
        '+' | ':' | ',' | '#' | '_' => Reply::Text(rest.into()),
        '-' => Reply::Error(rest.into()),
        '$' | '=' => {
            let n: i64 = rest.parse().map_err(|_| bad())?;
            if n > 1 << 24 { return Err(bad()) }
            if n < 0 { return Ok(Reply::Text(String::new())) }
            let mut b = vec![0; n as usize + 2];
            r.read_exact(&mut b)?;
            Reply::Text(String::from_utf8_lossy(&b[..n as usize]).into_owned())
        }
        '*' | '%' | '~' => {
            let n: i64 = rest.parse().map_err(|_| bad())?;
            let n = if kind == '%' { n * 2 } else { n };
            if depth > 8 || n > 100_000 { return Err(bad()) }
            Reply::List((0..n.max(0)).map(|_| reply(r, depth + 1)).collect::<std::io::Result<_>>()?)
        }
        _ => return Err(bad()),
    })
}

fn redis(job: &Job, at: &Address, password: &str, trust: &Trust, plain: bool) -> Result<()> {
    trait Both: Read + Write {}
    impl<T: Read + Write> Both for T {}
    let to = first_address(at)?;
    let dial = || super::tls::dial(to, WAIT).ok_or_else(|| Error::new("connect", at.place()));
    let secure = || -> Result<Box<dyn Both>> {
        let name = rustls::pki_types::ServerName::try_from(at.host.clone()).map_err(|e| Error::new("address", e))?;
        let mut conn = rustls::ClientConnection::new(Arc::new(tls(trust)?), name).map_err(|e| refused(at, e))?;
        let mut tcp = dial()?;
        tcp.set_read_timeout(Some(Duration::from_secs(5)))?;
        while conn.is_handshaking() { conn.complete_io(&mut tcp).map_err(|e| refused(at, e))?; }
        tcp.set_read_timeout(Some(WAIT))?;
        Ok(Box::new(rustls::StreamOwned::new(conn, tcp)))
    };
    let (stream, encrypted) = match secure() {
        Ok(s) => (s, true),
        Err(e) if at.tls || e.code == "certificate" => return Err(e),
        Err(_) if !plain => return err("needs-tls", at.place()),
        Err(_) => (Box::new(dial()?) as Box<dyn Both>, false),
    };
    let mut stream = std::io::BufReader::new(stream);
    let mut ask = |parts: &[&str]| -> Result<Reply> {
        let mut out = format!("*{}\r\n", parts.len());
        for p in parts { out.push_str(&format!("${}\r\n{p}\r\n", p.len())) }
        stream.get_mut().write_all(out.as_bytes())?;
        stream.get_mut().flush()?;
        Ok(reply(&mut stream, 0)?)
    };
    let open = !matches!(ask(&["PING"])?, Reply::Error(_));
    if !open {
        let a = if at.user.is_empty() { ask(&["AUTH", password])? } else { ask(&["AUTH", &at.user, password])? };
        if let Reply::Error(e) = a { return Err(refused(at, format!("wrongpass {e}"))) }
    }
    job.step("questions", 0, 1);
    let info = ask(&["INFO", "server"])?.texts().concat();
    let line = |k: &str| info.lines().find_map(|l| l.strip_prefix(k)?.strip_prefix(':')).unwrap_or("").trim().to_string();
    let (name, version) = if line("valkey_version").is_empty() { ("Redis", line("redis_version")) } else { ("Valkey", line("valkey_version")) };
    job.asset("database", name, &version, at.place(), if encrypted { "TLS" } else { "" });
    let (settings, users) = (ask(&["CONFIG", "GET", "*"])?, ask(&["ACL", "LIST"])?);
    let mut failed = Vec::new();
    for (n, r) in [("CONFIG GET", &settings), ("ACL LIST", &users)] { if let Reply::Error(e) = r { failed.push(format!("{n}: {e}")) } }
    if !failed.is_empty() { job.note("db-rights", failed.join("\n")) }
    let l = settings.texts();
    let settings: BTreeMap<String, String> = l.chunks_exact(2).map(|p| (p[0].clone(), p[1].clone())).collect();
    let (found, looked) = redis_judge(&at.place(), open, encrypted, &settings, &users.texts());
    job.add_all(found);
    looked.iter().for_each(|r| job.looked(r));
    job.look_up_software(&[(name.into(), version, at.place())], "vuln.service")
}
fn redis_judge(place: &str, open: bool, encrypted: bool, settings: &BTreeMap<String, String>, users: &[String]) -> (Vec<Finding>, BTreeSet<&'static str>) {
    let mut c = super::host::Checks::default();
    let on: Vec<Vec<&str>> = users.iter().map(|u| u.split_whitespace().collect::<Vec<_>>()).filter(|u| u.contains(&"on")).collect();
    let names = |f: &dyn Fn(&[&str]) -> bool| on.iter().filter(|u| f(u)).filter_map(|u| u.get(1).copied()).collect::<Vec<_>>();
    let mut say = |rule: &'static str, list: Vec<&str>| c.is(rule, !list.is_empty(), place, |f| f.param("list", list.join(", ")).evidence(list.join("\n")));
    let mut nobody = names(&|u| u.contains(&"nopass"));
    if open && nobody.is_empty() { nobody.push("default") }
    say("db.no-password", nobody);
    say("db.no-tls", if encrypted && settings.get("port").is_none_or(|p| p == "0") { vec![] } else { vec!["port"] });
    if !users.is_empty() {
        say("db.many-admins", names(&|u| u.get(1) != Some(&"default") && u.contains(&"+@all")));
        say("db.default-admin", names(&|u| u.get(1) == Some(&"default") && u.contains(&"+@all")));
    }
    if !settings.is_empty() {
        let is = |k: &str, v: &str| settings.get(k).is_some_and(|x| x == v);
        say("db.resource-limit", if is("maxmemory", "0") { vec!["maxmemory = 0"] } else { vec![] });
        say("db.shell", ["enable-debug-command", "enable-module-command"].into_iter().filter(|k| is(k, "yes")).collect());
        say("db.file-access", if is("enable-protected-configs", "yes") { vec!["enable-protected-configs = yes"] } else { vec![] });
        let any = settings.get("bind").is_some_and(|b| b.is_empty() || b.split_whitespace().any(|a| ["*", "0.0.0.0", "::", "-::*"].contains(&a)));
        say("db.remote-any", if any { vec!["bind"] } else { vec![] });
    }
    if open { c.found.iter_mut().filter(|f| f.rule == "db.no-password").for_each(|f| f.severity = Severity::Critical) }
    (c.found, c.looked)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_are_read_and_passwords_in_them_refused() {
        let a = Address::parse("postgres://audit@db.local/shop").unwrap();
        assert_eq!((a.engine, a.user.as_str(), a.place().as_str(), a.database.as_str()), ("postgres", "audit", "db.local:5432", "shop"));
        assert_eq!(Address::parse("mysql://[::1]:3307").unwrap().place(), "[::1]:3307");
        assert!(Address::parse("rediss://cache").unwrap().tls);
        assert_eq!(Address::parse("mysql://root:secret@h").unwrap_err().code, "password-in-address");
        for a in ["db.local", "ftp://h", "mysql://", "mysql://h:x", "oracle://u@h/a b", "oracle://u@h/x;drop"] { assert_eq!(Address::parse(a).unwrap_err().code, "address", "{a}") }
    }
    #[test]
    fn the_questions_only_read_and_name_real_rules() {
        let engines = ["postgres", "mysql", "mysql8", "mariadb", "mssql", "oracle"];
        let mut used = BTreeSet::new();
        for (engine, rule, q) in questions() {
            assert!(engines.contains(&engine), "{engine}");
            assert!(crate::catalog::all().rules.contains_key(rule), "{rule}");
            assert!(q.starts_with("select ") && !q.contains(';') && !q.contains(" into "), "{q}");
            for w in ["insert ", "update ", "delete ", "drop ", "alter ", "exec ", "create "] { assert!(!q.contains(w), "{q}") }
            assert_eq!(q.matches('(').count(), q.matches(')').count(), "{q}");
            used.insert(rule);
        }
        for r in crate::catalog::all().order.iter().filter(|r| r.starts_with("db.")) { assert!(used.contains(r.as_str()), "{r} is never asked") }
        for e in ["postgres", "mysql", "mssql", "oracle"] { assert!(questions().filter(|q| q.0 == e).count() >= 18, "{e}") }
    }
    #[test]
    fn a_question_without_an_answer_is_not_a_pass() {
        let list = [("x", "db.shell", "a"), ("x", "db.shell", "b"), ("x", "db.owner", "c"), ("x", "db.no-audit", "d")];
        let mut ask: Ask = Box::new(|q| match q { "a" => Ok(vec!["xp_cmdshell".into(), " ".into()]), "b" => Err("denied\nmore".into()), "c" => Ok(vec![]), _ => Err("denied".into()) });
        let (found, looked, failed) = judge("h:1", &list, &mut ask, |_| Ok(())).unwrap();
        assert_eq!(found.iter().map(|f| (f.rule.as_str(), f.params["list"].as_str())).collect::<Vec<_>>(), [("db.shell", "xp_cmdshell")]);
        assert_eq!(looked.into_iter().collect::<Vec<_>>(), ["db.owner"]);
        assert_eq!(failed.into_iter().collect::<Vec<_>>(), ["db.no-audit: denied", "db.shell: denied"]);
    }
    #[test]
    #[ignore = "needs a running LocalDB: SECCHECK_LOCALDB=LOCALDB#1234"]
    #[cfg(windows)]
    fn the_questions_for_sql_server_are_understood() {
        let _ = (*crypto()).clone().install_default();
        let at = Address { engine: "mssql", host: "127.0.0.1".into(), port: 1433, database: std::env::var("SECCHECK_LOCALDB").unwrap(), ..Default::default() };
        let mut open = mssql(&at, "", &Trust { any: true, own: String::new() }).unwrap();
        println!("{:?}", open.program);
        let list: Vec<_> = questions().filter(|q| q.0 == "mssql").collect();
        let (found, looked, failed) = judge("h", &list, &mut open.ask, |_| Ok(())).unwrap();
        for f in &found { println!("{} {}", f.rule, f.evidence.replace('\n', "; ")) }
        println!("{looked:?}");
        assert!(failed.is_empty(), "{failed:#?}");
    }
    #[test]
    fn answers_of_sqlplus_are_kept_apart() {
        let a = oracle_answers("##version\r\n19.22.0.0.0\r\n##0\r\nSCOTT\r\nHR\r\n##1\r\nselect x from y\r\n              *\r\nERROR at line 1:\r\nORA-00942: table or view does not exist\r\n##2\r\n##end\r\n").unwrap();
        assert_eq!(a["0"], Ok(vec!["SCOTT".into(), "HR".into()]));
        assert!(a["1"].as_ref().unwrap_err().starts_with("ORA-00942"));
        assert_eq!(a["2"], Ok(vec![]));
        assert!(oracle_answers("ERROR:\nORA-01017: invalid username/password\n##version\nSP2-0640: Not connected\n").unwrap_err().starts_with("ORA-01017"));
    }
    #[test]
    fn redis_users_and_settings_are_judged() {
        let r = reply(&mut &b"*3\r\n$3\r\nabc\r\n:5\r\n*1\r\n+x\r\n"[..], 0).unwrap();
        assert_eq!(r.texts(), ["abc", "5", "x"]);
        assert!(reply(&mut &b"$99999999999\r\n"[..], 0).is_err());
        let s: BTreeMap<String, String> = [("maxmemory", "0"), ("bind", "* -::*"), ("port", "6379")].iter().map(|p| (p.0.into(), p.1.into())).collect();
        let (f, looked) = redis_judge("h:6379", true, false, &s, &["user default on nopass sanitize-payload ~* &* +@all".into(), "user app on #ab ~app:* +@read".into(), "user old off nopass +@all".into()]);
        let mut l: Vec<&str> = f.iter().map(|f| f.rule.as_str()).collect();
        l.sort();
        assert_eq!(l, ["db.default-admin", "db.no-password", "db.no-tls", "db.remote-any", "db.resource-limit"]);
        assert!(looked.contains("db.many-admins"));
    }
}
