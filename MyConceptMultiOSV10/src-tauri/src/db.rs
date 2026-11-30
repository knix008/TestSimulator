//! Workspace storage in a database (Settings › Database): SQLite (the default, a file in
//! Documents/MyConcept), MariaDB, MySQL, PostgreSQL (sqlx) or Microsoft SQL Server (tiberius).
//!
//! Tables (created on first use, the same in every database):
//!   myconcept_workspaces (id, name, meta, meta_revision, meta_client, revision, updated, deleted)
//!   myconcept_pages      (workspace, id, title, data, history, revision, client, updated, deleted)
//!   myconcept_files      (workspace, id, name, mime, size, data, revision, client, deleted)
//!   myconcept_presence   (workspace, client, member, name, color, page, seen)
//!
//! A page is one row (its JSON as the app keeps it), so an autosave writes only the pages that
//! changed. Every save bumps the workspace's `revision` and stamps the rows it wrote with it and with
//! the writing client's id; deleted pages and files stay as tombstones (deleted = 1). Another window or
//! another person on the same database asks for "rows newer than revision N not written by me"
//! (changes_since) every few seconds: that is the live sync. Presence rows say who is where.
use crate::tr;
use serde::{Deserialize, Serialize};
use sqlx::any::{install_default_drivers, AnyPoolOptions};
use sqlx::{AnyPool, Row};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, Once, OnceLock};
use std::time::Duration;

pub const WORKSPACES: &str = "myconcept_workspaces";
pub const PAGES: &str = "myconcept_pages";
pub const FILES: &str = "myconcept_files";
pub const PRESENCE: &str = "myconcept_presence";
/// Seconds a presence row counts as "here".
pub const PRESENCE_SECONDS: i64 = 30;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DbConfig {
    /// "sqlite" | "mariadb" | "mysql" | "postgres" | "mssql"
    pub kind: String,
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub database: Option<String>,
    #[serde(default)]
    pub user: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    /// SQLite database file (absolute path).
    #[serde(default)]
    pub file: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    Sqlite,
    MySql,
    Postgres,
    MsSql,
}

impl Dialect {
    pub fn default_port(self) -> u16 {
        match self {
            Dialect::Postgres => 5432,
            Dialect::MsSql => 1433,
            _ => 3306,
        }
    }
}

/// One page as stored: its JSON (`data`) and its history snapshots (JSON array).
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PageRow {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub data: String,
    #[serde(default)]
    pub history: String,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub revision: i64,
}

/// An uploaded file (a data URL), stored once per workspace.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileRow {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub mime: String,
    #[serde(default)]
    pub size: i64,
    #[serde(default)]
    pub data: String,
    #[serde(default)]
    pub deleted: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSummary {
    pub id: String,
    pub name: String,
    /// Seconds since 1970 of the last save.
    pub updated: i64,
    pub revision: i64,
    pub pages: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoadedWorkspace {
    pub id: String,
    pub name: String,
    pub meta: String,
    pub revision: i64,
    pub pages: Vec<PageRow>,
    pub files: Vec<FileRow>,
}

/// What a save writes. `meta` only when it changed; `full` replaces the whole workspace (pages and
/// files not listed become tombstones).
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SaveRequest {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub meta: Option<String>,
    #[serde(default)]
    pub full: bool,
    #[serde(default)]
    pub pages: Vec<PageRow>,
    #[serde(default)]
    pub deleted: Vec<String>,
    #[serde(default)]
    pub files: Vec<FileRow>,
    #[serde(default)]
    pub deleted_files: Vec<String>,
    #[serde(default)]
    pub client: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub revision: i64,
}

/// Rows other clients wrote after `since`.
#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    pub revision: i64,
    /// The workspace's meta and name when another client changed them.
    pub meta: Option<String>,
    pub name: Option<String>,
    pub pages: Vec<PageRow>,
    pub files: Vec<FileRow>,
    /// The workspace was deleted from the database.
    pub gone: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    pub workspace: String,
    pub client: String,
    #[serde(default)]
    pub member: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub page: String,
    #[serde(default)]
    pub seen: i64,
}

