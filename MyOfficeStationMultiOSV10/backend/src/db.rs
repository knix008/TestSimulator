//! The database layer. One set of statements for SQLite, MySQL, MariaDB, PostgreSQL and SQL Server,
//! and a standby: every change is written to a journal and carried to a second database (of any of
//! these kinds), which takes over when the first one is lost.
//!
//! Statements are written with ?1, ?2 …; `translate` gives each engine its own marks.
use crate::Fail;
use base64::Engine as _;
use serde_json::{json, Map, Value};
use std::cell::{Cell, RefCell};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Clone, Debug, PartialEq)]
pub enum Val {
    Null,
    Int(i64),
    Text(String),
    Blob(Vec<u8>),
}
macro_rules! ints { ($($t:ty),*) => { $(impl From<$t> for Val { fn from(v: $t) -> Self { Val::Int(v as i64) } })* } }
ints!(i64, i32, u32, u8, usize, bool);
impl From<&str> for Val { fn from(v: &str) -> Self { Val::Text(v.into()) } }
impl From<&String> for Val { fn from(v: &String) -> Self { Val::Text(v.clone()) } }
impl From<String> for Val { fn from(v: String) -> Self { Val::Text(v) } }
impl From<Vec<u8>> for Val { fn from(v: Vec<u8>) -> Self { Val::Blob(v) } }
impl<T: Into<Val>> From<Option<T>> for Val { fn from(v: Option<T>) -> Self { v.map_or(Val::Null, Into::into) } }

pub trait Args { fn vals(self) -> Vec<Val>; }
impl Args for () { fn vals(self) -> Vec<Val> { vec![] } }
impl Args for Vec<Val> { fn vals(self) -> Vec<Val> { self } }
impl<T: Into<Val>, const N: usize> Args for [T; N] { fn vals(self) -> Vec<Val> { self.into_iter().map(Into::into).collect() } }
#[macro_export]
macro_rules! params { ($($v:expr),* $(,)?) => { vec![$($crate::db::Val::from($v)),*] } }

#[derive(Debug, Clone)]
pub struct DbError { pub lost: bool, pub text: String }
type R<T> = Result<T, DbError>;
fn wrong(e: impl std::fmt::Display) -> DbError { DbError { lost: false, text: e.to_string() } }
fn gone(e: impl std::fmt::Display) -> DbError { DbError { lost: true, text: e.to_string() } }
impl From<DbError> for Fail { fn from(e: DbError) -> Self { Fail(500, e.text) } }

type Row = Vec<(String, Val)>;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind { Sqlite, MySql, Postgres, MsSql }

/// One connection to one engine.
trait Engine: Send {
    fn run(&mut self, sql: &str, p: Vec<Val>) -> R<(Vec<Row>, u64)>;
    fn plain(&mut self, sql: &str) -> R<()>;
}

/// The marks of the engine; an empty value becomes the word NULL, so no engine has to guess its type.
fn translate(kind: Kind, sql: &str, p: &[Val]) -> (String, Vec<Val>) {
    let (mut out, mut used, mut quoted) = (String::with_capacity(sql.len() + 16), vec![], false);
    let mut it = sql.chars().peekable();
    while let Some(ch) = it.next() {
        if ch == '\'' { quoted = !quoted }
        if ch != '?' || quoted { out.push(ch); continue }
        let mut n = 0;
        while let Some(d) = it.peek().and_then(|c| c.to_digit(10)) { n = n * 10 + d as usize; it.next(); }
        match p.get(n.wrapping_sub(1)) {
            None | Some(Val::Null) => out += "NULL",
            Some(v) => {
                used.push(v.clone());
                match kind {
                    Kind::Sqlite | Kind::MySql => out.push('?'),
                    Kind::Postgres => out += &format!("${}", used.len()),
                    Kind::MsSql => out += &format!("@P{}", used.len()),
                }
            }
        }
    }
    if kind == Kind::MsSql {
        if let Some((a, n)) = out.rsplit_once(" LIMIT ") { out = format!("{a} OFFSET 0 ROWS FETCH NEXT {n} ROWS ONLY") }
    }
    (out, used)
}

// ───────────── SQLite

struct Lite(rusqlite::Connection);
impl Engine for Lite {
    fn run(&mut self, sql: &str, p: Vec<Val>) -> R<(Vec<Row>, u64)> {
        use rusqlite::types::{ToSqlOutput, Value as V, ValueRef};
        struct P(Val);
        impl rusqlite::ToSql for P {
            fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
                Ok(ToSqlOutput::Owned(match &self.0 { Val::Null => V::Null, Val::Int(i) => V::Integer(*i), Val::Text(t) => V::Text(t.clone()), Val::Blob(b) => V::Blob(b.clone()) }))
            }
        }
        let e = |e: rusqlite::Error| match e.sqlite_error_code() {
            Some(rusqlite::ErrorCode::CannotOpen | rusqlite::ErrorCode::SystemIoFailure | rusqlite::ErrorCode::NotADatabase | rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::ReadOnly) => gone(e),
            _ => wrong(e),
        };
        let mut s = self.0.prepare_cached(sql).map_err(e)?;
        let args = rusqlite::params_from_iter(p.into_iter().map(P));
        if s.column_count() == 0 { return Ok((vec![], s.execute(args).map_err(e)? as u64)) }
        let names: Vec<String> = s.column_names().into_iter().map(String::from).collect();
        let rows = s.query_map(args, |r| {
            names.iter().enumerate().map(|(i, n)| Ok((n.clone(), match r.get_ref(i)? {
                ValueRef::Null => Val::Null,
                ValueRef::Integer(x) => Val::Int(x),
                ValueRef::Real(x) => Val::Int(x as i64),
                ValueRef::Text(t) => Val::Text(String::from_utf8_lossy(t).into_owned()),
                ValueRef::Blob(b) => Val::Blob(b.to_vec()),
            }))).collect::<rusqlite::Result<Row>>()
        }).map_err(e)?.collect::<rusqlite::Result<Vec<_>>>().map_err(e)?;
        Ok((rows, 0))
    }
    fn plain(&mut self, sql: &str) -> R<()> { self.0.execute_batch(sql).map_err(wrong) }
}

// ───────────── MySQL and MariaDB

