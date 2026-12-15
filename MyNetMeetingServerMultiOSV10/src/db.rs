//! The database the server keeps its records in: SQLite (a file in the data folder, the default),
//! MySQL, MariaDB, PostgreSQL or Microsoft SQL Server. Every engine holds the same one table,
//! `mymeet_documents` (name, body, updated): a record set (accounts, scheduled meetings, history, …)
//! is one row, its body the JSON the server used to keep in a file of that name (store.rs).
use crate::config::{Config, DbConn};
use std::path::Path;
use std::time::Duration;

pub const TABLE: &str = "mymeet_documents";
/// The engines, as the settings name them.
pub const KINDS: [&str; 5] = ["sqlite", "mysql", "mariadb", "postgres", "mssql"];
const TIMEOUT: Duration = Duration::from_secs(8);

pub fn default_port(kind: &str) -> u16 {
    match kind {
        "mysql" | "mariadb" => 3306,
        "postgres" => 5432,
        "mssql" => 1433,
        _ => 0,
    }
}

/// An open connection to one of the engines.
pub enum Db {
    Sqlite(rusqlite::Connection),
    Mysql(Box<mysql::Conn>),
    Postgres(Box<postgres::Client>),
    Mssql(Box<Mssql>),
}

/// SQL Server's driver is asynchronous: it runs on a runtime of its own, one call at a time.
pub struct Mssql {
    rt: tokio::runtime::Runtime,
    client: tiberius::Client<tokio_util::compat::Compat<tokio::net::TcpStream>>,
}

fn err(e: impl std::fmt::Display) -> String {
    let text = e.to_string();
    // A wrong user or password, as each engine says it (MariaDB on Windows offers GSSAPI after a
    // wrong password; PostgreSQL 28P01; SQL Server 18456).
    let lower = text.to_lowercase();
    if ["access denied", "auth_gssapi_client", "password authentication failed", "28p01", "login failed for user", "18456"].iter().any(|k| lower.contains(k)) {
        return "db.auth".into();
    }
    text
}

/// A SQLite file: an absolute path, or one in the data folder (empty: mymeet.db).
pub fn sqlite_path(conn: &DbConn, data_dir: &Path) -> std::path::PathBuf {
    let file = conn.file.trim();
    if file.is_empty() {
        return data_dir.join("mymeet.db");
    }
    let p = Path::new(file);
    if p.is_absolute() {
        p.to_path_buf()
    } else {
        data_dir.join(p)
    }
}

impl Db {
    /// Opens `kind` with its connection settings and makes the table when it is not there.
    pub fn open(kind: &str, conn: &DbConn, data_dir: &Path) -> Result<Db, String> {
        let mut db = match kind {
            "sqlite" => {
                let path = sqlite_path(conn, data_dir);
                if let Some(dir) = path.parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                let c = rusqlite::Connection::open(&path).map_err(err)?;
                c.busy_timeout(Duration::from_secs(5)).map_err(err)?;
                // Written at once and safely, read while written.
                c.pragma_update(None, "journal_mode", "WAL").map_err(err)?;
                Db::Sqlite(c)
            }
            "mysql" | "mariadb" => Db::Mysql(Box::new(open_mysql(conn)?)),
            "postgres" => Db::Postgres(Box::new(open_postgres(conn)?)),
            "mssql" => Db::Mssql(Box::new(open_mssql(conn)?)),
            other => return Err(format!("db.unknownKind: {other}")),
        };
        db.create_table()?;
        Ok(db)
    }

    fn create_table(&mut self) -> Result<(), String> {
        match self {
            Db::Sqlite(c) => c.execute_batch(&format!("CREATE TABLE IF NOT EXISTS {TABLE} (name TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL)")).map_err(err),
            Db::Mysql(c) => {
                use mysql::prelude::Queryable;
                c.query_drop(format!("CREATE TABLE IF NOT EXISTS {TABLE} (name VARCHAR(190) NOT NULL PRIMARY KEY, body LONGTEXT NOT NULL, updated BIGINT NOT NULL) DEFAULT CHARSET=utf8mb4")).map_err(err)
            }
            Db::Postgres(c) => c.batch_execute(&format!("CREATE TABLE IF NOT EXISTS {TABLE} (name VARCHAR(190) PRIMARY KEY, body TEXT NOT NULL, updated BIGINT NOT NULL)")).map_err(err),
            Db::Mssql(m) => {
                let sql = format!("IF OBJECT_ID(N'{TABLE}', N'U') IS NULL CREATE TABLE {TABLE} (name NVARCHAR(190) NOT NULL PRIMARY KEY, body NVARCHAR(MAX) NOT NULL, updated BIGINT NOT NULL)");
                m.rt.block_on(async { m.client.simple_query(sql).await?.into_results().await }).map(|_| ()).map_err(err)
            }
        }
    }