/// Percent-encodes everything except unreserved characters (and `keep`).
pub fn encode(text: &str, keep: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        let c = byte as char;
        if c.is_ascii_alphanumeric() || "-._~".contains(c) || keep.contains(c) {
            out.push(c);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

impl DbConfig {
    pub fn dialect(&self) -> Result<Dialect, String> {
        match self.kind.as_str() {
            "sqlite" | "sqlite3" => Ok(Dialect::Sqlite),
            "mariadb" | "mysql" => Ok(Dialect::MySql),
            "postgres" | "postgresql" => Ok(Dialect::Postgres),
            "mssql" | "sqlserver" => Ok(Dialect::MsSql),
            other => Err(tr!("지원하지 않는 DB 종류입니다: {other}", "Unsupported database type: {other}")),
        }
    }

    /// Connection URL (never shown to the user: it may hold the password).
    pub fn url(&self) -> Result<String, String> {
        let dialect = self.dialect()?;
        if dialect == Dialect::Sqlite {
            let file = self.file.as_deref().map(str::trim).filter(|f| !f.is_empty()).ok_or_else(|| tr!("SQLite 파일 경로가 없습니다.", "The SQLite file path is missing."))?;
            // "sqlite:" + path (not "sqlite://", which would make a drive letter the URL host).
            return Ok(format!("sqlite:{}?mode=rwc", encode(&file.replace('\\', "/"), "/:")));
        }
        let host = self.host.as_deref().map(str::trim).filter(|h| !h.is_empty()).unwrap_or("localhost");
        let port = self.port.unwrap_or(dialect.default_port());
        let user = self.user.as_deref().unwrap_or("");
        let credentials = match self.password.as_deref() {
            Some(password) if !password.is_empty() => format!("{}:{}@", encode(user, ""), encode(password, "")),
            _ if !user.is_empty() => format!("{}@", encode(user, "")),
            _ => String::new(),
        };
        let scheme = match dialect {
            Dialect::Postgres => "postgres",
            Dialect::MsSql => "mssql",
            _ => "mysql",
        };
        let database = self.database.as_deref().map(str::trim).unwrap_or("");
        Ok(format!("{scheme}://{credentials}{host}:{port}/{}", encode(database, "")))
    }

    /// Where the data goes, for messages (no password).
    pub fn describe(&self) -> String {
        match self.dialect() {
            Ok(Dialect::Sqlite) => format!("SQLite {}", self.file.as_deref().unwrap_or("")),
            _ => format!(
                "{} {}@{}:{}/{}",
                self.kind,
                self.user.as_deref().unwrap_or(""),
                self.host.as_deref().unwrap_or("localhost"),
                self.port.map(|p| p.to_string()).unwrap_or_default(),
                self.database.as_deref().unwrap_or("")
            ),
        }
    }
}

/// `?` placeholders → `$1, $2, …` for PostgreSQL, `@P1, @P2, …` for SQL Server.
pub fn placeholders(sql: &str, dialect: Dialect) -> String {
    let prefix = match dialect {
        Dialect::Postgres => "$",
        Dialect::MsSql => "@P",
        _ => return sql.to_string(),
    };
    let mut out = String::new();
    let mut n = 0;
    for c in sql.chars() {
        if c == '?' {
            n += 1;
            out.push_str(&format!("{prefix}{n}"));
        } else {
            out.push(c);
        }
    }
    out
}

/// CREATE TABLE statements for a dialect (each safe to run again).
pub fn schema(dialect: Dialect) -> Vec<String> {
    // (table, columns, primary key)
    let tables: [(&str, &str, &str); 4] = [
        (WORKSPACES, "id {K}, name {S500}, meta {T}, meta_revision {I}, meta_client {K}, revision {I}, updated {I}, deleted {I}", "id"),
        (PAGES, "workspace {K}, id {K}, title {S1000}, data {T}, history {T}, revision {I}, client {K}, updated {I}, deleted {I}", "workspace, id"),
        (FILES, "workspace {K}, id {K}, name {S500}, mime {S200}, size {I}, data {T}, revision {I}, client {K}, deleted {I}", "workspace, id"),
        (PRESENCE, "workspace {K}, client {K}, member {K}, name {S200}, color {S40}, page {K}, seen {I}", "workspace, client"),
    ];
    let (key, text, int, varchar) = match dialect {
        Dialect::MsSql => ("NVARCHAR(64) NOT NULL", "NVARCHAR(MAX) NOT NULL", "BIGINT NOT NULL", "NVARCHAR"),
        Dialect::MySql => ("VARCHAR(64) NOT NULL", "LONGTEXT NOT NULL", "BIGINT NOT NULL", "VARCHAR"),
        Dialect::Postgres => ("VARCHAR(64) NOT NULL", "TEXT NOT NULL", "BIGINT NOT NULL", "VARCHAR"),
        Dialect::Sqlite => ("TEXT NOT NULL", "TEXT NOT NULL", "INTEGER NOT NULL", "VARCHAR"),
    };
    tables
        .iter()
        .map(|(table, columns, pk)| {
            let columns = columns
                .replace("{K}", key)
                .replace("{T}", text)
                .replace("{I}", int)
                .replace("{S1000}", &format!("{varchar}(1000) NOT NULL"))
                .replace("{S500}", &format!("{varchar}(500) NOT NULL"))
                .replace("{S200}", &format!("{varchar}(200) NOT NULL"))
                .replace("{S40}", &format!("{varchar}(40) NOT NULL"));
            match dialect {
                // No CREATE TABLE IF NOT EXISTS in SQL Server; NVARCHAR keeps Korean text as Unicode.
                Dialect::MsSql => format!("IF OBJECT_ID(N'{table}', N'U') IS NULL CREATE TABLE {table} ({columns}, PRIMARY KEY ({pk}))"),
                Dialect::MySql => format!("CREATE TABLE IF NOT EXISTS {table} ({columns}, PRIMARY KEY ({pk})) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"),
                _ => format!("CREATE TABLE IF NOT EXISTS {table} ({columns}, PRIMARY KEY ({pk}))"),
            }
        })
        .collect()
}

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Values bound to `?` placeholders.
#[derive(Debug, Clone)]
pub enum P {
    S(String),
    I(i64),
}

impl From<&str> for P {
    fn from(value: &str) -> Self {
        P::S(value.to_string())
    }
}
impl From<String> for P {
    fn from(value: String) -> Self {
        P::S(value)
    }
}
impl From<&String> for P {
    fn from(value: &String) -> Self {
        P::S(value.clone())
    }
}
impl From<i64> for P {
    fn from(value: i64) -> Self {
        P::I(value)
    }
}

/// How a result column is read.
#[derive(Debug, Clone, Copy)]
pub enum K {
    Text,
    Int,
}

#[derive(Debug, Clone, PartialEq)]
pub enum V {
    S(String),
    I(i64),
}

impl V {
    fn s(&self) -> String {
        match self {
            V::S(s) => s.clone(),
            V::I(i) => i.to_string(),
        }
    }
    fn i(&self) -> i64 {
        match self {
            V::I(i) => *i,
            V::S(s) => s.trim().parse().unwrap_or(0),
        }
    }
}

// ───────────────────────── connections

static DRIVERS: Once = Once::new();
static POOLS: OnceLock<Mutex<HashMap<String, AnyPool>>> = OnceLock::new();
static READY: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

fn unreachable(config: &DbConfig, error: &dyn std::fmt::Display) -> String {
    tr!("DB에 연결할 수 없습니다 ({}): {error}", "Could not connect to the database ({}): {error}", config.describe())
}

fn failed(config: &DbConfig, error: &dyn std::fmt::Display) -> String {
    tr!("DB 작업 실패 ({}): {error}", "Database operation failed ({}): {error}", config.describe())
}

/// A pool per connection URL, kept for the life of the program (autosave writes often).
async fn pool(config: &DbConfig) -> Result<AnyPool, String> {
    DRIVERS.call_once(install_default_drivers);
    let url = config.url()?;
    if let Some(pool) = POOLS.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner()).get(&url) {
        return Ok(pool.clone());
    }
    if config.dialect()? == Dialect::Sqlite {
        if let Some(parent) = config.file.as_deref().map(std::path::Path::new).and_then(|p| p.parent()) {
            let _ = std::fs::create_dir_all(parent);
        }
    }
    let pool = AnyPoolOptions::new()
        .max_connections(3)
        .acquire_timeout(Duration::from_secs(10))
        .connect(&url)
        .await
        .map_err(|error| unreachable(config, &error))?;
    POOLS.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner()).insert(url, pool.clone());
    Ok(pool)
}