struct My(mysql::Conn);
fn my_error(e: mysql::Error) -> DbError { if matches!(e, mysql::Error::MySqlError(_)) { wrong(e) } else { gone(e) } }
impl Engine for My {
    fn run(&mut self, sql: &str, p: Vec<Val>) -> R<(Vec<Row>, u64)> {
        use mysql::prelude::Queryable;
        use mysql::Value as V;
        let args: Vec<V> = p.into_iter().map(|v| match v { Val::Null => V::NULL, Val::Int(i) => V::Int(i), Val::Text(t) => V::Bytes(t.into_bytes()), Val::Blob(b) => V::Bytes(b) }).collect();
        let args = if args.is_empty() { mysql::Params::Empty } else { mysql::Params::Positional(args) };
        let mut r = self.0.exec_iter(sql, args).map_err(my_error)?;
        let mut rows = vec![];
        for row in r.by_ref() {
            let row = row.map_err(my_error)?;
            let cols = row.columns();
            rows.push(cols.iter().zip(row.unwrap()).map(|(c, v)| (c.name_str().into_owned(), match v {
                V::NULL => Val::Null,
                V::Int(i) => Val::Int(i),
                V::UInt(i) => Val::Int(i as i64),
                // 63: not text but bytes.
                V::Bytes(b) if c.character_set() == 63 => Val::Blob(b),
                V::Bytes(b) => Val::Text(String::from_utf8_lossy(&b).into_owned()),
                other => Val::Text(other.as_sql(true)),
            })).collect());
        }
        let n = r.affected_rows();
        Ok((rows, n))
    }
    fn plain(&mut self, sql: &str) -> R<()> { mysql::prelude::Queryable::query_drop(&mut self.0, sql).map_err(my_error) }
}

// ───────────── PostgreSQL

struct Pg(postgres::Client);
fn pg_error(e: postgres::Error) -> DbError {
    let text = e.as_db_error().map_or_else(|| e.to_string(), |d| d.message().to_string());
    // 57P01…: the server is going down.
    if e.is_closed() || e.as_db_error().is_none_or(|d| d.code().code().starts_with("57P")) { gone(text) } else { wrong(text) }
}
impl postgres::types::ToSql for Val {
    fn to_sql(&self, ty: &postgres::types::Type, out: &mut postgres::types::private::BytesMut) -> Result<postgres::types::IsNull, Box<dyn std::error::Error + Sync + Send>> {
        use postgres::types::Type;
        match self {
            Val::Null => Ok(postgres::types::IsNull::Yes),
            Val::Int(i) if *ty == Type::INT4 => (*i as i32).to_sql(ty, out),
            Val::Int(i) if *ty == Type::TEXT || *ty == Type::VARCHAR => i.to_string().to_sql(ty, out),
            Val::Int(i) => i.to_sql(ty, out),
            Val::Text(t) if *ty == Type::INT8 => t.parse::<i64>()?.to_sql(ty, out),
            Val::Text(t) => t.to_sql(ty, out),
            Val::Blob(b) => b.to_sql(ty, out),
        }
    }
    fn accepts(_: &postgres::types::Type) -> bool { true }
    postgres::types::to_sql_checked!();
}
impl Engine for Pg {
    fn run(&mut self, sql: &str, p: Vec<Val>) -> R<(Vec<Row>, u64)> {
        use postgres::types::Type;
        let args: Vec<&(dyn postgres::types::ToSql + Sync)> = p.iter().map(|v| v as _).collect();
        if !sql.trim_start().to_ascii_uppercase().starts_with("SELECT") { return Ok((vec![], self.0.execute(sql, &args).map_err(pg_error)?)) }
        let rows = self.0.query(sql, &args).map_err(pg_error)?;
        rows.iter().map(|r| r.columns().iter().enumerate().map(|(i, c)| {
            let v: Val = match *c.type_() {
                Type::INT8 => r.try_get::<_, Option<i64>>(i).map(Val::from),
                Type::INT4 => r.try_get::<_, Option<i32>>(i).map(Val::from),
                Type::BYTEA => r.try_get::<_, Option<Vec<u8>>>(i).map(Val::from),
                _ => r.try_get::<_, Option<String>>(i).map(Val::from),
            }.map_err(wrong)?;
            Ok((c.name().to_string(), v))
        }).collect::<R<Row>>()).collect::<R<Vec<_>>>().map(|r| (r, 0))
    }
    fn plain(&mut self, sql: &str) -> R<()> { self.0.batch_execute(sql).map_err(pg_error) }
}

// ───────────── SQL Server

struct Ms { rt: tokio::runtime::Runtime, c: tiberius::Client<tokio_util::compat::Compat<tokio::net::TcpStream>> }
fn ms_error(e: tiberius::error::Error) -> DbError { if matches!(e, tiberius::error::Error::Server(_)) { wrong(e) } else { gone(e) } }
impl Ms {
    fn open(url: &Url) -> R<Ms> {
        use tokio_util::compat::TokioAsyncWriteCompatExt;
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(gone)?;
        let mut how = tiberius::Config::new();
        how.host(&url.host);
        how.port(url.port.unwrap_or(1433));
        how.database(&url.database);
        // Without a name: as the Windows user this program runs as.
        #[cfg(windows)]
        let auth = if url.user.is_empty() { tiberius::AuthMethod::Integrated } else { tiberius::AuthMethod::sql_server(&url.user, &url.password) };
        #[cfg(not(windows))]
        let auth = tiberius::AuthMethod::sql_server(&url.user, &url.password);
        how.authentication(auth);
        // The sign-in is always encrypted; certificates are checked unless ?trust=1 (servers with one of their own making).
        if url.trust { how.trust_cert() }
        // Without encryption only inside this computer: for tests through a relay.
        if url.tls == Some(false) && url.host == "127.0.0.1" { how.encryption(tiberius::EncryptionLevel::NotSupported) }
        let c = rt.block_on(async {
            tokio::time::timeout(Duration::from_secs(5), async {
                let s = tokio::net::TcpStream::connect(how.get_addr()).await.map_err(gone)?;
                let _ = s.set_nodelay(true);
                tiberius::Client::connect(how, s.compat_write()).await.map_err(gone)
            }).await.map_err(|_| gone("no answer"))?
        })?;
        Ok(Ms { rt, c })
    }
}
impl Engine for Ms {
    fn run(&mut self, sql: &str, p: Vec<Val>) -> R<(Vec<Row>, u64)> {
        use tiberius::ColumnData as C;
        let mut q = tiberius::Query::new(sql);
        for v in p { match v { Val::Null => q.bind(Option::<String>::None), Val::Int(i) => q.bind(i), Val::Text(t) => q.bind(t), Val::Blob(b) => q.bind(b) } }
        let c = &mut self.c;
        self.rt.block_on(async {
            if !sql.trim_start().to_ascii_uppercase().starts_with("SELECT") { return Ok((vec![], q.execute(c).await.map_err(ms_error)?.total())) }
            let rows = q.query(c).await.map_err(ms_error)?.into_first_result().await.map_err(ms_error)?;
            Ok((rows.into_iter().map(|r| {
                let names: Vec<String> = r.columns().iter().map(|c| c.name().to_string()).collect();
                names.into_iter().zip(r).map(|(n, v)| (n, match v {
                    C::I64(x) => x.into(),
                    C::I32(x) => x.into(),
                    C::I16(x) => x.map(i64::from).into(),
                    C::U8(x) => x.into(),
                    C::String(x) => x.map(|s| s.into_owned()).into(),
                    C::Binary(x) => x.map(|b| b.into_owned()).into(),
                    _ => Val::Null,
                })).collect()
            }).collect(), 0))
        })
    }
    fn plain(&mut self, sql: &str) -> R<()> {
        let c = &mut self.c;
        self.rt.block_on(async { c.simple_query(sql).await.map_err(ms_error)?.into_results().await.map_err(ms_error).map(|_| ()) })
    }
}

