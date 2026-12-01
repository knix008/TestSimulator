//! The DB library (save & share, Architecture.md §5): SQLite (the default, a file in
//! Documents/MySpeechMaster), MariaDB, MySQL, PostgreSQL (sqlx) or Microsoft SQL Server (tiberius).
//!
//! Tables (created on first use, the same in every database):
//!   myspeech_decks  (id, title, owner, shared, revision, updated, slides, thumb, data, deleted)
//!   myspeech_users  (name, color, seen)
//!   myspeech_meta   (name, value)                       — `schema` = the schema version (2)
//!   myspeech_versions (deck, revision, author, saved, size, title, data) — one row per save
//!   myspeech_presence (deck, session, name, color, slide, beat)        — co-authoring heartbeats
//!
//! Schema version 1 (MySpeechMaster before Version History) had only the decks and users tables;
//! `migrate` brings an existing library to version 2: it creates the versions and presence tables,
//! adds `myspeech_decks.editor` (who saved last) and copies each deck's current data in as its
//! first version. It is idempotent and safe to run by several clients at once.
//!
//! A deck is one row: `data` = base64 of its packed `.myspeech` zip, `thumb` = a data URL of the
//! first slide. `shared`: 0 private, 1 everyone can open, 2 everyone can edit. Every save bumps
//! `revision`; a save made from an older revision than the stored one is refused with
//! `conflict:<revision>` (another person saved meanwhile) unless it is forced. A deleted deck stays
//! as a tombstone (deleted = 1, no data).
//!
//! Lessons kept from MyConcept:
//!  * SQLite URL is `sqlite:C:/…` — not `sqlite://`, which would make the drive letter the host.
//!  * MySQL / MariaDB LONGTEXT arrives as BLOB through the Any driver: read bytes → UTF-8.
//!  * SQL Server: NVARCHAR(MAX) for the long text (keeps Korean as Unicode), no
//!    CREATE TABLE IF NOT EXISTS (IF OBJECT_ID … IS NULL instead), `@P1` placeholders.
use crate::tr;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sqlx::any::{install_default_drivers, AnyPoolOptions};
use sqlx::{AnyPool, Row};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, Once, OnceLock};
use std::time::Duration;

pub const DECKS: &str = "myspeech_decks";
pub const USERS: &str = "myspeech_users";
pub const META: &str = "myspeech_meta";
pub const VERSIONS: &str = "myspeech_versions";
pub const PRESENCE: &str = "myspeech_presence";
/// The schema version this build writes (myspeech_meta `schema`).
pub const SCHEMA_VERSION: i64 = 2;
/// Versions kept per deck (older ones are pruned on save).
pub const VERSIONS_KEEP: i64 = 100;
/// A co-author is "present" while their heartbeat is younger than this (seconds).
pub const PRESENCE_ALIVE: i64 = 30;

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
    /// SQLite database file (absolute path); empty = <Documents>/MySpeechMaster/library.db.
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

/// One deck in the library list (no `data`).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeckSummary {
    pub id: String,
    pub title: String,
    pub owner: String,
    pub shared: i64,
    pub revision: i64,
    /// Seconds since 1970 of the last save.
    pub updated: i64,
    pub slides: i64,
    pub thumb: String,
}

/// The `meta` header of db_save.
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SaveMeta {
    #[serde(default)]
    pub config: DbConfig,
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub owner: String,
    #[serde(default)]
    pub shared: i64,
    #[serde(default)]
    pub slides: i64,
    /// Data URL of the first slide; empty = taken from the bundle's `__thumb` media.
    #[serde(default)]
    pub thumb: String,
    /// The revision the page loaded (0 = a new deck).
    #[serde(default)]
    pub base_revision: i64,
    /// Overwrite even when someone else saved meanwhile.
    #[serde(default)]
    pub force: bool,
    /// Who saves (recorded as the version's author and the deck's `editor`); empty = owner.
    #[serde(default)]
    pub author: String,
    /// The body is an encrypted .myspeech (Encrypt with Password), stored as is.
    #[serde(default)]
    pub encrypted: bool,
}

/// The newest state of a deck without its data (co-authoring polls this).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeckHead {
    pub revision: i64,
    pub updated: i64,
    pub editor: String,
    pub deleted: bool,
}

/// One saved version of a deck (no data).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VersionSummary {
    pub revision: i64,
    pub author: String,
    /// Seconds since 1970.
    pub saved: i64,
    /// Bytes of the packed .myspeech.
    pub size: i64,
    pub title: String,
}

/// A heartbeat sent by an open deck (`leave` = the window closed the deck).
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PresenceBeat {
    pub deck: String,
    pub session: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub slide: String,
    #[serde(default)]
    pub leave: bool,
}

/// Another person (session) that has the deck open.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    pub session: String,
    pub name: String,
    pub color: String,
    pub slide: String,
    pub beat: i64,
}

/// A library user (for @mentions).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UserInfo {
    pub name: String,
    pub color: String,
    pub seen: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub revision: i64,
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
    create_tables(
        dialect,
        &[
            (DECKS, "id {K}, title {S500}, owner {S200}, shared {I}, revision {I}, updated {I}, slides {I}, thumb {T}, data {T}, deleted {I}", "id"),
            (USERS, "name {S200}, color {S40}, seen {I}", "name"),
            (META, "name {S200}, value {S200}", "name"),
        ],
    )
}