/// Forgets a cached pool (the settings changed, or a connection went bad).
pub async fn forget(config: &DbConfig) {
    let Ok(url) = config.url() else { return };
    let pool = POOLS.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner()).remove(&url);
    READY.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner()).remove(&url);
    if let Some(pool) = pool {
        pool.close().await;
    }
}

type MsClient = tiberius::Client<tokio_util::compat::Compat<tokio::net::TcpStream>>;

/// One transaction on any of the databases; every operation below is written once against it.
pub enum Session {
    Any(sqlx::Transaction<'static, sqlx::Any>, Dialect),
    Ms(MsClient),
}

/// Text of a column. Through the Any driver MySQL/MariaDB report LONGTEXT as BLOB, so bytes are
/// accepted too (stored as UTF-8).
fn any_text(row: &sqlx::any::AnyRow, index: usize) -> Result<String, sqlx::Error> {
    match row.try_get::<String, _>(index) {
        Ok(value) => Ok(value),
        Err(_) => {
            let bytes: Vec<u8> = row.try_get(index)?;
            String::from_utf8(bytes).map_err(|error| sqlx::Error::Decode(Box::new(error)))
        }
    }
}

fn any_int(row: &sqlx::any::AnyRow, index: usize) -> Result<i64, sqlx::Error> {
    row.try_get::<i64, _>(index)
        .or_else(|_| row.try_get::<i32, _>(index).map(i64::from))
        .or_else(|_| any_text(row, index).map(|s| s.trim().parse().unwrap_or(0)))
}

impl Session {
    pub async fn open(config: &DbConfig) -> Result<Session, String> {
        let dialect = config.dialect()?;
        let session = if dialect == Dialect::MsSql {
            Session::Ms(ms_connect(config).await?)
        } else {
            let pool = pool(config).await?;
            let tx = pool.begin().await.map_err(|error| unreachable(config, &error))?;
            Session::Any(tx, dialect)
        };
        let mut session = session;
        session.ensure_schema(config).await?;
        if let Session::Ms(client) = &mut session {
            client.simple_query("BEGIN TRANSACTION").await.map_err(|e| failed(config, &e))?.into_results().await.map_err(|e| failed(config, &e))?;
        }
        Ok(session)
    }

    fn dialect(&self) -> Dialect {
        match self {
            Session::Any(_, dialect) => *dialect,
            Session::Ms(_) => Dialect::MsSql,
        }
    }

    async fn ensure_schema(&mut self, config: &DbConfig) -> Result<(), String> {
        let url = config.url()?;
        let ready = READY.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner()).contains(&url);
        // SQL Server: a fresh connection every time, so the check is cheap enough to always run.
        if ready && self.dialect() != Dialect::MsSql {
            return Ok(());
        }
        for statement in schema(self.dialect()) {
            self.exec(config, &statement, &[]).await?;
        }
        READY.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner()).insert(url);
        Ok(())
    }

    pub async fn exec(&mut self, config: &DbConfig, sql: &str, params: &[P]) -> Result<u64, String> {
        let sql = placeholders(sql, self.dialect());
        match self {
            Session::Any(tx, _) => {
                let mut query = sqlx::query(&sql);
                for p in params {
                    query = match p {
                        P::S(s) => query.bind(s.clone()),
                        P::I(i) => query.bind(*i),
                    };
                }
                query.execute(&mut **tx).await.map(|r| r.rows_affected()).map_err(|e| failed(config, &e))
            }
            Session::Ms(client) => {
                let refs = ms_params(params);
                client.execute(sql, &refs).await.map(|r| r.total()).map_err(|e| failed(config, &e))
            }
        }
    }

    pub async fn fetch(&mut self, config: &DbConfig, sql: &str, params: &[P], kinds: &[K]) -> Result<Vec<Vec<V>>, String> {
        let sql = placeholders(sql, self.dialect());
        match self {
            Session::Any(tx, _) => {
                let mut query = sqlx::query(&sql);
                for p in params {
                    query = match p {
                        P::S(s) => query.bind(s.clone()),
                        P::I(i) => query.bind(*i),
                    };
                }
                let rows = query.fetch_all(&mut **tx).await.map_err(|e| failed(config, &e))?;
                rows.iter()
                    .map(|row| {
                        kinds
                            .iter()
                            .enumerate()
                            .map(|(i, k)| match k {
                                K::Text => any_text(row, i).map(V::S),
                                K::Int => any_int(row, i).map(V::I),
                            })
                            .collect::<Result<Vec<_>, _>>()
                    })
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| failed(config, &e))
            }
            Session::Ms(client) => {
                let refs = ms_params(params);
                let rows = client.query(sql, &refs).await.map_err(|e| failed(config, &e))?.into_first_result().await.map_err(|e| failed(config, &e))?;
                Ok(rows
                    .iter()
                    .map(|row| {
                        kinds
                            .iter()
                            .enumerate()
                            .map(|(i, k)| match k {
                                K::Text => V::S(row.try_get::<&str, _>(i).ok().flatten().unwrap_or("").to_string()),
                                K::Int => V::I(row.try_get::<i64, _>(i).ok().flatten().or_else(|| row.try_get::<i32, _>(i).ok().flatten().map(i64::from)).unwrap_or(0)),
                            })
                            .collect()
                    })
                    .collect())
            }
        }
    }

    pub async fn commit(self, config: &DbConfig) -> Result<(), String> {
        match self {
            Session::Any(tx, _) => tx.commit().await.map_err(|e| failed(config, &e)),
            Session::Ms(mut client) => {
                let done = match client.simple_query("COMMIT TRANSACTION").await {
                    Ok(stream) => stream.into_results().await.map(|_| ()),
                    Err(error) => Err(error),
                };
                client.close().await.ok();
                done.map_err(|e| failed(config, &e))
            }
        }
    }

    /// Ends without writing (a dropped sqlx transaction rolls back too; SQL Server rolls back when the
    /// connection closes inside a transaction).
    pub async fn rollback(self) {
        match self {
            Session::Any(tx, _) => {
                let _ = tx.rollback().await;
            }
            Session::Ms(mut client) => {
                if let Ok(stream) = client.simple_query("IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION").await {
                    let _ = stream.into_results().await;
                }
                client.close().await.ok();
            }
        }
    }
}