// ───────────── addresses

pub struct Url { pub kind: Kind, host: String, port: Option<u16>, user: String, password: String, database: String, trust: bool, tls: Option<bool> }

/// sqlite:file  mysql://user:password@host:3306/name  mariadb://…  postgres://…  mssql://…
/// ?tls=1 or 0 (MySQL, PostgreSQL; by itself on for other computers), ?trust=1 takes any certificate.
pub fn parse(address: &str, folder: &Path) -> Result<Url, String> {
    let un = |s: &str| net::http::query(&format!("x={}", s.replace('+', "%2B"))).remove("x").unwrap_or_default();
    if let Some(f) = address.strip_prefix("sqlite:") {
        let f = f.trim_start_matches("//");
        if f.is_empty() { return Err("sqlite: needs a file".into()) }
        return Ok(Url { kind: Kind::Sqlite, host: String::new(), port: None, user: String::new(), password: String::new(), database: folder.join(PathBuf::from(f)).to_string_lossy().into_owned(), trust: false, tls: None });
    }
    let (scheme, rest) = address.split_once("://").ok_or("not a database address")?;
    let kind = match scheme { "mysql" | "mariadb" => Kind::MySql, "postgres" | "postgresql" => Kind::Postgres, "mssql" | "sqlserver" => Kind::MsSql, _ => return Err(format!("unknown database: {scheme}")) };
    let (rest, q) = rest.split_once('?').unwrap_or((rest, ""));
    let q = net::http::query(q);
    let (place, database) = rest.split_once('/').ok_or("the name of the database is missing")?;
    let (who, place) = place.rsplit_once('@').unwrap_or(("", place));
    let (user, password) = who.split_once(':').unwrap_or((who, ""));
    let (host, port) = match place.rsplit_once(':') { Some((h, p)) => (h, Some(p.parse().map_err(|_| "bad port")?)), None => (place, None) };
    if host.is_empty() || database.is_empty() { return Err("the server or the name of the database is missing".into()) }
    let on = |k: &str| q.get(k).map(|v| v == "1");
    Ok(Url { kind, host: host.into(), port, user: un(user), password: un(password), database: un(database), trust: on("trust") == Some(true), tls: on("tls") })
}
/// The address without its password.
pub fn shown(address: &str) -> String {
    match address.split_once("://").and_then(|(s, r)| Some((s, r.rsplit_once('@')?))) {
        Some((s, (who, place))) => format!("{s}://{}@{place}", who.split(':').next().unwrap_or("")),
        None => address.into(),
    }
}

fn connect(u: &Url) -> R<Box<dyn Engine>> {
    let wait = Duration::from_secs(5);
    let tls = u.tls.unwrap_or(!matches!(u.host.as_str(), "localhost" | "127.0.0.1" | "::1"));
    Ok(match u.kind {
        Kind::Sqlite => {
            let c = rusqlite::Connection::open(&u.database).map_err(gone)?;
            c.busy_timeout(wait).map_err(gone)?;
            c.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON;").map_err(gone)?;
            Box::new(Lite(c))
        }
        Kind::MySql => {
            let o = mysql::OptsBuilder::new().ip_or_hostname(Some(&u.host)).tcp_port(u.port.unwrap_or(3306)).user(Some(&u.user)).pass(Some(&u.password)).db_name(Some(&u.database))
                .prefer_socket(false).tcp_connect_timeout(Some(wait)).read_timeout(Some(Duration::from_secs(20))).write_timeout(Some(Duration::from_secs(20)))
                .ssl_opts(tls.then(|| mysql::SslOpts::default().with_danger_accept_invalid_certs(u.trust)));
            Box::new(My(mysql::Conn::new(o).map_err(gone)?))
        }
        Kind::Postgres => {
            let mut c = postgres::Config::new();
            c.host(&u.host).port(u.port.unwrap_or(5432)).user(&u.user).password(&u.password).dbname(&u.database).connect_timeout(wait);
            let client = if tls {
                c.ssl_mode(postgres::config::SslMode::Require);
                let t = native_tls::TlsConnector::builder().danger_accept_invalid_certs(u.trust).build().map_err(gone)?;
                c.connect(postgres_native_tls::MakeTlsConnector::new(t))
            } else { c.connect(postgres::NoTls) };
            Box::new(Pg(client.map_err(|e| gone(pg_error(e).text))?))
        }
        Kind::MsSql => Box::new(Ms::open(u)?),
    })
}

// ───────────── tables