    /// The engine's name and version ("SQLite 3.46.0", "MariaDB 11.4.2", …).
    pub fn version(&mut self) -> Result<String, String> {
        match self {
            Db::Sqlite(_) => Ok(format!("SQLite {}", rusqlite::version())),
            Db::Mysql(c) => {
                use mysql::prelude::Queryable;
                let v: Option<String> = c.query_first("SELECT VERSION()").map_err(err)?;
                let v = v.unwrap_or_default();
                Ok(if v.to_lowercase().contains("mariadb") { format!("MariaDB {}", v.split('-').next().unwrap_or(&v)) } else { format!("MySQL {v}") })
            }
            Db::Postgres(c) => {
                let row = c.query_one("SHOW server_version", &[]).map_err(err)?;
                Ok(format!("PostgreSQL {}", row.get::<_, String>(0)))
            }
            Db::Mssql(m) => {
                let row = m.rt.block_on(async { m.client.simple_query("SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(64))").await?.into_row().await }).map_err(err)?;
                Ok(format!("SQL Server {}", row.and_then(|r| r.get::<&str, _>(0).map(str::to_string)).unwrap_or_default()))
            }
        }
    }

    /// A record set's JSON, or None when the database has none of that name.
    pub fn get(&mut self, name: &str) -> Result<Option<String>, String> {
        match self {
            Db::Sqlite(c) => {
                use rusqlite::OptionalExtension;
                c.query_row(&format!("SELECT body FROM {TABLE} WHERE name = ?1"), [name], |r| r.get::<_, String>(0)).optional().map_err(err)
            }
            Db::Mysql(c) => {
                use mysql::prelude::Queryable;
                c.exec_first(format!("SELECT body FROM {TABLE} WHERE name = ?"), (name,)).map_err(err)
            }
            Db::Postgres(c) => Ok(c.query_opt(&format!("SELECT body FROM {TABLE} WHERE name = $1"), &[&name]).map_err(err)?.map(|r| r.get::<_, String>(0))),
            Db::Mssql(m) => {
                let sql = format!("SELECT body FROM {TABLE} WHERE name = @P1");
                let row = m.rt.block_on(async { m.client.query(sql, &[&name]).await?.into_row().await }).map_err(err)?;
                Ok(row.and_then(|r| r.get::<&str, _>(0).map(str::to_string)))
            }
        }
    }

    /// Keeps a record set (made or replaced).
    pub fn put(&mut self, name: &str, body: &str) -> Result<(), String> {
        let now = crate::config::now_ms() as i64;
        match self {
            Db::Sqlite(c) => c
                .execute(&format!("INSERT INTO {TABLE} (name, body, updated) VALUES (?1, ?2, ?3) ON CONFLICT(name) DO UPDATE SET body = excluded.body, updated = excluded.updated"), rusqlite::params![name, body, now])
                .map(|_| ())
                .map_err(err),
            Db::Mysql(c) => {
                use mysql::prelude::Queryable;
                c.exec_drop(format!("INSERT INTO {TABLE} (name, body, updated) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE body = VALUES(body), updated = VALUES(updated)"), (name, body, now)).map_err(err)
            }
            Db::Postgres(c) => c
                .execute(&format!("INSERT INTO {TABLE} (name, body, updated) VALUES ($1, $2, $3) ON CONFLICT (name) DO UPDATE SET body = EXCLUDED.body, updated = EXCLUDED.updated"), &[&name, &body, &now])
                .map(|_| ())
                .map_err(err),
            Db::Mssql(m) => {
                let sql = format!("UPDATE {TABLE} SET body = @P2, updated = @P3 WHERE name = @P1; IF @@ROWCOUNT = 0 INSERT INTO {TABLE} (name, body, updated) VALUES (@P1, @P2, @P3);");
                m.rt.block_on(async { m.client.execute(sql, &[&name, &body, &now]).await }).map(|_| ()).map_err(err)
            }
        }
    }