fn ms_params(params: &[P]) -> Vec<&dyn tiberius::ToSql> {
    params
        .iter()
        .map(|p| match p {
            P::S(s) => s as &dyn tiberius::ToSql,
            P::I(i) => i as &dyn tiberius::ToSql,
        })
        .collect()
}

/// SQL Server over TDS (tiberius). The server certificate is trusted as is: SQL Server installs usually
/// have a self-signed one.
async fn ms_connect(config: &DbConfig) -> Result<MsClient, String> {
    use tokio_util::compat::TokioAsyncWriteCompatExt;
    let mut c = tiberius::Config::new();
    c.host(config.host.as_deref().map(str::trim).filter(|h| !h.is_empty()).unwrap_or("localhost"));
    c.port(config.port.unwrap_or(Dialect::MsSql.default_port()));
    if let Some(database) = config.database.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        c.database(database);
    }
    c.authentication(tiberius::AuthMethod::sql_server(config.user.as_deref().unwrap_or(""), config.password.as_deref().unwrap_or("")));
    c.trust_cert();
    let tcp = tokio::time::timeout(Duration::from_secs(10), tokio::net::TcpStream::connect(c.get_addr()))
        .await
        .map_err(|error| unreachable(config, &error))?
        .map_err(|error| unreachable(config, &error))?;
    tcp.set_nodelay(true).ok();
    tiberius::Client::connect(c, tcp.compat_write()).await.map_err(|error| unreachable(config, &error))
}

// ───────────────────────── operations

/// Connects, creates the tables when missing and reports the server version.
pub async fn test(config: &DbConfig) -> Result<String, String> {
    let mut session = Session::open(config).await?;
    let sql = match session.dialect() {
        Dialect::Sqlite => "SELECT sqlite_version()",
        Dialect::MySql => "SELECT VERSION()",
        Dialect::Postgres => "SELECT version()",
        Dialect::MsSql => "SELECT @@VERSION",
    };
    let sqlite = session.dialect() == Dialect::Sqlite;
    let rows = session.fetch(config, sql, &[], &[K::Text]).await?;
    session.commit(config).await?;
    let mut version = rows.first().and_then(|r| r.first()).map(V::s).unwrap_or_default();
    // sqlite_version() is the bare number ("3.46.0").
    if sqlite {
        version = format!("SQLite {version}");
    }
    // SQL Server: "Microsoft SQL Server 2022 (RTM) - 16.0…" then build details on more lines.
    Ok(version.lines().next().unwrap_or("").trim().to_string())
}

/// The database name, checked and quoted for CREATE / DROP DATABASE (no parameters there).
fn quoted_database(config: &DbConfig) -> Result<String, String> {
    let name = config.database.as_deref().map(str::trim).unwrap_or("");
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$' || c == '-') {
        return Err(tr!("데이터베이스 이름에는 영문·숫자·_·$·- 만 쓸 수 있습니다: {name}", "A database name can only have letters, digits, _, $ and -: {name}"));
    }
    Ok(match config.dialect()? {
        Dialect::MySql => format!("`{name}`"),
        Dialect::Postgres => format!("\"{name}\""),
        Dialect::MsSql => format!("[{name}]"),
        Dialect::Sqlite => return Err(tr!("SQLite 는 파일이 곧 데이터베이스입니다.", "For SQLite the file is the database.")),
    })
}

/// Runs one statement on the server outside any database (MySQL/MariaDB: none, PostgreSQL: "postgres",
/// SQL Server: master).
async fn on_server(config: &DbConfig, sql: &str) -> Result<(), String> {
    let dialect = config.dialect()?;
    if dialect == Dialect::MsSql {
        let mut client = ms_connect(&DbConfig { database: None, ..config.clone() }).await?;
        let done = match client.simple_query(sql).await {
            Ok(stream) => stream.into_results().await.map(|_| ()),
            Err(error) => Err(error),
        };
        client.close().await.ok();
        return done.map_err(|e| failed(config, &e));
    }
    DRIVERS.call_once(install_default_drivers);
    let admin = DbConfig { database: Some(if dialect == Dialect::Postgres { "postgres".into() } else { String::new() }), ..config.clone() };
    use sqlx::Connection;
    let mut connection = tokio::time::timeout(Duration::from_secs(10), sqlx::AnyConnection::connect(&admin.url()?))
        .await
        .map_err(|error| unreachable(config, &error))?
        .map_err(|error| unreachable(config, &error))?;
    let result = sqlx::query(sql).persistent(false).execute(&mut connection).await.map(|_| ()).map_err(|e| failed(config, &e));
    connection.close().await.ok();
    result
}

/// Makes the database named in the settings on the server (Settings › Database › Create database),
/// MySQL/MariaDB with utf8mb4 so emoji and every script fit.
pub async fn create_database(config: &DbConfig) -> Result<(), String> {
    let name = quoted_database(config)?;
    let sql = match config.dialect()? {
        Dialect::MySql => format!("CREATE DATABASE IF NOT EXISTS {name} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"),
        Dialect::MsSql => format!("IF DB_ID(N'{}') IS NULL CREATE DATABASE {name}", name.trim_matches(|c| c == '[' || c == ']')),
        _ => format!("CREATE DATABASE {name}"),
    };
    forget(config).await;
    on_server(config, &sql).await
}