/// The tables schema version 2 adds (Version History, co-authoring).
pub fn schema_v2_tables(dialect: Dialect) -> Vec<String> {
    create_tables(
        dialect,
        &[
            (VERSIONS, "deck {K}, revision {I}, author {S200}, saved {I}, size {I}, title {S500}, data {T}", "deck, revision"),
            (PRESENCE, "deck {K}, session {K}, name {S200}, color {S40}, slide {K}, beat {I}", "deck, session"),
        ],
    )
}

/// ALTER TABLE adding `myspeech_decks.editor` (schema 2).
pub fn add_editor_column(dialect: Dialect) -> String {
    match dialect {
        Dialect::MsSql => format!("ALTER TABLE {DECKS} ADD editor NVARCHAR(200) NOT NULL DEFAULT ''"),
        _ => format!("ALTER TABLE {DECKS} ADD COLUMN editor VARCHAR(200) NOT NULL DEFAULT ''"),
    }
}

/// A query answering how many `table.column` columns exist (0 or 1) — asked before ALTER TABLE so
/// the migration never fails (a failed statement would abort a PostgreSQL transaction).
pub fn column_exists_sql(dialect: Dialect, table: &str, column: &str) -> String {
    match dialect {
        Dialect::Sqlite => format!("SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = '{column}'"),
        Dialect::MySql => format!("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = '{table}' AND column_name = '{column}'"),
        Dialect::Postgres => format!("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = '{table}' AND column_name = '{column}'"),
        Dialect::MsSql => format!("SELECT CASE WHEN COL_LENGTH('{table}', '{column}') IS NULL THEN 0 ELSE 1 END"),
    }
}

/// Copies every live deck's current data in as a version (schema 2 backfill; skips existing rows).
pub fn backfill_versions_sql(dialect: Dialect) -> String {
    let length = if dialect == Dialect::MsSql { "LEN" } else { "LENGTH" };
    format!(
        "INSERT INTO {VERSIONS} (deck, revision, author, saved, size, title, data)          SELECT d.id, d.revision, d.owner, d.updated, {length}(d.data) / 4 * 3, d.title, d.data FROM {DECKS} d          WHERE d.deleted = 0 AND NOT EXISTS (SELECT 1 FROM {VERSIONS} v WHERE v.deck = d.id AND v.revision = d.revision)"
    )
}

fn create_tables(dialect: Dialect, tables: &[(&str, &str, &str)]) -> Vec<String> {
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
            // SQLite: take the write lock up front (BEGIN IMMEDIATE). Two deferred transactions that
            // both read, then write (a save and a co-authoring heartbeat at the same moment) would
            // deadlock with "database is locked" instead of waiting for each other.
            let tx = if dialect == Dialect::Sqlite { pool.begin_with("BEGIN IMMEDIATE").await } else { pool.begin().await }.map_err(|error| unreachable(config, &error))?;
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
        self.migrate(config).await?;
        READY.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner()).insert(url);
        Ok(())
    }

    /// The schema version stored in myspeech_meta (1 = a library made before the meta table).
    pub async fn schema_version(&mut self, config: &DbConfig) -> Result<i64, String> {
        let rows = self.fetch(config, &format!("SELECT value FROM {META} WHERE name = 'schema'"), &[], &[K::Text]).await?;
        Ok(rows.first().map(|r| r[0].i()).unwrap_or(1).max(1))
    }

    /// Brings an existing library up to SCHEMA_VERSION (see the module comment). Every step checks
    /// first, so running it twice — or from two clients — changes nothing the second time.
    async fn migrate(&mut self, config: &DbConfig) -> Result<(), String> {
        let dialect = self.dialect();
        if self.schema_version(config).await? >= SCHEMA_VERSION {
            return Ok(());
        }
        // version 1 → 2
        for statement in schema_v2_tables(dialect) {
            self.exec(config, &statement, &[]).await?;
        }
        let has_editor = self.fetch(config, &column_exists_sql(dialect, DECKS, "editor"), &[], &[K::Int]).await?.first().map(|r| r[0].i()).unwrap_or(0) > 0;
        if !has_editor {
            self.exec(config, &add_editor_column(dialect), &[]).await?;
        }
        self.exec(config, &backfill_versions_sql(dialect), &[]).await?;
        self.exec(config, &format!("DELETE FROM {META} WHERE name = 'schema'"), &[]).await?;
        self.exec(config, &format!("INSERT INTO {META} (name, value) VALUES ('schema', ?)"), &[SCHEMA_VERSION.to_string().into()]).await?;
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
#[cfg_attr(not(test), allow(dead_code))]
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

// ───────────────────────── decks

fn clip(text: &str, chars: usize) -> String {
    text.chars().take(chars).collect()
}

fn not_found() -> String {
    tr!("라이브러리에 없는 프레젠테이션입니다.", "The presentation is not in the library.")
}

/// Records that `name` used the library (myspeech_users), keeping its colour.
async fn touch_user(session: &mut Session, config: &DbConfig, name: &str) -> Result<(), String> {
    let name = clip(name.trim(), 200);
    if name.is_empty() {
        return Ok(());
    }
    let stamp = now();
    let known = session.fetch(config, &format!("SELECT seen FROM {USERS} WHERE name = ?"), &[(&name).into()], &[K::Int]).await?;
    if known.is_empty() {
        session.exec(config, &format!("INSERT INTO {USERS} (name, color, seen) VALUES (?, '', ?)"), &[(&name).into(), stamp.into()]).await?;
    } else {
        session.exec(config, &format!("UPDATE {USERS} SET seen = ? WHERE name = ?"), &[stamp.into(), (&name).into()]).await?;
    }
    Ok(())
}

/// The decks `owner` may see: their own and everyone's shared ones, most recently saved first
/// (no `data`: the list stays small).
pub async fn list(config: &DbConfig, owner: &str) -> Result<Vec<DeckSummary>, String> {
    let mut session = Session::open(config).await?;
    let rows = session
        .fetch(
            config,
            &format!("SELECT id, title, owner, shared, revision, updated, slides, thumb FROM {DECKS} WHERE deleted = 0 AND (owner = ? OR shared > 0)"),
            &[owner.into()],
            &[K::Text, K::Text, K::Text, K::Int, K::Int, K::Int, K::Int, K::Text],
        )
        .await?;
    touch_user(&mut session, config, owner).await?;
    session.commit(config).await?;
    let mut list: Vec<DeckSummary> = rows
        .into_iter()
        .map(|r| DeckSummary { id: r[0].s(), title: r[1].s(), owner: r[2].s(), shared: r[3].i(), revision: r[4].i(), updated: r[5].i(), slides: r[6].i(), thumb: r[7].s() })
        .collect();
    list.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.title.cmp(&b.title)).then_with(|| a.id.cmp(&b.id)));
    Ok(list)
}

