//! One way to talk to the five databases results can be kept in: SQLite, MySQL, MariaDB, PostgreSQL and
//! SQL Server. Statements are written once, with `?` for a value; what differs is told apart here.
use crate::error::{err, Error, Result};
use crate::scan::database::{self as db, Address, Trust};
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq)]
pub enum Val {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
}
impl Val {
    pub fn int(&self) -> i64 {
        match self { Val::Int(n) => *n, Val::Real(n) => *n as i64, Val::Text(t) => t.trim().parse().unwrap_or(0), Val::Null => 0 }
    }
    pub fn text(&self) -> String {
        match self { Val::Text(t) => t.clone(), Val::Int(n) => n.to_string(), Val::Real(n) => n.to_string(), Val::Null => String::new() }
    }
    pub fn real(&self) -> Option<f64> {
        match self { Val::Real(n) => Some(*n), Val::Int(n) => Some(*n as f64), _ => None }
    }
    fn size(&self) -> usize {
        match self { Val::Text(t) => t.len(), _ => 8 }
    }
}
impl From<i64> for Val { fn from(n: i64) -> Val { Val::Int(n) } }
impl From<Option<i64>> for Val { fn from(n: Option<i64>) -> Val { n.map_or(Val::Null, Val::Int) } }
impl From<Option<f64>> for Val { fn from(n: Option<f64>) -> Val { n.map_or(Val::Null, Val::Real) } }
// No database but SQLite takes a character 0 in a text.
impl From<&str> for Val { fn from(t: &str) -> Val { Val::Text(t.replace('\0', "")) } }
impl From<&String> for Val { fn from(t: &String) -> Val { t.as_str().into() } }
impl From<String> for Val { fn from(t: String) -> Val { t.as_str().into() } }

pub type Row = Vec<Val>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind { Sqlite, Mysql, Postgres, Mssql }
impl Kind {
    pub fn read(name: &str) -> Option<Kind> {
        Some(match name { "sqlite" => Kind::Sqlite, "mysql" | "mariadb" => Kind::Mysql, "postgres" => Kind::Postgres, "mssql" => Kind::Mssql, _ => return None })
    }
}

/// What a column holds; each database has its own word for it.
#[derive(Clone, Copy)]
pub enum Col { Key(u16), Words(u16), Long, Int, Real }
impl Col {
    fn word(self, k: Kind) -> String {
        match (self, k) {
            (Col::Int, Kind::Sqlite) => "INTEGER".into(),
            (Col::Int, _) => "BIGINT".into(),
            (Col::Real, Kind::Sqlite) => "REAL".into(),
            (Col::Real, Kind::Mysql) => "DOUBLE".into(),
            (Col::Real, Kind::Postgres) => "DOUBLE PRECISION".into(),
            (Col::Real, Kind::Mssql) => "FLOAT".into(),
            (Col::Long, Kind::Mysql) => "LONGTEXT".into(),
            (Col::Long, Kind::Mssql) => "NVARCHAR(MAX)".into(),
            (Col::Long, _) | (Col::Key(_) | Col::Words(_), Kind::Sqlite) => "TEXT".into(),
            (Col::Key(n) | Col::Words(n), Kind::Mssql) => format!("NVARCHAR({n})"),
            (Col::Key(n) | Col::Words(n), _) => format!("VARCHAR({n})"),
        }
    }
    /// A text as long as the column takes it. SQL Server counts in units of UTF-16.
    pub fn fit(self, v: Val) -> Val {
        match (self, v) {
            (Col::Key(n) | Col::Words(n), Val::Text(t)) if t.encode_utf16().count() > n as usize => {
                let mut left = n as usize - 1;
                let mut out: String = t.chars().take_while(|c| { let l = c.len_utf16(); let fine = l <= left; left = left.saturating_sub(l); fine }).collect();
                out.push('…');
                Val::Text(out)
            }
            (_, v) => v,
        }
    }
}