/// Removes the database named in the settings from the server (tests: each makes and drops its own).
pub async fn drop_database(config: &DbConfig) -> Result<(), String> {
    let name = quoted_database(config)?;
    forget(config).await;
    let sql = match config.dialect()? {
        Dialect::MsSql => format!("IF DB_ID(N'{0}') IS NOT NULL BEGIN ALTER DATABASE [{0}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{0}] END", name.trim_matches(|c| c == '[' || c == ']')),
        Dialect::Postgres => format!("DROP DATABASE IF EXISTS {name} WITH (FORCE)"),
        _ => format!("DROP DATABASE IF EXISTS {name}"),
    };
    on_server(config, &sql).await
}

/// Every workspace in the database, most recently saved first.
pub async fn list_workspaces(config: &DbConfig) -> Result<Vec<WorkspaceSummary>, String> {
    let mut session = Session::open(config).await?;
    let rows = session.fetch(config, &format!("SELECT id, name, updated, revision FROM {WORKSPACES} WHERE deleted = 0"), &[], &[K::Text, K::Text, K::Int, K::Int]).await?;
    let pages = session.fetch(config, &format!("SELECT workspace FROM {PAGES} WHERE deleted = 0"), &[], &[K::Text]).await?;
    session.commit(config).await?;
    let mut counts: HashMap<String, i64> = HashMap::new();
    for row in pages {
        *counts.entry(row[0].s()).or_default() += 1;
    }
    let mut list: Vec<WorkspaceSummary> = rows
        .into_iter()
        .map(|r| WorkspaceSummary { pages: counts.get(&r[0].s()).copied().unwrap_or(0), id: r[0].s(), name: r[1].s(), updated: r[2].i(), revision: r[3].i() })
        .collect();
    list.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.name.cmp(&b.name)));
    Ok(list)
}

pub async fn load_workspace(config: &DbConfig, id: &str) -> Result<Option<LoadedWorkspace>, String> {
    let mut session = Session::open(config).await?;
    let head = session.fetch(config, &format!("SELECT name, meta, revision FROM {WORKSPACES} WHERE id = ? AND deleted = 0"), &[id.into()], &[K::Text, K::Text, K::Int]).await?;
    let Some(head) = head.into_iter().next() else {
        session.commit(config).await?;
        return Ok(None);
    };
    let pages = session
        .fetch(config, &format!("SELECT id, title, data, history, revision FROM {PAGES} WHERE workspace = ? AND deleted = 0"), &[id.into()], &[K::Text, K::Text, K::Text, K::Text, K::Int])
        .await?
        .into_iter()
        .map(|r| PageRow { id: r[0].s(), title: r[1].s(), data: r[2].s(), history: r[3].s(), deleted: false, revision: r[4].i() })
        .collect();
    let files = session
        .fetch(config, &format!("SELECT id, name, mime, size, data FROM {FILES} WHERE workspace = ? AND deleted = 0"), &[id.into()], &[K::Text, K::Text, K::Text, K::Int, K::Text])
        .await?
        .into_iter()
        .map(|r| FileRow { id: r[0].s(), name: r[1].s(), mime: r[2].s(), size: r[3].i(), data: r[4].s(), deleted: false })
        .collect();
    session.commit(config).await?;
    Ok(Some(LoadedWorkspace { id: id.to_string(), name: head[0].s(), meta: head[1].s(), revision: head[2].i(), pages, files }))
}

fn clip(text: &str, chars: usize) -> String {
    text.chars().take(chars).collect()
}

/// Writes what changed (one transaction) and returns the workspace's new revision.
pub async fn save_workspace(config: &DbConfig, request: &SaveRequest) -> Result<SaveResult, String> {
    let id = request.id.trim();
    if id.is_empty() {
        return Err(tr!("작업 공간 ID가 없습니다.", "The workspace has no id."));
    }
    let mut session = Session::open(config).await?;
    let result = save_in(&mut session, config, request).await;
    match result {
        Ok(revision) => {
            session.commit(config).await?;
            Ok(SaveResult { revision })
        }
        Err(error) => {
            session.rollback().await;
            Err(error)
        }
    }
}

async fn save_in(session: &mut Session, config: &DbConfig, r: &SaveRequest) -> Result<i64, String> {
    let ws = r.id.trim().to_string();
    let client = clip(&r.client, 64);
    let stamp = now();
    let exists = session.fetch(config, &format!("SELECT revision FROM {WORKSPACES} WHERE id = ?"), &[(&ws).into()], &[K::Int]).await?;
    if exists.is_empty() {
        session
            .exec(
                config,
                &format!("INSERT INTO {WORKSPACES} (id, name, meta, meta_revision, meta_client, revision, updated, deleted) VALUES (?, ?, ?, 0, ?, 0, ?, 0)"),
                &[(&ws).into(), clip(&r.name, 500).into(), r.meta.clone().unwrap_or_else(|| "{}".into()).into(), (&client).into(), stamp.into()],
            )
            .await?;
    }
    // The row lock taken here orders concurrent saves: each gets its own revision.
    session.exec(config, &format!("UPDATE {WORKSPACES} SET revision = revision + 1, updated = ?, deleted = 0 WHERE id = ?"), &[stamp.into(), (&ws).into()]).await?;
    let revision = session.fetch(config, &format!("SELECT revision FROM {WORKSPACES} WHERE id = ?"), &[(&ws).into()], &[K::Int]).await?.first().map(|r| r[0].i()).unwrap_or(1);
    if let Some(meta) = &r.meta {
        session
            .exec(config, &format!("UPDATE {WORKSPACES} SET name = ?, meta = ?, meta_revision = ?, meta_client = ? WHERE id = ?"), &[clip(&r.name, 500).into(), meta.into(), revision.into(), (&client).into(), (&ws).into()])
            .await?;
    }
    if r.full {
        // Rows the full copy does not list become tombstones (other clients learn they are gone).
        session
            .exec(config, &format!("UPDATE {PAGES} SET deleted = 1, data = '', history = '', revision = ?, client = ?, updated = ? WHERE workspace = ? AND deleted = 0"), &[revision.into(), (&client).into(), stamp.into(), (&ws).into()])
            .await?;
        session
            .exec(config, &format!("UPDATE {FILES} SET deleted = 1, data = '', revision = ?, client = ? WHERE workspace = ? AND deleted = 0"), &[revision.into(), (&client).into(), (&ws).into()])
            .await?;
    }
    for page in &r.pages {
        session.exec(config, &format!("DELETE FROM {PAGES} WHERE workspace = ? AND id = ?"), &[(&ws).into(), (&page.id).into()]).await?;
        session
            .exec(
                config,
                &format!("INSERT INTO {PAGES} (workspace, id, title, data, history, revision, client, updated, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)"),
                &[(&ws).into(), clip(&page.id, 64).into(), clip(&page.title, 1000).into(), (&page.data).into(), (&page.history).into(), revision.into(), (&client).into(), stamp.into()],
            )
            .await?;
    }
    for id in &r.deleted {
        session.exec(config, &format!("DELETE FROM {PAGES} WHERE workspace = ? AND id = ?"), &[(&ws).into(), id.into()]).await?;
        session
            .exec(config, &format!("INSERT INTO {PAGES} (workspace, id, title, data, history, revision, client, updated, deleted) VALUES (?, ?, '', '', '', ?, ?, ?, 1)"), &[(&ws).into(), clip(id, 64).into(), revision.into(), (&client).into(), stamp.into()])
            .await?;
    }
    for file in &r.files {
        session.exec(config, &format!("DELETE FROM {FILES} WHERE workspace = ? AND id = ?"), &[(&ws).into(), (&file.id).into()]).await?;
        session
            .exec(
                config,
                &format!("INSERT INTO {FILES} (workspace, id, name, mime, size, data, revision, client, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)"),
                &[(&ws).into(), clip(&file.id, 64).into(), clip(&file.name, 500).into(), clip(&file.mime, 200).into(), file.size.into(), (&file.data).into(), revision.into(), (&client).into()],
            )
            .await?;
    }
    for id in &r.deleted_files {
        session.exec(config, &format!("DELETE FROM {FILES} WHERE workspace = ? AND id = ?"), &[(&ws).into(), id.into()]).await?;
        session
            .exec(config, &format!("INSERT INTO {FILES} (workspace, id, name, mime, size, data, revision, client, deleted) VALUES (?, ?, '', '', 0, '', ?, ?, 1)"), &[(&ws).into(), clip(id, 64).into(), revision.into(), (&client).into()])
            .await?;
    }
    Ok(revision)
}