/// {id} a number, {s} a short text, {t} a long text, {b} bytes.
const TABLES: [(&str, &str); 18] = [
    ("dbstate", "name {s} NOT NULL PRIMARY KEY, value {s} NOT NULL"),
    ("journal", "seq {id} NOT NULL PRIMARY KEY, body {t} NOT NULL"),
    ("counters", "name {s} NOT NULL PRIMARY KEY, value {id} NOT NULL"),
    ("settings", "name {s} NOT NULL PRIMARY KEY, value {t} NOT NULL"),
    ("operators", "id {id} NOT NULL PRIMARY KEY, name {s} NOT NULL, hash {s} NOT NULL, role {s} NOT NULL"),
    ("sessions", "token {s} NOT NULL PRIMARY KEY, operator {id} NOT NULL, expires {id} NOT NULL"),
    ("devices", "sn {s} NOT NULL PRIMARY KEY, name {s} NOT NULL, model {s} NOT NULL, firmware {s} NOT NULL, kind {s} NOT NULL, ip {s} NOT NULL, new_ip {s} NOT NULL, approved {id} NOT NULL, simulated {id} NOT NULL, registry {s} NOT NULL, session {s} NOT NULL, doors {id} NOT NULL, seen {id} NOT NULL"),
    ("doors", "id {id} NOT NULL PRIMARY KEY, sn {s} NOT NULL, number {id} NOT NULL, name {s} NOT NULL, seconds {id} NOT NULL, sensor {id} NOT NULL, alarm {id} NOT NULL, camera {id} NOT NULL"),
    ("schedules", "id {id} NOT NULL PRIMARY KEY, name {s} NOT NULL, days {t} NOT NULL"),
    ("access_groups", "id {id} NOT NULL PRIMARY KEY, name {s} NOT NULL"),
    ("group_doors", "grp {id} NOT NULL, door {id} NOT NULL, schedule {id} NOT NULL, PRIMARY KEY (grp, door, schedule)"),
    ("people", "id {id} NOT NULL PRIMARY KEY, pin {s} NOT NULL, name {s} NOT NULL, department {s} NOT NULL, card {s} NOT NULL, password {b}, photo {b}, consent {s}, starts {s} NOT NULL, ends {s} NOT NULL, active {id} NOT NULL"),
    ("person_groups", "person {id} NOT NULL, grp {id} NOT NULL, PRIMARY KEY (person, grp)"),
    ("device_people", "sn {s} NOT NULL, pin {s} NOT NULL, PRIMARY KEY (sn, pin)"),
    ("events", "id {id} NOT NULL PRIMARY KEY, at {s} NOT NULL, sn {s} NOT NULL, device {s} NOT NULL, door {s} NOT NULL, pin {s} NOT NULL, name {s} NOT NULL, event {id} NOT NULL, class {s} NOT NULL, method {s} NOT NULL, direction {id} NOT NULL, idx {s} NOT NULL, picture {b}"),
    ("commands", "id {id} NOT NULL PRIMARY KEY, sn {s} NOT NULL, topic {s} NOT NULL, body {t} NOT NULL, state {s} NOT NULL, tries {id} NOT NULL, ret {id}, sent {id} NOT NULL, created {id} NOT NULL"),
    ("audit", "id {id} NOT NULL PRIMARY KEY, at {s} NOT NULL, operator {s} NOT NULL, action {s} NOT NULL, detail {s} NOT NULL"),
    ("cameras", "id {id} NOT NULL PRIMARY KEY, name {s} NOT NULL, address {s} NOT NULL, login {s} NOT NULL, password {b}, snapshot {s} NOT NULL, stream {s} NOT NULL, model {s} NOT NULL"),
];
/// What later schemas added, and which: 2 zones, lifts, visitors, working time, recordings; 4 floor
/// plans, automatic rules and what they send, lost cards.
const LATER: [(i64, &str, &str); 16] = [
    (2, "zones", "id {id} NOT NULL PRIMARY KEY, name {s} NOT NULL, kind {s} NOT NULL, config {t} NOT NULL, state {s} NOT NULL, since {s} NOT NULL"),
    (2, "presence", "zone {id} NOT NULL, pin {s} NOT NULL, inside {id} NOT NULL, at {s} NOT NULL, door {s} NOT NULL, PRIMARY KEY (zone, pin)"),
    (2, "muster", "id {id} NOT NULL PRIMARY KEY, zone {id} NOT NULL, pin {s} NOT NULL, name {s} NOT NULL, place {s} NOT NULL, safe {s} NOT NULL, marked {s} NOT NULL"),
    (2, "group_floors", "grp {id} NOT NULL, lift {id} NOT NULL, floor {id} NOT NULL, schedule {id} NOT NULL, PRIMARY KEY (grp, lift, floor, schedule)"),
    (2, "visitors", "id {id} NOT NULL PRIMARY KEY, name {s} NOT NULL, company {s} NOT NULL, phone {b}, host {id} NOT NULL, purpose {s} NOT NULL, starts {s} NOT NULL, ends {s} NOT NULL, grp {id} NOT NULL, card {s} NOT NULL, pin {s} NOT NULL, state {s} NOT NULL, arrived {s} NOT NULL, departed {s} NOT NULL"),
    (2, "shifts", "id {id} NOT NULL PRIMARY KEY, name {s} NOT NULL, config {t} NOT NULL"),
    (2, "holidays", "day {s} NOT NULL PRIMARY KEY, name {s} NOT NULL"),
    (2, "leaves", "id {id} NOT NULL PRIMARY KEY, pin {s} NOT NULL, starts {s} NOT NULL, ends {s} NOT NULL, kind {s} NOT NULL, note {s} NOT NULL"),
    (2, "stamps", "id {id} NOT NULL PRIMARY KEY, pin {s} NOT NULL, at {s} NOT NULL, reason {s} NOT NULL, operator {s} NOT NULL"),
    (2, "recordings", "id {id} NOT NULL PRIMARY KEY, camera {id} NOT NULL, starts {s} NOT NULL, ends {s} NOT NULL, reason {s} NOT NULL, event {id} NOT NULL, frames {id} NOT NULL, size {id} NOT NULL, path {s} NOT NULL"),
    (4, "plans", "id {id} NOT NULL PRIMARY KEY, name {s} NOT NULL, picture {b}, spots {t} NOT NULL"),
    (4, "rules", "id {id} NOT NULL PRIMARY KEY, name {s} NOT NULL, active {id} NOT NULL, config {t} NOT NULL"),
    (4, "outbox", "id {id} NOT NULL PRIMARY KEY, kind {s} NOT NULL, target {t} NOT NULL, body {t} NOT NULL, state {s} NOT NULL, tries {id} NOT NULL, due {id} NOT NULL, at {s} NOT NULL, problem {t} NOT NULL"),
    (4, "blocked", "card {s} NOT NULL PRIMARY KEY, reason {s} NOT NULL, name {s} NOT NULL, at {s} NOT NULL, operator {s} NOT NULL"),
    (6, "departments", "id {id} NOT NULL PRIMARY KEY, parent {id} NOT NULL, name {s} NOT NULL, kind {s} NOT NULL, code {s} NOT NULL, place {id} NOT NULL"),
    (6, "device_logs", "id {id} NOT NULL PRIMARY KEY, sn {s} NOT NULL, n {id} NOT NULL, at {s} NOT NULL, kind {s} NOT NULL, what {s} NOT NULL, pin {s} NOT NULL, name {s} NOT NULL, detail {s} NOT NULL"),
];
/// With the table they belong to, as that is made.
const LATER_INDEXES: [(i64, &str); 1] = [(6, "CREATE INDEX device_logs_sn ON device_logs (sn, n)")];
/// Empty in the rows that were there before.
/// Not `rule`: a word of its own in SQL Server.
const COLUMNS: [(&str, &str, &str); 18] = [("doors", "forced", "{s}"), ("doors", "terms", "{t}"), ("doors", "locked", "{id}"), ("doors", "mode", "{s}"), ("doors", "opened", "{s}"), ("operators", "rights", "{t}"), ("people", "source", "{s}"), ("people", "since", "{s}"), ("events", "note", "{s}"), ("people", "shift", "{id}"), ("people", "visitor", "{id}"), ("cameras", "record", "{s}"), ("doors", "held", "{id}"), ("devices", "config", "{t}"), ("people", "title", "{s}"), ("people", "features", "{b}"), ("people", "face_state", "{s}"), ("devices", "fast", "{id}")];
const INDEXES: [&str; 4] = ["CREATE INDEX events_at ON events (at)", "CREATE INDEX events_sn ON events (sn, at)", "CREATE INDEX commands_sn ON commands (sn, state)", "CREATE INDEX journal_seq ON journal (seq)"];
/// Local to each database: never carried over.
const OWN: [&str; 2] = ["dbstate", "journal"];