    /// The names of the record sets kept.
    pub fn names(&mut self) -> Result<Vec<String>, String> {
        let sql = format!("SELECT name FROM {TABLE} ORDER BY name");
        match self {
            Db::Sqlite(c) => {
                let mut st = c.prepare(&sql).map_err(err)?;
                let rows = st.query_map([], |r| r.get::<_, String>(0)).map_err(err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(err)
            }
            Db::Mysql(c) => {
                use mysql::prelude::Queryable;
                c.query(sql).map_err(err)
            }
            Db::Postgres(c) => Ok(c.query(&sql, &[]).map_err(err)?.iter().map(|r| r.get::<_, String>(0)).collect()),
            Db::Mssql(m) => {
                let rows = m.rt.block_on(async { m.client.simple_query(sql).await?.into_first_result().await }).map_err(err)?;
                Ok(rows.iter().filter_map(|r| r.get::<&str, _>(0).map(str::to_string)).collect())
            }
        }
    }

    /// Removes a record set (tests, and a reset).
    pub fn delete(&mut self, name: &str) -> Result<(), String> {
        match self {
            Db::Sqlite(c) => c.execute(&format!("DELETE FROM {TABLE} WHERE name = ?1"), [name]).map(|_| ()).map_err(err),
            Db::Mysql(c) => {
                use mysql::prelude::Queryable;
                c.exec_drop(format!("DELETE FROM {TABLE} WHERE name = ?"), (name,)).map_err(err)
            }
            Db::Postgres(c) => c.execute(&format!("DELETE FROM {TABLE} WHERE name = $1"), &[&name]).map(|_| ()).map_err(err),
            Db::Mssql(m) => {
                let sql = format!("DELETE FROM {TABLE} WHERE name = @P1");
                m.rt.block_on(async { m.client.execute(sql, &[&name]).await }).map(|_| ()).map_err(err)
            }
        }
    }
}

fn host_of(conn: &DbConn) -> String {
    let h = conn.host.trim();
    if h.is_empty() { "localhost".into() } else { h.to_string() }
}

fn port_of(conn: &DbConn, kind: &str) -> u16 {
    if conn.port == 0 { default_port(kind) } else { conn.port }
}

/// A database name: letters, digits and `_ - $` (it is put into SQL as a name, not as a value).
pub fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || "_-$".contains(c))
}

fn open_mysql(conn: &DbConn) -> Result<mysql::Conn, String> {
    if !valid_name(conn.database.trim()) {
        return Err("db.badName".into());
    }
    let base = || {
        let mut o = mysql::OptsBuilder::new()
            .ip_or_hostname(Some(host_of(conn)))
            .tcp_port(port_of(conn, "mysql"))
            .user(Some(conn.user.trim().to_string()))
            .pass(Some(conn.password.clone()))
            .tcp_connect_timeout(Some(TIMEOUT))
            .read_timeout(Some(Duration::from_secs(30)))
            .write_timeout(Some(Duration::from_secs(30)));
        if conn.tls {
            o = o.ssl_opts(Some(mysql::SslOpts::default().with_danger_accept_invalid_certs(conn.trust_cert)));
        }
        o
    };
    let db = conn.database.trim().to_string();
    match mysql::Conn::new(base().db_name(Some(db.clone()))) {
        Ok(c) => Ok(c),
        // No such database yet (error 1049): made when the user may, then opened.
        Err(mysql::Error::MySqlError(e)) if e.code == 1049 => {
            use mysql::prelude::Queryable;
            let mut c = mysql::Conn::new(base()).map_err(err)?;
            c.query_drop(format!("CREATE DATABASE IF NOT EXISTS `{db}` CHARACTER SET utf8mb4")).map_err(err)?;
            c.select_db(&db).map_err(err)?;
            Ok(c)
        }
        Err(e) => Err(err(e)),
    }
}