/// The packed `.myspeech` zip of a deck.
pub async fn load(config: &DbConfig, id: &str) -> Result<Vec<u8>, String> {
    let mut session = Session::open(config).await?;
    let rows = session.fetch(config, &format!("SELECT data FROM {DECKS} WHERE id = ? AND deleted = 0"), &[id.into()], &[K::Text]).await?;
    session.commit(config).await?;
    let data = rows.into_iter().next().map(|r| r[0].s()).ok_or_else(not_found)?;
    base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|e| tr!("라이브러리의 프레젠테이션이 손상되었습니다: {e}", "The presentation in the library is damaged: {e}"))
}

/// Saves a packed deck. A save from an older revision than the stored one fails with
/// `conflict:<stored revision>` unless `meta.force`.
pub async fn save(config: &DbConfig, meta: &SaveMeta, packed: &[u8]) -> Result<SaveResult, String> {
    if meta.id.trim().is_empty() || meta.id.len() > 64 {
        return Err(tr!("프레젠테이션 ID가 잘못되었습니다.", "The presentation has an invalid id."));
    }
    let mut session = Session::open(config).await?;
    match save_in(&mut session, config, meta, packed).await {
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

async fn save_in(session: &mut Session, config: &DbConfig, m: &SaveMeta, packed: &[u8]) -> Result<i64, String> {
    let id = m.id.trim().to_string();
    let data = base64::engine::general_purpose::STANDARD.encode(packed);
    let stamp = now();
    let shared = m.shared.clamp(0, 2);
    let (title, owner) = (clip(&m.title, 500), clip(m.owner.trim(), 200));
    let author = clip(if m.author.trim().is_empty() { m.owner.trim() } else { m.author.trim() }, 200);
    let stored = session.fetch(config, &format!("SELECT revision, deleted, owner, shared FROM {DECKS} WHERE id = ?"), &[(&id).into()], &[K::Int, K::Int, K::Text, K::Int]).await?;
    let revision = match stored.into_iter().next() {
        None => {
            session
                .exec(
                    config,
                    &format!("INSERT INTO {DECKS} (id, title, owner, shared, revision, updated, slides, thumb, data, deleted, editor) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, 0, ?)"),
                    &[(&id).into(), (&title).into(), (&owner).into(), shared.into(), stamp.into(), m.slides.into(), (&m.thumb).into(), (&data).into(), (&author).into()],
                )
                .await?;
            1
        }
        Some(row) => {
            let (current, deleted, stored_owner, stored_shared) = (row[0].i(), row[1].i() != 0, row[2].s(), row[3].i());
            // A deleted deck saved again starts over as the saver's own.
            let mine = deleted || stored_owner == owner || stored_owner.is_empty();
            if !mine && stored_shared < 2 {
                return Err(tr!("이 프레젠테이션은 읽기 전용으로 공유되었습니다 (소유자: {stored_owner}).", "This presentation is shared read-only (owner: {stored_owner})."));
            }
            if !deleted && !m.force && current != m.base_revision {
                return Err(format!("conflict:{current}"));
            }
            let (owner, shared) = if mine { (owner.clone(), shared) } else { (stored_owner, stored_shared) };
            // `revision = ?` in the WHERE: two saves racing past the check cannot both win.
            let changed = session
                .exec(
                    config,
                    &format!("UPDATE {DECKS} SET title = ?, owner = ?, shared = ?, revision = ?, updated = ?, slides = ?, thumb = ?, data = ?, deleted = 0, editor = ? WHERE id = ? AND revision = ?"),
                    &[(&title).into(), owner.into(), shared.into(), (current + 1).into(), stamp.into(), m.slides.into(), (&m.thumb).into(), (&data).into(), (&author).into(), (&id).into(), current.into()],
                )
                .await?;
            if changed == 0 {
                let now_rev = session.fetch(config, &format!("SELECT revision FROM {DECKS} WHERE id = ?"), &[(&id).into()], &[K::Int]).await?;
                return Err(format!("conflict:{}", now_rev.first().map(|r| r[0].i()).unwrap_or(current)));
            }
            current + 1
        }
    };
    // Version History: every save is kept (the newest VERSIONS_KEEP per deck).
    session.exec(config, &format!("DELETE FROM {VERSIONS} WHERE deck = ? AND revision = ?"), &[(&id).into(), revision.into()]).await?;
    session
        .exec(
            config,
            &format!("INSERT INTO {VERSIONS} (deck, revision, author, saved, size, title, data) VALUES (?, ?, ?, ?, ?, ?, ?)"),
            &[(&id).into(), revision.into(), (&author).into(), stamp.into(), (packed.len() as i64).into(), (&title).into(), data.into()],
        )
        .await?;
    session.exec(config, &format!("DELETE FROM {VERSIONS} WHERE deck = ? AND revision <= ?"), &[(&id).into(), (revision - VERSIONS_KEEP).into()]).await?;
    touch_user(session, config, &author).await?;
    if author != owner {
        touch_user(session, config, &owner).await?;
    }
    Ok(revision)
}

/// The newest revision of a deck, when and by whom it was saved (co-authoring polls this).
pub async fn head(config: &DbConfig, id: &str) -> Result<DeckHead, String> {
    let mut session = Session::open(config).await?;
    let rows = session.fetch(config, &format!("SELECT revision, updated, editor, deleted FROM {DECKS} WHERE id = ?"), &[id.into()], &[K::Int, K::Int, K::Text, K::Int]).await?;
    session.commit(config).await?;
    let row = rows.into_iter().next().ok_or_else(not_found)?;
    Ok(DeckHead { revision: row[0].i(), updated: row[1].i(), editor: row[2].s(), deleted: row[3].i() != 0 })
}

/// The saved versions of a deck, newest first (no data).
pub async fn versions(config: &DbConfig, id: &str) -> Result<Vec<VersionSummary>, String> {
    let mut session = Session::open(config).await?;
    let rows = session
        .fetch(config, &format!("SELECT revision, author, saved, size, title FROM {VERSIONS} WHERE deck = ? ORDER BY revision DESC"), &[id.into()], &[K::Int, K::Text, K::Int, K::Int, K::Text])
        .await?;
    session.commit(config).await?;
    Ok(rows.into_iter().map(|r| VersionSummary { revision: r[0].i(), author: r[1].s(), saved: r[2].i(), size: r[3].i(), title: r[4].s() }).collect())
}

/// The packed `.myspeech` of one version.
pub async fn version_load(config: &DbConfig, id: &str, revision: i64) -> Result<Vec<u8>, String> {
    let mut session = Session::open(config).await?;
    let rows = session.fetch(config, &format!("SELECT data FROM {VERSIONS} WHERE deck = ? AND revision = ?"), &[id.into(), revision.into()], &[K::Text]).await?;
    session.commit(config).await?;
    let data = rows.into_iter().next().map(|r| r[0].s()).ok_or_else(|| tr!("이 버전은 라이브러리에 없습니다.", "This version is not in the library."))?;
    base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|e| tr!("라이브러리의 프레젠테이션이 손상되었습니다: {e}", "The presentation in the library is damaged: {e}"))
}

/// Records a heartbeat of `beat.session` on `beat.deck` (or removes it when `leave`) and answers the
/// other sessions whose heartbeat is younger than PRESENCE_ALIVE seconds. Stale rows are cleaned up.
pub async fn presence(config: &DbConfig, beat: &PresenceBeat) -> Result<Vec<Presence>, String> {
    let (deck, session_id) = (clip(beat.deck.trim(), 64), clip(beat.session.trim(), 64));
    if deck.is_empty() || session_id.is_empty() {
        return Err(tr!("공동 작업 정보가 잘못되었습니다.", "Invalid co-authoring information."));
    }
    let stamp = now();
    let mut session = Session::open(config).await?;
    let result = presence_in(&mut session, config, beat, &deck, &session_id, stamp).await;
    match result {
        Ok(rows) => {
            session.commit(config).await?;
            Ok(rows)
        }
        Err(error) => {
            session.rollback().await;
            Err(error)
        }
    }
}

async fn presence_in(session: &mut Session, config: &DbConfig, beat: &PresenceBeat, deck: &str, session_id: &str, stamp: i64) -> Result<Vec<Presence>, String> {
    session.exec(config, &format!("DELETE FROM {PRESENCE} WHERE deck = ? AND session = ?"), &[deck.into(), session_id.into()]).await?;
    if !beat.leave {
        session
            .exec(
                config,
                &format!("INSERT INTO {PRESENCE} (deck, session, name, color, slide, beat) VALUES (?, ?, ?, ?, ?, ?)"),
                &[deck.into(), session_id.into(), clip(beat.name.trim(), 200).into(), clip(&beat.color, 40).into(), clip(&beat.slide, 64).into(), stamp.into()],
            )
            .await?;
    }
    session.exec(config, &format!("DELETE FROM {PRESENCE} WHERE beat < ?"), &[(stamp - 3600).into()]).await?;
    let rows = session
        .fetch(
            config,
            &format!("SELECT session, name, color, slide, beat FROM {PRESENCE} WHERE deck = ? AND session <> ? AND beat >= ? ORDER BY name"),
            &[deck.into(), session_id.into(), (stamp - PRESENCE_ALIVE).into()],
            &[K::Text, K::Text, K::Text, K::Text, K::Int],
        )
        .await?;
    Ok(rows.into_iter().map(|r| Presence { session: r[0].s(), name: r[1].s(), color: r[2].s(), slide: r[3].s(), beat: r[4].i() }).collect())
}

/// Everyone who used the library (for @mentions), by name.
pub async fn users(config: &DbConfig) -> Result<Vec<UserInfo>, String> {
    let mut session = Session::open(config).await?;
    let rows = session.fetch(config, &format!("SELECT name, color, seen FROM {USERS} ORDER BY name"), &[], &[K::Text, K::Text, K::Int]).await?;
    session.commit(config).await?;
    Ok(rows.into_iter().map(|r| UserInfo { name: r[0].s(), color: r[1].s(), seen: r[2].i() }).collect())
}

/// Deletes a deck: a tombstone (no data, deleted = 1, a new revision) so others see it went.
pub async fn delete(config: &DbConfig, id: &str) -> Result<(), String> {
    let mut session = Session::open(config).await?;
    session
        .exec(config, &format!("UPDATE {DECKS} SET deleted = 1, data = '', thumb = '', revision = revision + 1, updated = ? WHERE id = ?"), &[now().into(), id.into()])
        .await?;
    session.exec(config, &format!("DELETE FROM {VERSIONS} WHERE deck = ?"), &[id.into()]).await?;
    session.exec(config, &format!("DELETE FROM {PRESENCE} WHERE deck = ?"), &[id.into()]).await?;
    session.commit(config).await
}

/// 0 private, 1 everyone can open, 2 everyone can edit.
pub async fn set_shared(config: &DbConfig, id: &str, shared: i64) -> Result<(), String> {
    let mut session = Session::open(config).await?;
    let changed = session.exec(config, &format!("UPDATE {DECKS} SET shared = ? WHERE id = ? AND deleted = 0"), &[shared.clamp(0, 2).into(), id.into()]).await?;
    session.commit(config).await?;
    if changed == 0 {
        return Err(not_found());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn sqlite(path: &std::path::Path) -> DbConfig {
        DbConfig { kind: "sqlite".into(), file: Some(path.to_string_lossy().to_string()), ..Default::default() }
    }

    fn meta(id: &str, owner: &str, base: i64) -> SaveMeta {
        SaveMeta { id: id.into(), title: format!("발표 {id} 😀"), owner: owner.into(), slides: 3, thumb: "data:image/png;base64,AA==".into(), base_revision: base, ..Default::default() }
    }

    #[test]
    fn urls_for_each_database() {
        let mut config = DbConfig { kind: "mariadb".into(), host: Some("db.local".into()), port: None, database: Some("ws".into()), user: Some("me".into()), password: Some("p@ss:w/rd#1".into()), file: None };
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
        assert_eq!(placeholders("a = ?", Dialect::Sqlite), "a = ?");
        let my = schema(Dialect::MySql).join("\n");
        assert!(my.contains("LONGTEXT") && my.contains("utf8mb4") && my.contains(DECKS) && my.contains(USERS));
        let ms = schema(Dialect::MsSql);
        assert_eq!(ms.len(), 3);
        for dialect in [Dialect::Sqlite, Dialect::MySql, Dialect::Postgres, Dialect::MsSql] {
            let v2 = schema_v2_tables(dialect).join("\n");
            assert!(v2.contains(VERSIONS) && v2.contains(PRESENCE) && v2.contains("PRIMARY KEY (deck, revision)") && v2.contains("PRIMARY KEY (deck, session)"), "{dialect:?}");
            assert!(add_editor_column(dialect).contains("editor"));
            assert!(column_exists_sql(dialect, DECKS, "editor").starts_with("SELECT"));
            assert!(backfill_versions_sql(dialect).contains("NOT EXISTS"));
        }
        assert!(add_editor_column(Dialect::MsSql).contains(" ADD editor NVARCHAR"));
        assert!(backfill_versions_sql(Dialect::MsSql).contains("LEN(d.data)"));
        assert!(ms.iter().all(|s| s.starts_with("IF OBJECT_ID(") && !s.contains("IF NOT EXISTS")) && ms[0].contains("NVARCHAR(MAX)"));
        assert!(schema(Dialect::Postgres).iter().all(|s| s.contains("IF NOT EXISTS") && !s.contains("LONGTEXT")));
        let lite = schema(Dialect::Sqlite);
        assert!(lite[0].contains("PRIMARY KEY (id)") && lite[1].contains("PRIMARY KEY (name)"));
        for column in ["title", "owner", "shared", "revision", "updated", "slides", "thumb", "data", "deleted"] {
            assert!(lite[0].contains(&format!("{column} ")), "{column}");
        }
    }

    #[test]
    fn sqlite_save_list_load_conflict_force_share_delete() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("라이브러리 폴더").join("library.db");
        let config = sqlite(&path);
        tauri::async_runtime::block_on(async {
            assert!(test(&config).await.unwrap().starts_with("SQLite 3."), "SQLite 3.x");
            assert!(list(&config, "kim").await.unwrap().is_empty());
            // save (new)
            let r1 = save(&config, &meta("d1", "kim", 0), b"zip one").await.unwrap().revision;
            assert_eq!(r1, 1);
            assert_eq!(load(&config, "d1").await.unwrap(), b"zip one");
            // list: own decks only, without data
            let mine = list(&config, "kim").await.unwrap();
            assert_eq!(mine.len(), 1);
            assert_eq!((mine[0].title.as_str(), mine[0].slides, mine[0].revision, mine[0].shared), ("발표 d1 😀", 3, 1, 0));
            assert!(list(&config, "lee").await.unwrap().is_empty(), "private decks are not listed for others");
            // save again from the loaded revision
            let r2 = save(&config, &meta("d1", "kim", r1), b"zip two").await.unwrap().revision;
            assert_eq!(r2, 2);
            // conflict: saved from revision 1 while 2 is stored
            assert_eq!(save(&config, &meta("d1", "kim", r1), b"stale").await.unwrap_err(), "conflict:2");
            assert_eq!(load(&config, "d1").await.unwrap(), b"zip two", "a refused save writes nothing");
            // force
            let r3 = save(&config, &SaveMeta { force: true, ..meta("d1", "kim", r1) }, b"forced").await.unwrap().revision;
            assert_eq!(r3, 3);
            assert_eq!(load(&config, "d1").await.unwrap(), b"forced");
            // share: read-only, others list it but cannot save
            set_shared(&config, "d1", 1).await.unwrap();
            let theirs = list(&config, "lee").await.unwrap();
            assert_eq!((theirs.len(), theirs[0].owner.as_str(), theirs[0].shared), (1, "kim", 1));
            assert!(save(&config, &meta("d1", "lee", 3), b"lee").await.unwrap_err().contains("kim"));
            // share for editing: lee saves, owner and sharing stay
            set_shared(&config, "d1", 2).await.unwrap();
            let r4 = save(&config, &SaveMeta { shared: 0, ..meta("d1", "lee", 3) }, b"lee edit").await.unwrap().revision;
            assert_eq!(r4, 4);
            let seen = list(&config, "kim").await.unwrap();
            assert_eq!((seen[0].owner.as_str(), seen[0].shared, seen[0].revision), ("kim", 2, 4));
            // a second deck, newest first
            save(&config, &meta("d2", "lee", 0), b"d2").await.unwrap();
            let all = list(&config, "lee").await.unwrap();
            assert_eq!(all.len(), 2);
            assert!(all[0].updated >= all[1].updated);
            // delete = tombstone
            delete(&config, "d1").await.unwrap();
            assert!(load(&config, "d1").await.is_err());
            assert_eq!(list(&config, "kim").await.unwrap().len(), 0);
            assert!(set_shared(&config, "d1", 1).await.is_err());
            // a deleted deck saved again starts over (no conflict)
            let again = save(&config, &meta("d1", "park", 0), b"back").await.unwrap().revision;
            assert_eq!(again, 6, "tombstone revision 5 + 1");
            assert_eq!(list(&config, "park").await.unwrap()[0].owner, "park");
            assert!(save(&config, &meta(" ", "x", 0), b"").await.is_err());
            // users were recorded
            let mut session = Session::open(&config).await.unwrap();
            let users = session.fetch(&config, &format!("SELECT name FROM {USERS}"), &[], &[K::Text]).await.unwrap();
            session.commit(&config).await.unwrap();
            assert_eq!(users.len(), 3);
        });
        assert!(path.is_file());
    }

    /// Version History and co-authoring presence on SQLite.
    #[test]
    fn sqlite_versions_head_presence_users() {
        let dir = tempfile::tempdir().unwrap();
        let config = sqlite(&dir.path().join("v.db"));
        tauri::async_runtime::block_on(async {
            let r1 = save(&config, &meta("d1", "kim", 0), b"one").await.unwrap().revision;
            set_shared(&config, "d1", 2).await.unwrap();
            let r2 = save(&config, &SaveMeta { author: "lee".into(), ..meta("d1", "kim", r1) }, b"two!").await.unwrap().revision;
            let r3 = save(&config, &meta("d1", "kim", r2), b"three").await.unwrap().revision;
            let list = versions(&config, "d1").await.unwrap();
            assert_eq!(list.iter().map(|v| v.revision).collect::<Vec<_>>(), vec![3, 2, 1], "newest first");
            assert_eq!((list[1].author.as_str(), list[1].size), ("lee", 4));
            assert_eq!(list[0].title, "발표 d1 😀");
            assert_eq!(version_load(&config, "d1", 2).await.unwrap(), b"two!");
            assert_eq!(version_load(&config, "d1", 1).await.unwrap(), b"one");
            assert!(version_load(&config, "d1", 9).await.is_err());
            let h = head(&config, "d1").await.unwrap();
            assert_eq!((h.revision, h.editor.as_str(), h.deleted), (r3, "kim", false));
            let h2 = head(&config, "d1").await;
            assert!(h2.is_ok());
            assert!(head(&config, "nope").await.is_err());
            // presence: each session sees the others, not itself; leave removes it
            let beat = |session: &str, name: &str, slide: &str, leave: bool| PresenceBeat { deck: "d1".into(), session: session.into(), name: name.into(), color: "#f00".into(), slide: slide.into(), leave };
            assert!(presence(&config, &beat("a", "kim", "s1", false)).await.unwrap().is_empty());
            let seen = presence(&config, &beat("b", "lee", "s2", false)).await.unwrap();
            assert_eq!(seen.len(), 1);
            assert_eq!((seen[0].name.as_str(), seen[0].slide.as_str(), seen[0].color.as_str()), ("kim", "s1", "#f00"));
            let seen = presence(&config, &beat("a", "kim", "s3", false)).await.unwrap();
            assert_eq!((seen.len(), seen[0].name.as_str(), seen[0].slide.as_str()), (1, "lee", "s2"));
            presence(&config, &beat("b", "lee", "s2", true)).await.unwrap();
            assert!(presence(&config, &beat("a", "kim", "s3", false)).await.unwrap().is_empty(), "lee left");
            assert!(presence(&config, &PresenceBeat::default()).await.is_err());
            // users for @mentions
            let names: Vec<String> = users(&config).await.unwrap().into_iter().map(|u| u.name).collect();
            assert_eq!(names, vec!["kim".to_string(), "lee".to_string()]);
            // pruning keeps the newest VERSIONS_KEEP
            let mut rev = r3;
            for _ in 0..(VERSIONS_KEEP + 2) {
                rev = save(&config, &meta("d1", "kim", rev), b"x").await.unwrap().revision;
            }
            let list = versions(&config, "d1").await.unwrap();
            assert_eq!(list.len() as i64, VERSIONS_KEEP);
            assert_eq!(list[0].revision, rev);
            // a deleted deck loses its history
            delete(&config, "d1").await.unwrap();
            assert!(versions(&config, "d1").await.unwrap().is_empty());
        });
    }

    /// Saves and co-authoring heartbeats at the same moment wait for each other instead of failing
    /// with "database is locked" (SQLite: BEGIN IMMEDIATE).
    #[test]
    fn sqlite_concurrent_saves_and_heartbeats() {
        let dir = tempfile::tempdir().unwrap();
        let config = sqlite(&dir.path().join("busy.db"));
        tauri::async_runtime::block_on(async {
            save(&config, &meta("c1", "kim", 0), b"zero").await.unwrap();
            let mut tasks = Vec::new();
            for i in 0..12 {
                let config = config.clone();
                tasks.push(tauri::async_runtime::spawn(async move {
                    if i % 3 == 0 {
                        save(&config, &SaveMeta { force: true, ..meta("c1", "kim", 0) }, b"again").await.map(|_| ())
                    } else {
                        presence(&config, &PresenceBeat { deck: "c1".into(), session: format!("s{i}"), name: format!("u{i}"), ..Default::default() }).await.map(|_| ())
                    }
                }));
            }
            for task in tasks {
                task.await.unwrap().unwrap();
            }
            assert_eq!(head(&config, "c1").await.unwrap().revision, 5);
        });
    }

    /// A library made by an older MySpeechMaster (schema 1: decks + users only, no editor column)
    /// is migrated on first use: tables added, column added, current data copied in as a version.
    #[test]
    fn sqlite_schema_1_library_is_migrated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("old.db");
        let config = sqlite(&path);
        tauri::async_runtime::block_on(async {
            use sqlx::Connection;
            DRIVERS.call_once(install_default_drivers);
            let mut c = sqlx::AnyConnection::connect(&config.url().unwrap()).await.unwrap();
            for sql in [
                format!("CREATE TABLE {DECKS} (id TEXT NOT NULL, title VARCHAR(500) NOT NULL, owner VARCHAR(200) NOT NULL, shared INTEGER NOT NULL, revision INTEGER NOT NULL, updated INTEGER NOT NULL, slides INTEGER NOT NULL, thumb TEXT NOT NULL, data TEXT NOT NULL, deleted INTEGER NOT NULL, PRIMARY KEY (id))"),
                format!("CREATE TABLE {USERS} (name VARCHAR(200) NOT NULL, color VARCHAR(40) NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY (name))"),
                format!("INSERT INTO {DECKS} VALUES ('old1', 'Old deck', 'park', 0, 7, 1000, 2, '', 'b2xkIGRhdGE=', 0)"),
                format!("INSERT INTO {DECKS} VALUES ('gone', 'Gone', 'park', 0, 3, 1000, 1, '', '', 1)"),
            ] {
                sqlx::query(&sql).execute(&mut c).await.unwrap();
            }
            c.close().await.unwrap();
            // first use migrates
            let mut session = Session::open(&config).await.unwrap();
            assert_eq!(session.schema_version(&config).await.unwrap(), SCHEMA_VERSION);
            let cols = session.fetch(&config, &column_exists_sql(Dialect::Sqlite, DECKS, "editor"), &[], &[K::Int]).await.unwrap();
            session.commit(&config).await.unwrap();
            assert_eq!(cols[0][0].i(), 1);
            let list = versions(&config, "old1").await.unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!((list[0].revision, list[0].author.as_str(), list[0].saved, list[0].title.as_str()), (7, "park", 1000, "Old deck"));
            assert_eq!(version_load(&config, "old1", 7).await.unwrap(), b"old data");
            assert!(versions(&config, "gone").await.unwrap().is_empty(), "tombstones get no version");
            // the old deck keeps working: save from revision 7
            let r = save(&config, &SaveMeta { author: "kim".into(), ..meta("old1", "park", 7) }, b"new").await.unwrap().revision;
            assert_eq!(r, 8);
            assert_eq!(head(&config, "old1").await.unwrap().editor, "kim");
            assert_eq!(versions(&config, "old1").await.unwrap().len(), 2);
            // running the migration again changes nothing
            forget(&config).await;
            let mut session = Session::open(&config).await.unwrap();
            session.migrate(&config).await.unwrap();
            session.commit(&config).await.unwrap();
            assert_eq!(versions(&config, "old1").await.unwrap().len(), 2);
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
    }

    /// Server databases, when the environment names one: MYSPEECH_TEST_MYSQL / _MARIADB / _POSTGRES /
    /// _MSSQL = host|port|user|password. The test creates a database of its own
    /// (myspeech_test_<time>), works in it through the same code the app uses, and drops it again.
    #[test]
    fn server_databases_from_the_environment() {
        for (var, kind) in [("MYSPEECH_TEST_MYSQL", "mysql"), ("MYSPEECH_TEST_MARIADB", "mariadb"), ("MYSPEECH_TEST_POSTGRES", "postgres"), ("MYSPEECH_TEST_MSSQL", "mssql")] {
            let Ok(spec) = std::env::var(var) else { continue };
            let parts: Vec<&str> = spec.split('|').collect();
            let [host, port, user, password] = parts[..] else { panic!("{var}=host|port|user|password") };
            let database = format!("myspeech_test_{}_{}", now(), std::process::id());
            let config = DbConfig { kind: kind.into(), host: Some(host.into()), port: port.parse().ok(), user: Some(user.into()), password: Some(password.into()), database: Some(database), file: None };
            tauri::async_runtime::block_on(async {
                assert!(test(&config).await.is_err(), "the database does not exist yet");
                create_database(&config).await.unwrap();
                let outcome = async {
                    test(&config).await?;
                    let big = vec![7u8; 300_000];
                    let r1 = save(&config, &meta("s1", "가나다", 0), &big).await?.revision;
                    if load(&config, "s1").await? != big { return Err("data".to_string()); }
                    let listed = list(&config, "가나다").await?;
                    if listed.len() != 1 || listed[0].title != "발표 s1 😀" { return Err(format!("list {listed:?}")); }
                    save(&config, &meta("s1", "가나다", r1), b"two").await?;
                    match save(&config, &meta("s1", "가나다", r1), b"stale").await {
                        Err(e) if e == format!("conflict:{}", r1 + 1) => {}
                        other => return Err(format!("conflict expected: {other:?}")),
                    }
                    let history = versions(&config, "s1").await?;
                    if history.iter().map(|v| v.revision).collect::<Vec<_>>() != vec![r1 + 1, r1] { return Err(format!("versions {history:?}")); }
                    if version_load(&config, "s1", r1).await? != big { return Err("version data".into()); }
                    if head(&config, "s1").await?.revision != r1 + 1 { return Err("head".into()); }
                    let beat = |session: &str, name: &str| PresenceBeat { deck: "s1".into(), session: session.into(), name: name.into(), color: "#0af".into(), slide: "s9".into(), leave: false };
                    presence(&config, &beat("x", "가나다")).await?;
                    let others = presence(&config, &beat("y", "other")).await?;
                    if others.len() != 1 || others[0].name != "가나다" { return Err(format!("presence {others:?}")); }
                    if !users(&config).await?.iter().any(|u| u.name == "가나다") { return Err("users".into()); }
                    set_shared(&config, "s1", 1).await?;
                    if list(&config, "other").await?.len() != 1 { return Err("shared".into()); }
                    delete(&config, "s1").await?;
                    if !list(&config, "가나다").await?.is_empty() { return Err("deleted".into()); }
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