struct Link { kind: Kind, e: Box<dyn Engine> }
impl Link {
    fn open(address: &str, folder: &Path) -> R<Link> {
        let u = parse(address, folder).map_err(wrong)?;
        let mut l = Link { kind: u.kind, e: connect(&u)? };
        if l.run("SELECT value FROM dbstate WHERE name = 'schema'", &[]).map(|r| r.0.is_empty()).unwrap_or(true) { l.create()? }
        if l.n("schema")? < 7 { l.upgrade()? }
        Ok(l)
    }
    fn run(&mut self, sql: &str, p: &[Val]) -> R<(Vec<Row>, u64)> {
        let (sql, p) = translate(self.kind, sql, p);
        self.e.run(&sql, p)
    }
    /// Makes a table anew; what a start that was cut short left goes.
    fn table(&mut self, name: &str, columns: &str) -> R<()> {
        let _ = self.e.plain(&format!("DROP TABLE {name}"));
        let end = if self.kind == Kind::MySql { " ENGINE=InnoDB DEFAULT CHARSET=utf8mb4" } else { "" };
        let columns = self.types(columns);
        self.e.plain(&format!("CREATE TABLE {name} ({columns}){end}"))
    }
    fn types(&self, columns: &str) -> String {
        let (id, s, t, b) = match self.kind {
            Kind::Sqlite => ("INTEGER", "TEXT", "TEXT", "BLOB"),
            Kind::MySql => ("BIGINT", "VARCHAR(255)", "LONGTEXT", "LONGBLOB"),
            Kind::Postgres => ("BIGINT", "VARCHAR(255)", "TEXT", "BYTEA"),
            Kind::MsSql => ("BIGINT", "NVARCHAR(255)", "NVARCHAR(MAX)", "VARBINARY(MAX)"),
        };
        columns.replace("{id}", id).replace("{s}", s).replace("{t}", t).replace("{b}", b)
    }
    fn create(&mut self) -> R<()> {
        for (name, columns) in TABLES { self.table(name, columns)? }
        for i in INDEXES { self.e.plain(i)? }
        self.set("schema", "1")
    }
    /// From an earlier schema to 7: more tables and columns; nothing that is there changes. Cut short, it begins again.
    fn upgrade(&mut self) -> R<()> {
        let was = self.n("schema")?;
        for (since, name, columns) in LATER { if was < since { self.table(name, columns)? } }
        for (since, index) in LATER_INDEXES { if was < since { self.e.plain(index)? } }
        for (table, column, kind) in COLUMNS {
            if self.run(&format!("SELECT {column} FROM {table} WHERE 1 = 0"), &[]).is_err() {
                let kind = self.types(kind);
                self.e.plain(&format!("ALTER TABLE {table} ADD {column} {kind}"))?;
            }
        }
        self.set("schema", "7")
    }
    fn begin(&mut self) -> R<()> { self.e.plain(match self.kind { Kind::MsSql => "BEGIN TRANSACTION", Kind::Sqlite => "BEGIN IMMEDIATE", _ => "BEGIN" }) }
    fn end(&mut self, keep: bool) -> R<()> { self.e.plain(match (keep, self.kind) { (true, Kind::MsSql) => "COMMIT TRANSACTION", (false, Kind::MsSql) => "ROLLBACK TRANSACTION", (true, _) => "COMMIT", (false, _) => "ROLLBACK" }) }
    fn all(&mut self, work: impl FnOnce(&mut Link) -> R<()>) -> R<()> {
        self.begin()?;
        let r = work(self);
        let e = self.end(r.is_ok());
        r.and(e)
    }
    fn get(&mut self, name: &str) -> R<String> {
        Ok(self.run("SELECT value FROM dbstate WHERE name = ?1", &[name.into()])?.0.first().map_or(String::new(), |r| match &r[0].1 { Val::Text(t) => t.clone(), _ => String::new() }))
    }
    fn set(&mut self, name: &str, value: &str) -> R<()> {
        self.run("DELETE FROM dbstate WHERE name = ?1", &[name.into()])?;
        self.run("INSERT INTO dbstate (name, value) VALUES (?1, ?2)", &[name.into(), value.into()]).map(|_| ())
    }
    fn n(&mut self, name: &str) -> R<i64> { Ok(self.get(name)?.parse().unwrap_or(0)) }
    fn insert(&mut self, table: &str, r: &Row) -> R<()> {
        let names: Vec<&str> = r.iter().map(|c| c.0.as_str()).collect();
        let marks: Vec<String> = (1..=r.len()).map(|i| format!("?{i}")).collect();
        self.run(&format!("INSERT INTO {table} ({}) VALUES ({})", names.join(", "), marks.join(", ")), &r.iter().map(|c| c.1.clone()).collect::<Vec<_>>()).map(|_| ())
    }
}

// ───────────── the database the station works with