fn open_postgres(conn: &DbConn) -> Result<postgres::Client, String> {
    if !valid_name(conn.database.trim()) {
        return Err("db.badName".into());
    }
    let mut c = postgres::Config::new();
    c.host(&host_of(conn)).port(port_of(conn, "postgres")).user(conn.user.trim()).password(&conn.password).dbname(conn.database.trim()).connect_timeout(TIMEOUT).application_name("MyNetMeetingServer");
    let tls = match conn.tls {
        true => Some(native_tls::TlsConnector::builder().danger_accept_invalid_certs(conn.trust_cert).build().map_err(err)?),
        false => None,
    };
    let connect = |c: &postgres::Config| -> Result<postgres::Client, postgres::Error> {
        match &tls {
            Some(t) => c.connect(postgres_native_tls::MakeTlsConnector::new(t.clone())),
            None => c.connect(postgres::NoTls),
        }
    };
    match connect(&c) {
        Ok(client) => Ok(client),
        // No such database yet: made through the "postgres" one, as MySQL's is made on first use.
        Err(e) if e.code() == Some(&postgres::error::SqlState::INVALID_CATALOG_NAME) => {
            let mut admin = c.clone();
            admin.dbname("postgres");
            let mut a = connect(&admin).map_err(err)?;
            a.batch_execute(&format!("CREATE DATABASE \"{}\"", conn.database.trim())).map_err(err)?;
            drop(a);
            connect(&c).map_err(err)
        }
        Err(e) => Err(err(e)),
    }
}

fn open_mssql(conn: &DbConn) -> Result<Mssql, String> {
    use tokio_util::compat::TokioAsyncWriteCompatExt;
    if !valid_name(conn.database.trim()) {
        return Err("db.badName".into());
    }
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(err)?;
    let mut config = tiberius::Config::new();
    config.host(host_of(conn));
    config.port(port_of(conn, "mssql"));
    config.authentication(tiberius::AuthMethod::sql_server(conn.user.trim(), &conn.password));
    config.database(conn.database.trim());
    config.application_name("MyNetMeetingServer");
    if conn.tls {
        config.encryption(tiberius::EncryptionLevel::Required);
    } else {
        // Only the login is encrypted (the server's own certificate).
        config.encryption(tiberius::EncryptionLevel::Off);
    }
    if conn.trust_cert || !conn.tls {
        config.trust_cert();
    }
    let client = rt
        .block_on(async {
            let tcp = tokio::time::timeout(TIMEOUT, tokio::net::TcpStream::connect(config.get_addr())).await.map_err(|_| "db.timeout".to_string())?.map_err(err)?;
            tcp.set_nodelay(true).map_err(err)?;
            tokio::time::timeout(TIMEOUT, tiberius::Client::connect(config, tcp.compat_write())).await.map_err(|_| "db.timeout".to_string())?.map_err(err)
        })?;
    Ok(Mssql { rt, client })
}

/// Where the records are: the SQLite file, or host:port/database.
pub fn location(kind: &str, conn: &DbConn, data_dir: &Path) -> String {
    if kind == "sqlite" {
        sqlite_path(conn, data_dir).display().to_string()
    } else {
        format!("{}:{}/{}", host_of(conn), port_of(conn, kind), conn.database.trim())
    }
}