enum Way {
    Sqlite(rusqlite::Connection),
    Mysql(Box<mysql::Conn>),
    Postgres(Box<postgres::Client>),
    Mssql(tokio::runtime::Runtime, Box<db::Mssql>),
}
pub struct Link {
    way: Way,
    pub kind: Kind,
    /// Name and version of the server.
    pub program: String,
    pub encrypted: bool,
}

/// `?` as each database wants its values.
pub fn marked(sql: &str, k: Kind) -> String {
    let mark = match k { Kind::Postgres => "$", Kind::Mssql => "@P", _ => return sql.into() };
    let mut out = String::with_capacity(sql.len() + 16);
    let mut n = 0;
    for c in sql.chars() {
        if c == '?' { n += 1; out.push_str(mark); out.push_str(&n.to_string()) } else { out.push(c) }
    }
    out
}
/// Words to look for, for LIKE ? ESCAPE '!'.
pub fn like(words: &str) -> String {
    let mut out = String::from("%");
    for c in words.to_lowercase().chars() { if "!%_[".contains(c) { out.push('!') } out.push(c) }
    out.push('%');
    out
}

/// A value for PostgreSQL, which wants each as the type its column has.
#[derive(Debug)]
struct Pg<'a>(&'a Val);
impl postgres::types::ToSql for Pg<'_> {
    fn to_sql(&self, ty: &postgres::types::Type, out: &mut postgres::types::private::BytesMut) -> std::result::Result<postgres::types::IsNull, Box<dyn std::error::Error + Sync + Send>> {
        use postgres::types::{IsNull, Type};
        match self.0 {
            Val::Null => Ok(IsNull::Yes),
            Val::Int(n) if *ty == Type::INT4 => (i32::try_from(*n)?).to_sql(ty, out),
            Val::Int(n) if *ty == Type::FLOAT8 => (*n as f64).to_sql(ty, out),
            Val::Int(n) => n.to_sql(ty, out),
            Val::Real(n) => n.to_sql(ty, out),
            Val::Text(t) => t.to_sql(ty, out),
        }
    }
    fn accepts(_: &postgres::types::Type) -> bool { true }
    postgres::types::to_sql_checked!();
}

fn wrong(e: impl std::fmt::Display) -> Error {
    Error::new("db-sql", crate::util::clip(&e.to_string(), 600))
}
fn lite(e: rusqlite::Error) -> Error {
    use rusqlite::ErrorCode::*;
    match e.sqlite_error_code() {
        Some(DatabaseBusy | DatabaseLocked) => Error::new("busy", e),
        Some(NotADatabase) => Error::new("db-file", e),
        Some(CannotOpen | ReadOnly | DiskFull | PermissionDenied | SystemIoFailure | DatabaseCorrupt) => Error::new("storage", e),
        _ => wrong(e),
    }
}
fn my(e: mysql::Error) -> Error {
    if matches!(e, mysql::Error::IoError(_) | mysql::Error::CodecError(_)) { Error::new("closed", e) } else { wrong(e) }
}
fn pg(e: postgres::Error) -> Error {
    let gone = e.is_closed() || std::error::Error::source(&e).is_some_and(|s| s.is::<std::io::Error>());
    let text = db::postgres_said(e);
    if gone { Error::new("closed", text) } else { wrong(text) }
}
fn ms(e: tiberius::error::Error) -> Error {
    if matches!(e, tiberius::error::Error::Io { .. }) { Error::new("closed", e) } else { wrong(e) }
}

/// Longer than this no statement of ours takes, unless the server hangs.
const PATIENCE: Duration = Duration::from_secs(60);