/// What other clients wrote after `since` (pages and files, tombstones included).
pub async fn changes_since(config: &DbConfig, id: &str, since: i64, client: &str) -> Result<Changes, String> {
    let mut session = Session::open(config).await?;
    let head = session
        .fetch(config, &format!("SELECT revision, meta_revision, meta_client, meta, name, deleted FROM {WORKSPACES} WHERE id = ?"), &[id.into()], &[K::Int, K::Int, K::Text, K::Text, K::Text, K::Int])
        .await?;
    let Some(head) = head.into_iter().next() else {
        session.commit(config).await?;
        return Ok(Changes { gone: true, revision: since, ..Default::default() });
    };
    let revision = head[0].i();
    let mut changes = Changes { revision, gone: head[5].i() != 0, ..Default::default() };
    if revision > since {
        if head[1].i() > since && head[2].s() != client {
            changes.meta = Some(head[3].s());
            changes.name = Some(head[4].s());
        }
        changes.pages = session
            .fetch(
                config,
                &format!("SELECT id, title, data, history, deleted, revision FROM {PAGES} WHERE workspace = ? AND revision > ? AND client <> ?"),
                &[id.into(), since.into(), client.into()],
                &[K::Text, K::Text, K::Text, K::Text, K::Int, K::Int],
            )
            .await?
            .into_iter()
            .map(|r| PageRow { id: r[0].s(), title: r[1].s(), data: r[2].s(), history: r[3].s(), deleted: r[4].i() != 0, revision: r[5].i() })
            .collect();
        changes.files = session
            .fetch(
                config,
                &format!("SELECT id, name, mime, size, data, deleted FROM {FILES} WHERE workspace = ? AND revision > ? AND client <> ?"),
                &[id.into(), since.into(), client.into()],
                &[K::Text, K::Text, K::Text, K::Int, K::Text, K::Int],
            )
            .await?
            .into_iter()
            .map(|r| FileRow { id: r[0].s(), name: r[1].s(), mime: r[2].s(), size: r[3].i(), data: r[4].s(), deleted: r[5].i() != 0 })
            .collect();
    }
    session.commit(config).await?;
    Ok(changes)
}

pub async fn delete_workspace(config: &DbConfig, id: &str) -> Result<(), String> {
    let mut session = Session::open(config).await?;
    for table in [PAGES, FILES, PRESENCE] {
        session.exec(config, &format!("DELETE FROM {table} WHERE workspace = ?"), &[id.into()]).await?;
    }
    session.exec(config, &format!("DELETE FROM {WORKSPACES} WHERE id = ?"), &[id.into()]).await?;
    session.commit(config).await
}

/// Records where this client is, and returns the other clients seen in the last PRESENCE_SECONDS.
pub async fn presence(config: &DbConfig, me: &Presence) -> Result<Vec<Presence>, String> {
    let stamp = now();
    let mut session = Session::open(config).await?;
    session.exec(config, &format!("DELETE FROM {PRESENCE} WHERE workspace = ? AND client = ?"), &[(&me.workspace).into(), (&me.client).into()]).await?;
    session
        .exec(
            config,
            &format!("INSERT INTO {PRESENCE} (workspace, client, member, name, color, page, seen) VALUES (?, ?, ?, ?, ?, ?, ?)"),
            &[(&me.workspace).into(), clip(&me.client, 64).into(), clip(&me.member, 64).into(), clip(&me.name, 200).into(), clip(&me.color, 40).into(), clip(&me.page, 64).into(), stamp.into()],
        )
        .await?;
    session.exec(config, &format!("DELETE FROM {PRESENCE} WHERE seen < ?"), &[(stamp - 3600).into()]).await?;
    let rows = session
        .fetch(
            config,
            &format!("SELECT workspace, client, member, name, color, page, seen FROM {PRESENCE} WHERE workspace = ? AND client <> ? AND seen >= ?"),
            &[(&me.workspace).into(), (&me.client).into(), (stamp - PRESENCE_SECONDS).into()],
            &[K::Text, K::Text, K::Text, K::Text, K::Text, K::Text, K::Int],
        )
        .await?;
    session.commit(config).await?;
    Ok(rows
        .into_iter()
        .map(|r| Presence { workspace: r[0].s(), client: r[1].s(), member: r[2].s(), name: r[3].s(), color: r[4].s(), page: r[5].s(), seen: r[6].i() })
        .collect())
}