pub struct Status { pub standby: &'static str, pub behind: i64, pub note: String }

/// The active database, and the standby that follows it.
pub struct Db {
    folder: PathBuf,
    addresses: Vec<String>,
    active: usize,
    link: RefCell<Link>,
    other: RefCell<Option<Link>>,
    log: RefCell<Vec<(String, Vec<Val>)>>,
    lost: Cell<bool>,
    retry: Cell<i64>,
    pub status: RefCell<Status>,
}

fn pack(sql: &str, p: &[Val]) -> String {
    let b64 = &base64::engine::general_purpose::STANDARD;
    json!([sql, p.iter().map(|v| match v { Val::Null => Value::Null, Val::Int(i) => json!(i), Val::Text(t) => json!(t), Val::Blob(b) => json!({ "b": b64.encode(b) }) }).collect::<Vec<_>>()]).to_string()
}
fn unpack(s: &str) -> R<(String, Vec<Val>)> {
    let v: Value = serde_json::from_str(s).map_err(wrong)?;
    let p = v[1].as_array().into_iter().flatten().map(|x| match x {
        Value::Null => Val::Null,
        Value::Number(n) => Val::Int(n.as_i64().unwrap_or(0)),
        Value::String(t) => Val::Text(t.clone()),
        o => Val::Blob(base64::engine::general_purpose::STANDARD.decode(o["b"].as_str().unwrap_or("")).unwrap_or_default()),
    }).collect();
    Ok((v[0].as_str().unwrap_or("").into(), p))
}

impl Db {
    /// `addresses`: one database, or two. Of two, the one with the newer data is used.
    pub fn open(folder: &Path, addresses: Vec<String>) -> Result<Db, String> {
        let mut links: Vec<Result<Link, DbError>> = addresses.iter().map(|a| Link::open(a, folder)).collect();
        let age: Vec<Option<(i64, i64)>> = links.iter_mut().map(|l| { let l = l.as_mut().ok()?; Some((l.n("epoch").ok()?, l.n("seq").ok()?)) }).collect();
        let Some(active) = (0..links.len()).filter(|i| age[*i].is_some()).max_by_key(|i| (age[*i], std::cmp::Reverse(*i))) else {
            return Err(links.iter().zip(&addresses).filter_map(|(l, a)| l.as_ref().err().map(|e| format!("{}: {}", shown(a), e.text))).collect::<Vec<_>>().join("; "));
        };
        let mut link = links.swap_remove(active).map_err(|e| e.text)?;
        let alone = addresses.len() > 1 && age.iter().any(Option::is_none);
        (|| {
            if link.get("cluster")?.is_empty() { link.set("cluster", &crate::secret::token()[..32])? }
            // The other one may have newer data that nobody can see now; from here on this one counts.
            if alone { let e = link.n("epoch")? + 1; link.set("epoch", &e.to_string())? }
            Ok(())
        })().map_err(|e: DbError| e.text)?;
        let status = Status { standby: if addresses.len() > 1 { "connecting" } else { "none" }, behind: 0, note: String::new() };
        Ok(Db { folder: folder.into(), addresses, active, link: RefCell::new(link), other: RefCell::new(None), log: RefCell::default(), lost: Cell::new(false), retry: Cell::new(0), status: RefCell::new(status) })
    }
    pub fn has_standby(&self) -> bool { self.addresses.len() > 1 }
    pub fn describe(&self) -> Value {
        let s = self.status.borrow();
        json!({ "active": shown(&self.addresses[self.active]), "standby": self.addresses.get(1 - self.active.min(1)).filter(|_| self.has_standby()).map(|a| shown(a)), "state": s.standby, "behind": s.behind, "note": s.note })
    }

    fn see<T>(&self, r: R<T>) -> R<T> { if r.as_ref().is_err_and(|e| e.lost) { self.lost.set(true) } r }
    pub fn execute(&self, sql: &str, a: impl Args) -> R<u64> {
        let p = a.vals();
        let n = self.see(self.link.borrow_mut().run(sql, &p))?.1;
        if self.has_standby() { self.log.borrow_mut().push((sql.into(), p)) }
        Ok(n)
    }
    /// The next number of a table; never given twice, also not after deleting.
    pub fn next(&self, table: &str) -> R<i64> {
        let n = number(self, "SELECT value FROM counters WHERE name = ?1", [table])? + 1;
        if n == 1 { self.execute("INSERT INTO counters (name, value) VALUES (?1, 1)", [table])?; } else { self.execute("UPDATE counters SET value = ?2 WHERE name = ?1", params![table, n])?; }
        Ok(n)
    }

    /// All of `work` or nothing. A refusal (not an error of ours) keeps what was written.
    pub fn work<T>(&mut self, work: &dyn Fn(&Db) -> Result<T, Fail>) -> Result<T, Fail> {
        for again in [true, false] {
            self.lost.set(false);
            self.log.borrow_mut().clear();
            let r = self.once(work);
            if !self.lost.get() { return r }
            if !again { return r }
            self.recover()?;
        }
        unreachable!()
    }
    fn once<T>(&self, work: &dyn Fn(&Db) -> Result<T, Fail>) -> Result<T, Fail> {
        self.see(self.link.borrow_mut().begin())?;
        let r = work(self);
        let keep = !matches!(&r, Err(Fail(500, _)));
        let written = if keep { self.see(self.journal()) } else { Ok(()) };
        self.see(self.link.borrow_mut().end(keep && written.is_ok()))?;
        written?;
        r
    }
    fn journal(&self) -> R<()> {
        let log = std::mem::take(&mut *self.log.borrow_mut());
        if log.is_empty() { return Ok(()) }
        let mut l = self.link.borrow_mut();
        let mut seq = l.n("seq")?;
        for (sql, p) in &log {
            seq += 1;
            l.run("INSERT INTO journal (seq, body) VALUES (?1, ?2)", &[seq.into(), pack(sql, p).into()])?;
        }
        l.set("seq", &seq.to_string())
    }

    /// The connection broke: the same database again, else the standby takes over.
    fn recover(&mut self) -> Result<(), Fail> {
        let first = match Link::open(&self.addresses[self.active], &self.folder) {
            Ok(l) => { self.link = RefCell::new(l); return Ok(()) }
            Err(e) => e,
        };
        if !self.has_standby() { return Err(Fail(503, format!("database: {}", first.text))) }
        let id = 1 - self.active;
        let mut l = Link::open(&self.addresses[id], &self.folder).map_err(|e| Fail(503, format!("database: {}; {}", first.text, e.text)))?;
        if l.n("seq")? == 0 && l.n("epoch")? == 0 { return Err(Fail(503, format!("database: {}; the standby is empty", first.text))) }
        let e = l.n("epoch")? + 1;
        l.set("epoch", &e.to_string())?;
        *self.other.borrow_mut() = None;
        self.active = id;
        self.link = RefCell::new(l);
        *self.status.borrow_mut() = Status { standby: "lost", behind: 0, note: format!("{} {}", crate::local_time(), first.text) };
        eprintln!("database: the standby has taken over ({})", first.text);
        Ok(())
    }