impl Link {
    pub fn file(path: &Path) -> Result<Link> {
        let c = rusqlite::Connection::open(path).map_err(lite)?;
        c.busy_timeout(Duration::from_secs(10)).map_err(lite)?;
        // The first reading tells whether it is a database at all.
        c.query_row("SELECT COUNT(*) FROM sqlite_master", [], |_| Ok(())).map_err(lite)?;
        // The plain journal also works in a folder that computers share.
        c.execute_batch("PRAGMA foreign_keys=OFF; PRAGMA trusted_schema=OFF;").map_err(lite)?;
        Ok(Link { way: Way::Sqlite(c), kind: Kind::Sqlite, program: format!("SQLite {}", rusqlite::version()), encrypted: false })
    }
    pub fn server(at: &Address, password: &str, trust: &Trust) -> Result<Link> {
        let _ = (*crate::http::crypto()).clone().install_default();
        // As for the checks: without encryption only inside a private network.
        let plain = crate::scan::network::private(&at.host);
        let (way, kind, encrypted, ask) = match at.engine {
            "postgres" => { let (c, s) = db::postgres_client(at, password, trust, plain, "-c statement_timeout=60000 -c lock_timeout=10000 -c client_min_messages=warning")?; (Way::Postgres(Box::new(c)), Kind::Postgres, s, "SHOW server_version") }
            "mysql" => { let (c, s) = db::mysql_conn(at, password, trust, plain)?; (Way::Mysql(Box::new(c)), Kind::Mysql, s, "SELECT version()") }
            "mssql" => { let (rt, c) = db::mssql_client(at, password, trust, false)?; (Way::Mssql(rt, Box::new(c)), Kind::Mssql, true, "SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(40))") }
            other => return err("data", other),
        };
        let mut l = Link { way, kind, program: String::new(), encrypted };
        if kind == Kind::Mysql { l.run("SET NAMES utf8mb4")? }
        if kind == Kind::Mssql { l.run("SET XACT_ABORT ON")? }
        let version = l.ask(ask, &[])?.first().map(|r| r[0].text()).unwrap_or_default();
        let name = match kind { Kind::Postgres => "PostgreSQL", Kind::Mssql => "SQL Server", _ if version.to_lowercase().contains("mariadb") => "MariaDB", _ => "MySQL" };
        l.program = format!("{name} {}", version.strip_prefix("5.5.5-").unwrap_or(&version).split([' ', '-']).next().unwrap_or(""));
        Ok(l)
    }
    /// A statement without values and without an answer.
    pub fn run(&mut self, sql: &str) -> Result<()> {
        use mysql::prelude::Queryable;
        match &mut self.way {
            Way::Sqlite(c) => c.execute_batch(sql).map_err(lite),
            Way::Mysql(c) => c.query_drop(sql).map_err(my),
            Way::Postgres(c) => c.batch_execute(sql).map_err(pg),
            Way::Mssql(rt, c) => rt.block_on(async { tokio::time::timeout(PATIENCE, async { c.simple_query(sql).await.map_err(ms)?.into_results().await.map_err(ms).map(|_| ()) }).await.map_err(|_| Error::new("timeout", "SQL Server"))? }),
        }
    }
    /// Changes something; how many rows.
    pub fn exec(&mut self, sql: &str, v: &[Val]) -> Result<u64> {
        use mysql::prelude::Queryable;
        let sql = marked(sql, self.kind);
        match &mut self.way {
            Way::Sqlite(c) => c.prepare_cached(&sql).and_then(|mut q| q.execute(rusqlite::params_from_iter(v.iter().map(own)))).map(|n| n as u64).map_err(lite),
            Way::Mysql(c) => { c.exec_drop(sql, mysql::Params::Positional(v.iter().map(theirs).collect())).map_err(my)?; Ok(c.affected_rows()) }
            Way::Postgres(c) => { let l: Vec<Pg> = v.iter().map(Pg).collect(); c.execute(&sql, &l.iter().map(|p| p as &(dyn postgres::types::ToSql + Sync)).collect::<Vec<_>>()).map_err(pg) }
            Way::Mssql(rt, c) => rt.block_on(async { tokio::time::timeout(PATIENCE, async { Ok::<_, Error>(bound(&sql, v).execute(c).await.map_err(ms)?.total()) }).await.map_err(|_| Error::new("timeout", "SQL Server"))? }),
        }
    }
    pub fn ask(&mut self, sql: &str, v: &[Val]) -> Result<Vec<Row>> {
        use mysql::prelude::Queryable;
        let sql = marked(sql, self.kind);
        match &mut self.way {
            Way::Sqlite(c) => {
                use rusqlite::types::ValueRef::*;
                let mut q = c.prepare(&sql).map_err(lite)?;
                let n = q.column_count();
                let l = q.query_map(rusqlite::params_from_iter(v.iter().map(own)), |r| (0..n).map(|i| Ok(match r.get_ref(i)? { Null => Val::Null, Integer(n) => Val::Int(n), Real(n) => Val::Real(n), Text(t) | Blob(t) => Val::Text(String::from_utf8_lossy(t).into_owned()) })).collect()).map_err(lite)?;
                l.collect::<rusqlite::Result<_>>().map_err(lite)
            }
            Way::Mysql(c) => {
                use mysql::Value::*;
                let l: Vec<mysql::Row> = c.exec(sql, mysql::Params::Positional(v.iter().map(theirs).collect())).map_err(my)?;
                Ok(l.into_iter().map(|r| r.unwrap().into_iter().map(|v| match v { NULL => Val::Null, Int(n) => Val::Int(n), UInt(n) => Val::Int(n as i64), Float(n) => Val::Real(n.into()), Double(n) => Val::Real(n), Bytes(b) => Val::Text(String::from_utf8_lossy(&b).into_owned()), v => Val::Text(v.as_sql(true)) }).collect()).collect())
            }
            Way::Postgres(c) => {
                use postgres::types::Type;
                let l: Vec<Pg> = v.iter().map(Pg).collect();
                let l = c.query(&sql, &l.iter().map(|p| p as &(dyn postgres::types::ToSql + Sync)).collect::<Vec<_>>()).map_err(pg)?;
                Ok(l.iter().map(|r| r.columns().iter().enumerate().map(|(i, c)| {
                    let null = |v: Option<Val>| v.unwrap_or(Val::Null);
                    match *c.type_() {
                        Type::INT8 => null(r.get::<_, Option<i64>>(i).map(Val::Int)),
                        Type::INT4 => null(r.get::<_, Option<i32>>(i).map(|n| Val::Int(n.into()))),
                        Type::FLOAT8 => null(r.get::<_, Option<f64>>(i).map(Val::Real)),
                        _ => null(r.try_get::<_, Option<String>>(i).ok().flatten().map(Val::Text)),
                    }
                }).collect()).collect())
            }
            Way::Mssql(rt, c) => rt.block_on(async {
                tokio::time::timeout(PATIENCE, async {
                    use tiberius::ColumnData::*;
                    let rows = bound(&sql, v).query(c).await.map_err(ms)?.into_first_result().await.map_err(ms)?;
                    Ok::<_, Error>(rows.into_iter().map(|r| r.into_iter().map(|v| match v { I64(Some(n)) => Val::Int(n), I32(Some(n)) => Val::Int(n.into()), I16(Some(n)) => Val::Int(n.into()), U8(Some(n)) => Val::Int(n.into()), F64(Some(n)) => Val::Real(n), F32(Some(n)) => Val::Real(n.into()), String(Some(t)) => Val::Text(t.into_owned()), _ => Val::Null }).collect()).collect())
                }).await.map_err(|_| Error::new("timeout", "SQL Server"))?
            }),
        }
    }
    /// All of it or nothing.
    pub fn together<T>(&mut self, work: impl FnOnce(&mut Link) -> Result<T>) -> Result<T> {
        let (begin, commit, back) = match self.kind { Kind::Sqlite => ("BEGIN IMMEDIATE", "COMMIT", "ROLLBACK"), Kind::Mssql => ("BEGIN TRANSACTION", "COMMIT TRANSACTION", "IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION"), _ => ("BEGIN", "COMMIT", "ROLLBACK") };
        self.run(begin)?;
        match work(self) {
            Ok(v) => { self.run(commit)?; Ok(v) }
            Err(e) => { let _ = self.run(back); Err(e) }
        }
    }
    /// Many rows, some at a time: every database has a limit of its own for one statement.
    pub fn insert(&mut self, table: &str, columns: &[(&str, Col)], rows: Vec<Row>) -> Result<()> {
        let most = (2000 / columns.len()).min(100);
        let names = columns.iter().map(|c| c.0).collect::<Vec<_>>().join(", ");
        let one = format!("({})", vec!["?"; columns.len()].join(", "));
        let mut rows = rows.into_iter().map(|r| r.into_iter().zip(columns).map(|(v, c)| c.1.fit(v)).collect::<Row>()).peekable();
        while rows.peek().is_some() {
            let (mut n, mut size, mut all) = (0, 0, Vec::new());
            while let Some(r) = rows.next_if(|r| n == 0 || (n < most && size + r.iter().map(Val::size).sum::<usize>() < 1 << 20)) {
                n += 1;
                size += r.iter().map(Val::size).sum::<usize>();
                all.extend(r);
            }
            self.exec(&format!("INSERT INTO {table}({names}) VALUES {}", vec![one.as_str(); n].join(", ")), &all)?;
        }
        Ok(())
    }
    pub fn create(&mut self, table: &str, columns: &[(&str, Col)], key: &str) -> Result<()> {
        let body = columns.iter().map(|(n, c)| format!("{n} {}{}", c.word(self.kind), if matches!(c, Col::Key(_)) { " NOT NULL" } else { "" })).collect::<Vec<_>>().join(", ");
        let sql = match self.kind {
            Kind::Mssql => format!("IF OBJECT_ID(N'{table}', N'U') IS NULL CREATE TABLE {table}({body}, PRIMARY KEY({key}))"),
            Kind::Mysql => format!("CREATE TABLE IF NOT EXISTS {table}({body}, PRIMARY KEY({key})) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"),
            _ => format!("CREATE TABLE IF NOT EXISTS {table}({body}, PRIMARY KEY({key}))"),
        };
        self.run(&sql)
    }
    /// A part of a sorted answer.
    pub fn page(&self, limit: u32, offset: u32) -> String {
        if self.kind == Kind::Mssql { format!(" OFFSET {offset} ROWS FETCH NEXT {limit} ROWS ONLY") } else { format!(" LIMIT {limit} OFFSET {offset}") }
    }
}
fn own(v: &Val) -> rusqlite::types::Value {
    use rusqlite::types::Value::*;
    match v { Val::Null => Null, Val::Int(n) => Integer(*n), Val::Real(n) => Real(*n), Val::Text(t) => Text(t.clone()) }
}
fn theirs(v: &Val) -> mysql::Value {
    match v { Val::Null => mysql::Value::NULL, Val::Int(n) => mysql::Value::Int(*n), Val::Real(n) => mysql::Value::Double(*n), Val::Text(t) => mysql::Value::Bytes(t.clone().into_bytes()) }
}
fn bound<'a>(sql: &'a str, v: &'a [Val]) -> tiberius::Query<'a> {
    let mut q = tiberius::Query::new(sql);
    for x in v { match x { Val::Null => q.bind(Option::<&str>::None), Val::Int(n) => q.bind(*n), Val::Real(n) => q.bind(*n), Val::Text(t) => q.bind(t.as_str()) } }
    q
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn statements_are_told_as_each_database_wants_them() {
        let q = "SELECT a FROM t WHERE b=? AND c LIKE ? ESCAPE '!'";
        assert_eq!(marked(q, Kind::Mysql), q);
        assert_eq!(marked(q, Kind::Postgres), "SELECT a FROM t WHERE b=$1 AND c LIKE $2 ESCAPE '!'");
        assert_eq!(marked(q, Kind::Mssql), "SELECT a FROM t WHERE b=@P1 AND c LIKE @P2 ESCAPE '!'");
        assert_eq!(like("50%_[A]!"), "%50!%!_![a]!!%");
    }
    #[test]
    fn a_text_fits_its_column() {
        assert_eq!(Col::Words(4).fit("가나다라마".into()), Val::Text("가나다…".into()));
        assert_eq!(Col::Words(4).fit("🔒🔒🔒".into()), Val::Text("🔒…".into()));
        assert_eq!(Col::Long.fit("가나다라마".into()), Val::Text("가나다라마".into()));
        assert_eq!(Val::from("a\0b"), Val::Text("ab".into()));
    }
}