/// Opens the engine the settings choose (for the "Test" button and at start).
pub fn open_configured(cfg: &Config, data_dir: &Path) -> Result<Db, String> {
    Db::open(&cfg.db_kind, cfg.db_conn(&cfg.db_kind), data_dir)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// put / get / names / delete on any engine (the engine tests in tests/db.rs use it too).
    pub fn round_trip(db: &mut Db) {
        let name = format!("test-{}.json", rand::random::<u32>());
        assert_eq!(db.get(&name).unwrap(), None, "nothing yet");
        db.put(&name, "{\"a\":1}").unwrap();
        assert_eq!(db.get(&name).unwrap().as_deref(), Some("{\"a\":1}"));
        let big = format!("[{}]", (0..20_000).map(|i| format!("\"한글 {i}\"")).collect::<Vec<_>>().join(","));
        db.put(&name, &big).unwrap();
        assert_eq!(db.get(&name).unwrap().as_deref(), Some(big.as_str()), "replaced, long text and Korean kept");
        assert!(db.names().unwrap().contains(&name));
        db.delete(&name).unwrap();
        assert_eq!(db.get(&name).unwrap(), None);
    }

    #[test]
    fn sqlite_keeps_record_sets() {
        let dir = std::env::temp_dir().join(format!("mymeet-db-{}", rand::random::<u32>()));
        let conn = DbConn::default();
        let mut db = Db::open("sqlite", &conn, &dir).unwrap();
        assert!(db.version().unwrap().starts_with("SQLite 3."));
        round_trip(&mut db);
        db.put("accounts.json", "[1]").unwrap();
        drop(db);
        let mut again = Db::open("sqlite", &conn, &dir).unwrap();
        assert_eq!(again.get("accounts.json").unwrap().as_deref(), Some("[1]"), "kept in the file");
        assert!(dir.join("mymeet.db").exists());
        drop(again);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `MYMEET_TEST_<KIND>` = `user:password@host:port/database` (add `?tls` for an encrypted line):
    /// the engine tests run against that server; `cargo xtask test` sets the MySQL / MariaDB ones up
    /// with a private MariaDB when one is installed.
    pub fn engine_conn(kind: &str) -> DbConn {
        let var = format!("MYMEET_TEST_{}", kind.to_uppercase());
        let spec = std::env::var(&var).unwrap_or_else(|_| panic!("set {var}=user:password@host:port/database"));
        let (spec, tls) = match spec.strip_suffix("?tls") {
            Some(s) => (s.to_string(), true),
            None => (spec, false),
        };
        let (cred, rest) = spec.rsplit_once('@').expect("user:password@host:port/database");
        let (user, password) = cred.split_once(':').unwrap_or((cred, ""));
        let (addr, database) = rest.split_once('/').unwrap_or((rest, "mymeet_test"));
        let (host, port) = addr.rsplit_once(':').map(|(h, p)| (h, p.parse().expect("port"))).unwrap_or((addr, default_port(kind)));
        DbConn { file: String::new(), host: host.into(), port, database: database.into(), user: user.into(), password: password.into(), tls, trust_cert: true }
    }

    fn engine(kind: &str) {
        let conn = engine_conn(kind);
        let dir = std::env::temp_dir();
        let mut db = Db::open(kind, &conn, &dir).unwrap_or_else(|e| panic!("{kind}: {e}"));
        let version = db.version().unwrap();
        assert!(!version.is_empty());
        round_trip(&mut db);
        drop(db);
        // A second connection sees the table made by the first (no "already exists" error).
        let mut again = Db::open(kind, &conn, &dir).unwrap();
        round_trip(&mut again);
    }

    #[test]
    #[ignore = "needs MYMEET_TEST_MYSQL"]
    fn mysql_engine() {
        engine("mysql")
    }

    #[test]
    #[ignore = "needs MYMEET_TEST_MARIADB"]
    fn mariadb_engine() {
        engine("mariadb")
    }

    #[test]
    #[ignore = "needs MYMEET_TEST_POSTGRES"]
    fn postgres_engine() {
        engine("postgres")
    }

    #[test]
    #[ignore = "needs MYMEET_TEST_MSSQL"]
    fn mssql_engine() {
        engine("mssql")
    }

    #[test]
    fn names_and_paths() {
        assert!(valid_name("mymeet_1") && !valid_name("x; DROP") && !valid_name(""));
        let d = Path::new("C:/data");
        assert_eq!(sqlite_path(&DbConn::default(), d), d.join("mymeet.db"));
        assert_eq!(sqlite_path(&DbConn { file: "x/y.db".into(), ..DbConn::default() }, d), d.join("x/y.db"));
        assert_eq!(default_port("mariadb"), 3306);
        assert_eq!(default_port("mssql"), 1433);
        assert_eq!(err("Access denied for user 'root'@'localhost'"), "db.auth");
        assert_eq!(err("DriverError { Unknown authentication protocol: `auth_gssapi_client` }"), "db.auth");
        assert_eq!(err("connection refused"), "connection refused");
        assert!(matches!(Db::open("oracle", &DbConn::default(), d), Err(e) if e.starts_with("db.unknownKind")));
    }
}