    /// Carries what is new to the standby; called again and again. True when something happened.
    pub fn follow(&self) -> bool {
        if !self.has_standby() || crate::now() < self.retry.get() { return false }
        match self.carry() {
            Ok(n) => n > 0,
            Err(e) => self.failed(e),
        }
    }
    fn failed(&self, e: DbError) -> bool {
        *self.other.borrow_mut() = None;
        self.retry.set(crate::now() + 5000);
        let mut s = self.status.borrow_mut();
        let news = s.standby != "lost" || s.note != e.text;
        *s = Status { standby: "lost", behind: s.behind, note: e.text };
        news
    }
    fn carry(&self) -> R<i64> {
        let mut other = self.other.borrow_mut();
        let to = match &mut *other { Some(l) => l, none => none.insert(Link::open(&self.addresses[1 - self.active], &self.folder)?) };
        let from = &mut *self.link.borrow_mut();
        let (cluster, epoch, seq) = (from.get("cluster")?, from.n("epoch")?, from.n("seq")?);
        let theirs = to.get("cluster")?;
        if !theirs.is_empty() && theirs != cluster { return Err(wrong("the standby holds the data of another station")) }
        let mine = to.n("seq")?;
        let least = from.run("SELECT seq FROM journal ORDER BY seq LIMIT 1", &[])?.0.first().map_or(i64::MAX, |r| if let Val::Int(i) = r[0].1 { i } else { i64::MAX });
        let mut moved = seq - mine;
        if theirs.is_empty() || to.n("epoch")? != epoch || mine > seq || (mine < seq && least > mine + 1) {
            // Not a continuation: everything anew.
            to.all(|to| {
                for t in TABLES.iter().map(|t| t.0).chain(LATER.iter().map(|t| t.1)).filter(|t| !OWN.contains(t)) {
                    to.run(&format!("DELETE FROM {t}"), &[])?;
                    for r in from.run(&format!("SELECT * FROM {t}"), &[])?.0 { to.insert(t, &r)? }
                }
                to.run("DELETE FROM journal", &[])?;
                to.set("cluster", &cluster)?;
                to.set("epoch", &epoch.to_string())?;
                to.set("seq", &seq.to_string())
            })?;
            moved = moved.max(1);
        } else if mine < seq {
            let rows = from.run("SELECT seq, body FROM journal WHERE seq > ?1 ORDER BY seq LIMIT 500", &[mine.into()])?.0;
            to.all(|to| {
                let mut last = mine;
                for r in &rows {
                    let (Val::Int(s), Val::Text(b)) = (&r[0].1, &r[1].1) else { return Err(wrong("the journal is damaged")) };
                    let (sql, p) = unpack(b)?;
                    to.run(&sql, &p)?;
                    last = *s;
                }
                to.set("seq", &last.to_string())
            })?;
            from.run("DELETE FROM journal WHERE seq <= ?1", &[(mine - 1000).into()])?;
        }
        let behind = seq - to.n("seq")?;
        *self.status.borrow_mut() = Status { standby: if behind == 0 { "ready" } else { "following" }, behind, note: String::new() };
        Ok(moved)
    }
    /// Changes the roles, once the standby has everything.
    pub fn switch(&mut self) -> Result<(), Fail> {
        while self.has_standby() && self.carry()? > 0 {}
        if self.status.borrow().standby != "ready" { return crate::fail(409, "standby-not-ready") }
        let l = self.other.borrow_mut().take().ok_or(Fail(409, "standby-not-ready".into()))?;
        let old = self.link.replace(l);
        *self.other.borrow_mut() = Some(old);
        self.active = 1 - self.active;
        Ok(())
    }
}

/// Follows for ever. Connecting may take long: it is done while others go on using the database.
pub fn follow_all(db: &std::sync::Mutex<Db>, news: &dyn Fn()) {
    let lock = || db.lock().unwrap_or_else(|e| e.into_inner());
    let place = { let d = lock(); (d.has_standby() && d.other.borrow().is_none() && crate::now() >= d.retry.get()).then(|| (d.active, d.addresses[1 - d.active].clone(), d.folder.clone())) };
    if let Some((active, address, folder)) = place {
        let l = Link::open(&address, &folder);
        let d = lock();
        if d.active == active {
            match l {
                Ok(l) => *d.other.borrow_mut() = Some(l),
                Err(e) => { d.failed(e); drop(d); return news() }
            }
        }
    }
    let moved = { let d = lock(); d.other.borrow().is_some() && d.follow() };
    if moved { news() }
}

/// Tries an address without changing anything there.
pub fn probe(address: &str, folder: &Path) -> Result<(), String> {
    let u = parse(address, folder)?;
    if u.kind == Kind::Sqlite { return Ok(()) }
    connect(&u).map(|_| ()).map_err(|e| e.text)
}

// ───────────── reading

fn read(c: &Db, sql: &str, a: impl Args) -> R<Vec<Row>> { let p = a.vals(); c.see(c.link.borrow_mut().run(sql, &p)).map(|r| r.0) }
/// Rows as JSON objects named by their columns; bytes stay out.
pub fn rows(c: &Db, sql: &str, a: impl Args) -> R<Vec<Value>> {
    Ok(read(c, sql, a)?.into_iter().map(|r| Value::Object(r.into_iter().map(|(n, v)| (n, match v { Val::Int(i) => json!(i), Val::Text(t) => json!(t), _ => Value::Null })).collect::<Map<_, _>>())).collect())
}
pub fn row(c: &Db, sql: &str, a: impl Args) -> R<Option<Value>> { Ok(rows(c, sql, a)?.into_iter().next()) }
pub fn number(c: &Db, sql: &str, a: impl Args) -> R<i64> { Ok(match read(c, sql, a)?.first().map(|r| &r[0].1) { Some(Val::Int(i)) => *i, _ => 0 }) }
pub fn blob(c: &Db, sql: &str, a: impl Args) -> R<Option<Vec<u8>>> { Ok(match read(c, sql, a)?.into_iter().next().map(|mut r| r.swap_remove(0).1) { Some(Val::Blob(b)) => Some(b), _ => None }) }
pub fn setting(c: &Db, name: &str) -> R<String> { Ok(row(c, "SELECT value FROM settings WHERE name = ?1", [name])?.and_then(|v| v["value"].as_str().map(String::from)).unwrap_or_default()) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marks_of_each_engine() {
        let p = [Val::Int(1), Val::Null, Val::Text("x".into())];
        let sql = "SELECT a FROM t WHERE a = ?1 AND b = ?3 AND c = '?1' AND d = ?2 AND e = ?1 ORDER BY a LIMIT 5";
        assert_eq!(translate(Kind::Postgres, sql, &p).0, "SELECT a FROM t WHERE a = $1 AND b = $2 AND c = '?1' AND d = NULL AND e = $3 ORDER BY a LIMIT 5");
        assert!(translate(Kind::MsSql, sql, &p).0.ends_with("e = @P3 ORDER BY a OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY"));
        assert_eq!(translate(Kind::MySql, sql, &p).1.len(), 3);
    }
    #[test]
    fn addresses() {
        let u = parse("mssql://sa:p%40ss%2F1@db.example:1500/station?trust=1", Path::new(".")).unwrap();
        assert_eq!((u.password.as_str(), u.port, u.trust), ("p@ss/1", Some(1500), true));
        assert_eq!(shown("mysql://me:secret@h/x"), "mysql://me@h/x");
        assert!(parse("oracle://a/b", Path::new(".")).is_err());
    }

    /// Changes reach the standby; it takes over with them; the first one comes back and learns.
    pub fn failover(folder: &Path, one: &str, two: &str) {
        let list = vec![one.to_string(), two.to_string()];
        let mut db = Db::open(folder, list.clone()).unwrap();
        let put = |n: &'static str| move |c: &Db| -> Result<i64, Fail> { let id = c.next("audit")?; c.execute("INSERT INTO audit (id, at, operator, action, detail) VALUES (?1, 'now', ?2, 'a', '한글 ?1')", params![id, n])?; Ok(id) };
        let count = |c: &Db| Ok(number(c, "SELECT count(*) FROM audit", ())?);
        db.work(&put("one")).unwrap();
        let photo = vec![0u8, 255, 7];
        db.work(&|c| { let id = c.next("people")?; c.execute("INSERT INTO people (id, pin, name, department, card, password, photo, consent, starts, ends, active) VALUES (?1, '1', 'n', '', '', ?2, ?3, ?2, '', '', 1)", params![id, Val::Null, photo.clone()])?; Ok(()) }).unwrap();
        while db.carry().unwrap() > 0 {}
        db.work(&put("two")).unwrap();
        while db.carry().unwrap() > 0 {}
        assert_eq!(db.status.borrow().standby, "ready");
        // An error of ours leaves nothing behind.
        assert!(db.work::<()>(&|c| { put("never")(c)?; Err(Fail(500, "x".into())) }).is_err());
        db.switch().unwrap();
        assert_eq!(db.active, 1);
        assert_eq!(db.work(&count).unwrap(), 2);
        assert_eq!(db.work(&|c| Ok(blob(c, "SELECT photo FROM people WHERE pin = '1'", ())?)).unwrap(), Some(photo.clone()));
        assert_eq!(db.work(&put("three")).unwrap(), 3);
        while db.carry().unwrap() > 0 {}
        drop(db);
        // The first one cannot be reached: the other goes on alone.
        let mut db = Db::open(folder, vec!["sqlite:no/such/folder/x.db".into(), two.into()]).unwrap();
        assert_eq!(db.work(&count).unwrap(), 3);
        db.work(&put("four")).unwrap();
        assert!(db.follow() && db.status.borrow().standby == "lost");
        drop(db);
        // It returns, older: it is brought up to date, not the other way round.
        let mut db = Db::open(folder, list).unwrap();
        assert_eq!(db.active, 1);
        while db.carry().unwrap() > 0 {}
        db.switch().unwrap();
        assert_eq!(db.work(&count).unwrap(), 4);
    }
    /// Databases of the first version, with people in them, one as the standby of the other.
    fn upgrade(folder: &Path, one: &str, two: &str) {
        let list = vec![one.to_string(), two.to_string()];
        let count = |c: &Db| Ok((number(c, "SELECT count(*) FROM people WHERE name = 'n' AND visitor IS NULL", ())?, number(c, "SELECT count(*) FROM zones", ())?));
        let people = {
            let mut db = Db::open(folder, list.clone()).unwrap();
            db.work(&|c| { c.execute("INSERT INTO people (id, pin, name, department, card, starts, ends, active) VALUES (?1, '1', 'n', '', '', '', '', 1)", params![c.next("people")?])?; Ok(()) }).unwrap();
            while db.carry().unwrap() > 0 {}
            db.work(&count).unwrap().0
        };
        for a in &list {
            let mut l = Link::open(a, folder).unwrap();
            for (_, t, _) in LATER { l.e.plain(&format!("DROP TABLE {t}")).unwrap() }
            for (t, c, _) in COLUMNS { l.e.plain(&format!("ALTER TABLE {t} DROP COLUMN {c}")).unwrap() }
            l.set("schema", "1").unwrap();
        }
        let mut db = Db::open(folder, list).unwrap();
        assert_eq!(db.work(&count).unwrap(), (people, 0));
        db.work(&|c| { c.execute("INSERT INTO zones (id, name, kind, config, state, since) VALUES (?1, 'z', 'area', '{}', '', '')", params![c.next("zones")?])?; Ok(()) }).unwrap();
        while db.carry().unwrap() > 0 {}
        db.switch().unwrap();
        assert_eq!(db.work(&count).unwrap(), (people, 1));
    }
    #[test]
    fn older_databases_go_on() {
        let d = tempfile::tempdir().unwrap();
        upgrade(d.path(), "sqlite:a.db", "sqlite:b.db");
    }
    #[test]
    fn standby_takes_over() {
        let d = tempfile::tempdir().unwrap();
        failover(d.path(), "sqlite:a.db", "sqlite:b.db");
    }
    /// While running: the active database disappears between two requests.
    #[test]
    fn takes_over_while_running() {
        let d = tempfile::tempdir().unwrap();
        let mut db = Db::open(d.path(), vec!["sqlite:a.db".into(), "sqlite:b.db".into()]).unwrap();
        db.work(&|c| Ok(c.next("audit")?)).unwrap();
        while db.carry().unwrap() > 0 {}
        db.addresses[0] = "sqlite:no/such/folder/x.db".into();
        struct Dead;
        impl Engine for Dead { fn run(&mut self, _: &str, _: Vec<Val>) -> R<(Vec<Row>, u64)> { Err(gone("cut")) } fn plain(&mut self, _: &str) -> R<()> { Err(gone("cut")) } }
        db.link.borrow_mut().e = Box::new(Dead);
        assert_eq!(db.work(&|c| Ok(c.next("audit")?)).unwrap(), 2);
        assert_eq!(db.active, 1);
    }
    /// With real servers: STATION_TEST_DB="mysql://…  postgres://…  mssql://…" (empty databases).
    #[test]
    fn real_servers() {
        for a in std::env::var("STATION_TEST_DB").unwrap_or_default().split_whitespace() {
            let d = tempfile::tempdir().unwrap();
            println!("{}", shown(a));
            failover(d.path(), "sqlite:a.db", a);
            let d = tempfile::tempdir().unwrap();
            upgrade(d.path(), a, "sqlite:c.db");
        }
    }
}