/// Leaves the workspace (the window closes).
pub async fn leave(config: &DbConfig, workspace: &str, client: &str) -> Result<(), String> {
    let mut session = Session::open(config).await?;
    session.exec(config, &format!("DELETE FROM {PRESENCE} WHERE workspace = ? AND client = ?"), &[workspace.into(), client.into()]).await?;
    session.commit(config).await
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn sqlite(path: &std::path::Path) -> DbConfig {
        DbConfig { kind: "sqlite".into(), file: Some(path.to_string_lossy().to_string()), ..Default::default() }
    }

    fn page(id: &str, title: &str) -> PageRow {
        PageRow { id: id.into(), title: title.into(), data: format!(r#"{{"id":"{id}","title":"{title}","blocks":[]}}"#), history: "[]".into(), ..Default::default() }
    }

    #[test]
    fn urls_for_each_database() {
        let mut config = DbConfig { kind: "mariadb".into(), host: Some("db.local".into()), port: None, database: Some("ws".into()), user: Some("me".into()), password: Some("p@ss:w/rd#1".into()), file: None };
        assert_eq!(config.url().unwrap(), "mysql://me:p%40ss%3Aw%2Frd%231@db.local:3306/ws");
        config.kind = "mysql".into();
        assert_eq!(config.url().unwrap(), "mysql://me:p%40ss%3Aw%2Frd%231@db.local:3306/ws");
        config.kind = "postgres".into();
        assert_eq!(config.url().unwrap(), "postgres://me:p%40ss%3Aw%2Frd%231@db.local:5432/ws");
        config.kind = "mssql".into();
        assert_eq!(config.url().unwrap(), "mssql://me:p%40ss%3Aw%2Frd%231@db.local:1433/ws");
        assert!(!config.describe().contains("p@ss"));
        let lite = DbConfig { kind: "sqlite".into(), file: Some(r"C:\내 폴더\a#b.db".into()), ..Default::default() };
        assert_eq!(lite.url().unwrap(), "sqlite:C:/%EB%82%B4%20%ED%8F%B4%EB%8D%94/a%23b.db?mode=rwc");
        assert!(DbConfig { kind: "oracle".into(), ..lite.clone() }.url().is_err());
        assert!(DbConfig { file: None, ..lite }.url().is_err());
    }

    #[test]
    fn dialect_sql() {
        assert_eq!(placeholders("a = ? AND b = ?", Dialect::Postgres), "a = $1 AND b = $2");
        assert_eq!(placeholders("a = ? AND b = ?", Dialect::MsSql), "a = @P1 AND b = @P2");
        assert_eq!(placeholders("a = ?", Dialect::MySql), "a = ?");
        let my = schema(Dialect::MySql).join("\n");
        assert!(my.contains("LONGTEXT") && my.contains("utf8mb4") && my.contains(PAGES));
        let ms = schema(Dialect::MsSql);
        assert_eq!(ms.len(), 4);
        assert!(ms.iter().all(|s| s.starts_with("IF OBJECT_ID(") && !s.contains("IF NOT EXISTS")) && ms[1].contains("NVARCHAR(MAX)"));
        assert!(schema(Dialect::Postgres).iter().all(|s| s.contains("IF NOT EXISTS") && !s.contains("LONGTEXT")));
        assert!(schema(Dialect::Sqlite)[1].contains("PRIMARY KEY (workspace, id)"));
    }

    #[test]
    fn sqlite_save_load_incremental_changes_delete() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("데이터 폴더").join("ws test.db");
        let config = sqlite(&path);
        tauri::async_runtime::block_on(async {
            assert!(test(&config).await.unwrap().starts_with("SQLite 3."), "SQLite 3.x");
            assert!(list_workspaces(&config).await.unwrap().is_empty());
            let first = SaveRequest { id: "w1".into(), name: "작업 공간 😀".into(), meta: Some(r#"{"members":[]}"#.into()), full: true, pages: vec![page("p1", "하나"), page("p2", "둘")], client: "A".into(), files: vec![FileRow { id: "f1".into(), name: "a.png".into(), mime: "image/png".into(), size: 3, data: "data:,x".into(), deleted: false }], ..Default::default() };
            let r1 = save_workspace(&config, &first).await.unwrap().revision;
            let loaded = load_workspace(&config, "w1").await.unwrap().unwrap();
            assert_eq!(loaded.pages.len(), 2);
            assert_eq!(loaded.files.len(), 1);
            assert_eq!(loaded.name, "작업 공간 😀");
            // B writes one page and deletes another; A sees exactly that.
            let second = SaveRequest { id: "w1".into(), name: "작업 공간 😀".into(), pages: vec![page("p1", "하나 수정")], deleted: vec!["p2".into()], client: "B".into(), ..Default::default() };
            let r2 = save_workspace(&config, &second).await.unwrap().revision;
            assert!(r2 > r1);
            let seen = changes_since(&config, "w1", r1, "A").await.unwrap();
            assert_eq!(seen.revision, r2);
            assert_eq!(seen.pages.len(), 2);
            assert!(seen.pages.iter().any(|p| p.id == "p2" && p.deleted));
            assert!(seen.pages.iter().any(|p| p.id == "p1" && p.title == "하나 수정"));
            assert!(seen.meta.is_none(), "B did not change the meta");
            // B does not see its own writes.
            assert!(changes_since(&config, "w1", r1, "B").await.unwrap().pages.is_empty());
            // A full save replaces everything: missing rows become tombstones.
            let third = SaveRequest { id: "w1".into(), name: "새 이름".into(), meta: Some("{}".into()), full: true, pages: vec![page("p3", "셋")], client: "A".into(), ..Default::default() };
            let r3 = save_workspace(&config, &third).await.unwrap().revision;
            let loaded = load_workspace(&config, "w1").await.unwrap().unwrap();
            assert_eq!(loaded.pages.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["p3"]);
            assert!(loaded.files.is_empty());
            let seen = changes_since(&config, "w1", r2, "B").await.unwrap();
            assert_eq!(seen.revision, r3);
            assert_eq!(seen.name.as_deref(), Some("새 이름"));
            let list = list_workspaces(&config).await.unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].pages, 1);
            delete_workspace(&config, "w1").await.unwrap();
            assert!(load_workspace(&config, "w1").await.unwrap().is_none());
            assert!(changes_since(&config, "w1", 0, "A").await.unwrap().gone);
            assert!(save_workspace(&config, &SaveRequest { id: " ".into(), ..Default::default() }).await.is_err());
        });
        assert!(path.is_file());
    }

    #[test]
    fn presence_lists_the_others() {
        let dir = tempfile::tempdir().unwrap();
        let config = sqlite(&dir.path().join("p.db"));
        tauri::async_runtime::block_on(async {
            let me = Presence { workspace: "w".into(), client: "A".into(), member: "m1".into(), name: "가".into(), color: "#fff".into(), page: "p1".into(), seen: 0 };
            assert!(presence(&config, &me).await.unwrap().is_empty());
            let other = Presence { client: "B".into(), name: "나".into(), page: "p2".into(), ..me.clone() };
            let seen = presence(&config, &other).await.unwrap();
            assert_eq!(seen.len(), 1);
            assert_eq!(seen[0].client, "A");
            leave(&config, "w", "A").await.unwrap();
            assert!(presence(&config, &other).await.unwrap().is_empty());
        });
    }

    #[test]
    fn connection_errors_are_reported_without_the_password() {
        let config = DbConfig { kind: "mysql".into(), host: Some("127.0.0.1".into()), port: Some(1), database: Some("x".into()), user: Some("u".into()), password: Some("secret-pw".into()), file: None };
        let error = tauri::async_runtime::block_on(test(&config)).unwrap_err();
        assert!(!error.contains("secret-pw") && error.contains("127.0.0.1"), "{error}");
        let config = DbConfig { kind: "mssql".into(), ..config };
        let error = tauri::async_runtime::block_on(test(&config)).unwrap_err();
        assert!(!error.contains("secret-pw") && error.contains("127.0.0.1"), "{error}");
    }

    #[test]
    fn database_names_for_create_and_drop() {
        let server = |kind: &str, name: &str| DbConfig { kind: kind.into(), host: Some("127.0.0.1".into()), port: Some(1), database: Some(name.into()), ..Default::default() };
        assert_eq!(quoted_database(&server("mariadb", "my_db")).unwrap(), "`my_db`");
        assert_eq!(quoted_database(&server("postgres", "my-db")).unwrap(), "\"my-db\"");
        assert_eq!(quoted_database(&server("mssql", "My$Db")).unwrap(), "[My$Db]");
        for bad in ["", "a;b", "x`y", "a b", "드롭"] {
            assert!(quoted_database(&server("mysql", bad)).is_err(), "{bad:?}");
        }
        assert!(quoted_database(&DbConfig { kind: "sqlite".into(), database: Some("x".into()), ..Default::default() }).is_err());
        // Nothing listens on port 1: an error that names the server, never the password.
        let config = DbConfig { password: Some("secret-pw".into()), user: Some("me".into()), ..server("mariadb", "made_here") };
        let error = tauri::async_runtime::block_on(create_database(&config)).unwrap_err();
        assert!(!error.contains("secret-pw") && error.contains("127.0.0.1"), "{error}");
    }

    /// Server databases, when the environment names one: MYCONCEPT_TEST_MYSQL / _MARIADB / _POSTGRES /
    /// _MSSQL = host|port|user|password. The test creates a database of its own (myconcept_test_<time>),
    /// works in it through the same code the app uses, and drops it again.
    #[test]
    fn server_databases_from_the_environment() {
        for (var, kind) in [("MYCONCEPT_TEST_MYSQL", "mysql"), ("MYCONCEPT_TEST_MARIADB", "mariadb"), ("MYCONCEPT_TEST_POSTGRES", "postgres"), ("MYCONCEPT_TEST_MSSQL", "mssql")] {
            let Ok(spec) = std::env::var(var) else { continue };
            let parts: Vec<&str> = spec.split('|').collect();
            let [host, port, user, password] = parts[..] else { panic!("{var}=host|port|user|password") };
            let database = format!("myconcept_test_{}_{}", now(), std::process::id());
            let config = DbConfig { kind: kind.into(), host: Some(host.into()), port: port.parse().ok(), user: Some(user.into()), password: Some(password.into()), database: Some(database), file: None };
            tauri::async_runtime::block_on(async {
                assert!(test(&config).await.is_err(), "the database does not exist yet");
                create_database(&config).await.unwrap();
                let outcome = async {
                    test(&config).await?;
                    let id = format!("test-{}", now());
                    let r = save_workspace(&config, &SaveRequest { id: id.clone(), name: "서버 시험".into(), meta: Some("{}".into()), full: true, pages: vec![page("p1", "가나다 😀")], client: "A".into(), ..Default::default() }).await?;
                    let loaded = load_workspace(&config, &id).await?.ok_or("not loaded")?;
                    if loaded.pages[0].title != "가나다 😀" { return Err(format!("title {}", loaded.pages[0].title)); }
                    save_workspace(&config, &SaveRequest { id: id.clone(), name: "서버 시험".into(), pages: vec![page("p1", "바뀜")], client: "B".into(), ..Default::default() }).await?;
                    let changes = changes_since(&config, &id, r.revision, "A").await?;
                    if changes.pages.first().map(|p| p.title.as_str()) != Some("바뀜") { return Err("change not seen".into()); }
                    if list_workspaces(&config).await?.len() != 1 { return Err("list".into()); }
                    delete_workspace(&config, &id).await?;
                    Ok::<_, String>(())
                }
                .await;
                let dropped = drop_database(&config).await;
                outcome.unwrap_or_else(|error| panic!("{kind}: {error}"));
                dropped.unwrap();
            });
        }
    }
}
