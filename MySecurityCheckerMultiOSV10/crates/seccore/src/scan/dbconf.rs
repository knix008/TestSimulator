//! The settings files of databases (MySQL and MariaDB, PostgreSQL, MongoDB, Redis, Oracle), on this computer or in
//! a project folder.
use super::host::Checks;
use super::unix::lines;
use std::path::PathBuf;

pub fn kind(name: &str) -> Option<&'static str> {
    Some(match name.to_lowercase().as_str() {
        "my.cnf" | "my.ini" | "mysqld.cnf" | "50-server.cnf" | "mariadb-server.cnf" => "mysql",
        "postgresql.conf" => "postgres",
        "pg_hba.conf" => "hba",
        "mongod.conf" | "mongod.cfg" => "mongo",
        "redis.conf" | "redis.windows.conf" | "redis.windows-service.conf" => "redis",
        "listener.ora" => "listener",
        "sqlnet.ora" => "sqlnet",
        _ => return None,
    })
}
fn off(v: &str) -> bool {
    matches!(v.to_lowercase().as_str(), "" | "0" | "off" | "false" | "no" | "none" | "disabled")
}
fn local(v: &str) -> bool {
    v.split([',', ' ']).map(|a| a.trim().trim_start_matches('-')).filter(|a| !a.is_empty()).all(|a| ["localhost", "::1"].contains(&a) || a.starts_with("127."))
}

/// `whole`: this is the file the server really reads, so what is missing is missing.
pub fn judge(kind: &str, place: &str, text: &str, whole: bool, c: &mut Checks) {
    match kind {
        "mysql" => {
            let mut inside = false;
            let mut rows: Vec<(String, String)> = vec![];
            for l in lines(text) {
                if l.starts_with('[') { inside = ["[mysqld", "[server]", "[mariadb"].iter().any(|s| l.starts_with(s)); continue }
                if inside { let (k, v) = l.split_once('=').unwrap_or((l, "")); rows.push((k.trim().replace('-', "_").to_lowercase(), v.trim().trim_matches(['"', '\'']).to_string())) }
            }
            if rows.is_empty() { return }
            let get = |k: &str| rows.iter().rev().find(|r| r.0 == k).map(|r| r.1.as_str());
            let alone = get("skip_networking").is_some_and(|v| v.is_empty() || !off(v));
            let address = get("bind_address");
            c.is("conf.db-no-auth", get("skip_grant_tables").is_some_and(|v| v.is_empty() || !off(v)), place, |f| f.evidence("skip-grant-tables"));
            if whole || address.is_some() { c.is("conf.db-remote", !alone && address.is_none_or(|a| !local(a)) && !address.is_some_and(private), place, |f| f.evidence(format!("bind-address = {}", address.unwrap_or("*")))) }
            c.is("conf.db-hash", ["default_authentication_plugin", "authentication_policy"].iter().any(|k| get(k).is_some_and(|v| v.contains("mysql_native_password"))) || get("old_passwords").is_some_and(|v| !off(v)), place, |f| f.param("name", "mysql_native_password"));
            let infile = get("local_infile").is_some_and(|v| v.is_empty() || !off(v));
            c.is("conf.db-local-file", infile || get("secure_file_priv") == Some(""), place, |f| f.evidence(if infile { "local_infile = ON" } else { "secure_file_priv = \"\"" }));
            if whole {
                c.is("conf.db-no-tls", !alone && address.is_none_or(|a| !local(a)) && get("require_secure_transport").is_none_or(off), place, |f| f.evidence("require_secure_transport = OFF"));
                let audit = rows.iter().any(|r| r.0.contains("audit") || r.1.contains("audit")) || get("general_log").is_some_and(|v| v.is_empty() || !off(v));
                c.is("conf.db-no-log", !audit, place, |f| f.evidence("audit_log, server_audit, general_log: -"));
            }
        }
        "postgres" => {
            let get = |k: &str| lines(text).filter_map(|l| l.split_once('=').or_else(|| l.split_once(' '))).filter(|(n, _)| n.trim() == k).last().map(|(_, v)| v.split(" #").next().unwrap_or("").split('\t').next().unwrap_or("").trim().trim_matches('\'').to_string());
            let listen = get("listen_addresses").unwrap_or("localhost".into());
            c.is("conf.db-remote", listen.split(',').any(|a| ["*", "0.0.0.0", "::"].contains(&a.trim())), place, |f| f.evidence(format!("listen_addresses = '{listen}'")));
            c.is("conf.db-hash", get("password_encryption").is_some_and(|v| v.contains("md5") || v == "on"), place, |f| f.param("name", "md5"));
            if whole || get("ssl").is_some() { c.is("conf.db-no-tls", !local(&listen) && get("ssl").is_none_or(|v| off(&v)), place, |f| f.evidence("ssl = off")) }
            // Newer versions name the parts of a connection to log.
            if whole || get("log_connections").is_some() { c.is("conf.db-no-log", get("log_connections").is_none_or(|v| off(&v)) && !get("shared_preload_libraries").is_some_and(|v| v.contains("pgaudit")), place, |f| f.evidence("log_connections = off")) }
        }
        "hba" => {
            let rows: Vec<Vec<&str>> = lines(text).map(|l| l.split_whitespace().collect::<Vec<_>>()).filter(|r| r.len() >= 4).collect();
            let how = |r: &[&str]| if r[0] == "local" { r[3].to_string() } else if r.get(4).is_some_and(|m| m.starts_with(|c: char| c.is_ascii_digit())) { r.get(5).unwrap_or(&"").to_string() } else { r.get(4).unwrap_or(&"").to_string() };
            let named = |f: &dyn Fn(&Vec<&str>) -> bool| rows.iter().filter(|r| f(r)).map(|r| r.join(" ")).collect::<Vec<_>>();
            let trust = named(&|r| how(r) == "trust");
            c.is("conf.db-no-auth", !trust.is_empty(), place, |f| f.evidence(trust.join("\n")));
            let weak = named(&|r| matches!(how(r).as_str(), "md5" | "password"));
            c.is("conf.db-hash", !weak.is_empty(), place, |f| f.param("name", "md5, password").evidence(weak.join("\n")));
            let wide = named(&|r| r[0].starts_with("host") && matches!(r[3], "0.0.0.0/0" | "::/0" | "all") && how(r) != "reject");
            c.is("conf.db-remote", !wide.is_empty(), place, |f| f.evidence(wide.join("\n")));
            let plain = named(&|r| (r[0] == "host" || r[0] == "hostnossl") && !["127.0.0.1/32", "::1/128", "localhost", "samehost"].contains(&r[3]) && how(r) != "reject");
            c.is("conf.db-no-tls", !plain.is_empty(), place, |f| f.evidence(plain.join("\n")));
        }
        "mongo" => {
            let get = |k: &str| lines(text).filter_map(|l| l.split_once(':')).find(|(n, _)| n.trim() == k).map(|(_, v)| v.split(" #").next().unwrap_or("").trim().trim_matches(['"', '\'']).to_string());
            let open = get("bindIpAll").as_deref() == Some("true") || get("bindIp").is_some_and(|a| a.split(',').any(|a| ["0.0.0.0", "::", "*"].contains(&a.trim())));
            c.is("conf.db-remote", open, place, |f| f.evidence(format!("bindIp: {}", get("bindIp").unwrap_or("*".into()))));
            c.is("conf.db-no-auth", get("authorization").as_deref() != Some("enabled") && get("keyFile").is_none(), place, |f| f.evidence("security.authorization: -"));
            c.is("conf.db-no-tls", open && !get("mode").is_some_and(|m| m.starts_with("require")), place, |f| f.evidence("net.tls.mode: -"));
        }
        "redis" => {
            let get = |k: &str| lines(text).filter_map(|l| l.split_once(char::is_whitespace)).filter(|(n, _)| n.eq_ignore_ascii_case(k)).last().map(|(_, v)| v.trim().trim_matches('"').to_string());
            let open = get("bind").is_none_or(|a| !local(&a));
            let locked = get("requirepass").is_some_and(|p| !p.is_empty()) || get("aclfile").is_some() || lines(text).any(|l| l.starts_with("user ") && l.contains('>'));
            c.is("conf.db-remote", open && get("protected-mode").as_deref() == Some("no"), place, |f| f.evidence(format!("bind {}\nprotected-mode no", get("bind").unwrap_or("-".into()))));
            c.is("conf.db-no-auth", !locked, place, |f| f.evidence("requirepass: -"));
            c.is("conf.db-no-tls", open && get("tls-port").is_none_or(|p| p == "0"), place, |f| f.evidence("tls-port: -"));
        }
        "listener" => {
            let up = text.to_uppercase();
            c.is("conf.db-listener", !lines(&up).any(|l| l.starts_with("ADMIN_RESTRICTIONS") && l.ends_with("ON")) || lines(&up).any(|l| l.starts_with("LOCAL_OS_AUTHENTICATION") && l.ends_with("OFF")), place, |f| f.evidence("ADMIN_RESTRICTIONS_LISTENER: -"));
            c.is("conf.db-no-log", lines(&up).any(|l| l.starts_with("LOGGING_") && l.ends_with("OFF")), place, |f| f.evidence("LOGGING_LISTENER = OFF"));
        }
        "sqlnet" => {
            let up = text.to_uppercase();
            let get = |k: &str| lines(&up).filter_map(|l| l.split_once('=')).find(|(n, _)| n.trim() == k).map(|(_, v)| v.trim().trim_matches(['(', ')']).trim().to_string());
            c.is("conf.db-no-tls", !matches!(get("SQLNET.ENCRYPTION_SERVER").as_deref(), Some("REQUIRED")), place, |f| f.evidence(format!("SQLNET.ENCRYPTION_SERVER = {}", get("SQLNET.ENCRYPTION_SERVER").unwrap_or("-".into()))));
            let version = get("SQLNET.ALLOWED_LOGON_VERSION_SERVER").and_then(|v| v.trim_end_matches('A').parse::<u32>().ok());
            c.is("conf.db-hash", version.is_some_and(|v| v < 12), place, |f| f.param("name", "SQLNET.ALLOWED_LOGON_VERSION_SERVER"));
            c.is("conf.db-remote", get("TCP.VALIDNODE_CHECKING").as_deref() != Some("YES"), place, |f| f.evidence("TCP.VALIDNODE_CHECKING = -"));
        }
        _ => {}
    }
}
/// One internal address is a choice somebody made.
fn private(a: &str) -> bool {
    a.starts_with("10.") || a.starts_with("192.168.") || (16..32).any(|n| a.starts_with(&format!("172.{n}.")))
}

/// The databases of this computer, by the usual places of their files.
pub fn installed(c: &mut Checks) {
    let mut files: Vec<PathBuf> = ["/etc/my.cnf", "/etc/mysql/my.cnf", "/etc/mysql/mysql.conf.d/mysqld.cnf", "/etc/mysql/mariadb.conf.d/50-server.cnf", "/etc/my.cnf.d/mariadb-server.cnf", "/etc/mongod.conf", "/etc/redis/redis.conf", "/etc/redis.conf", "/opt/homebrew/etc/redis.conf", "/usr/local/etc/redis.conf"].iter().map(PathBuf::from).collect();
    // A version, then a cluster: /etc/postgresql/16/main.
    for up in ["/etc/postgresql", "/var/lib/pgsql", "C:\\Program Files\\PostgreSQL"] {
        for v in std::fs::read_dir(up).into_iter().flatten().flatten().map(|e| e.path()) {
            for d in [v.clone(), v.join("main"), v.join("data")] { files.extend(["postgresql.conf", "pg_hba.conf"].map(|n| d.join(n))) }
        }
    }
    for home in ["ORACLE_HOME", "TNS_ADMIN"].iter().filter_map(std::env::var_os).map(PathBuf::from) {
        for d in [home.clone(), home.join("network").join("admin")] { files.extend(["listener.ora", "sqlnet.ora"].map(|n| d.join(n))) }
    }
    #[cfg(windows)]
    {
        for v in std::fs::read_dir("C:\\ProgramData\\MySQL").into_iter().flatten().flatten() { files.push(v.path().join("my.ini")) }
        for d in super::webserver::places_of_services(&["mysqld", "mariadbd", "mongod", "redis-server", "postgres", "pg_ctl"]) {
            files.extend(["my.ini", "data\\my.ini", "bin\\mongod.cfg", "redis.windows-service.conf", "data\\postgresql.conf", "data\\pg_hba.conf"].map(|n| d.join(n)));
        }
    }
    files.sort();
    files.dedup();
    for p in files {
        let name = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
        match std::fs::read(&p) {
            Ok(b) => {
                if let Some(k) = kind(&name) { judge(k, &p.to_string_lossy(), &String::from_utf8_lossy(&b), true, c) }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    let m = std::fs::metadata(&p).map(|m| m.mode() & 0o777).unwrap_or(0);
                    c.is("conf.db-file-mode", m & if name.ends_with(".cnf") { 0o022 } else { 0o027 } != 0, &p.to_string_lossy(), |f| f.param("name", p.display()).evidence(format!("mode {m:04o}")));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => c.skipped.push(("needs-admin", p.display().to_string())),
            Err(_) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(name: &str, text: &str) -> Vec<String> {
        let mut c = Checks::default();
        judge(kind(name).expect(name), name, text, true, &mut c);
        c.found.iter().map(|f| f.rule.trim_start_matches("conf.db-").to_string()).collect()
    }
    #[test]
    fn open_databases() {
        assert_eq!(run("my.cnf", "[client]\nuser=a\n[mysqld]\nskip-grant-tables\nbind-address = 0.0.0.0\nlocal-infile=1\ndefault_authentication_plugin=mysql_native_password\n"), ["no-auth", "remote", "hash", "local-file", "no-tls", "no-log"]);
        assert_eq!(run("postgresql.conf", "listen_addresses = '*'\t\t# all\npassword_encryption = md5\n#ssl = on\n"), ["remote", "hash", "no-tls", "no-log"]);
        assert_eq!(run("pg_hba.conf", "local all all trust\nhost all all 0.0.0.0/0 md5\n"), ["no-auth", "hash", "remote", "no-tls"]);
        assert_eq!(run("mongod.conf", "net:\n  port: 27017\n  bindIp: 0.0.0.0\n"), ["remote", "no-auth", "no-tls"]);
        assert_eq!(run("redis.conf", "bind 0.0.0.0\nprotected-mode no\n"), ["remote", "no-auth", "no-tls"]);
        assert_eq!(run("listener.ora", "LISTENER = (x)\n"), ["listener"]);
        assert_eq!(run("sqlnet.ora", "SQLNET.ALLOWED_LOGON_VERSION_SERVER=8\n"), ["no-tls", "hash", "remote"]);
    }
    #[test]
    fn kept_databases() {
        for (n, t) in [("my.cnf", "[mysqld]\nbind-address=127.0.0.1\nplugin-load-add=server_audit.so\n"), ("postgresql.conf", "listen_addresses = 'localhost'\nssl = on\nlog_connections = on\n"), ("pg_hba.conf", "local all all peer\nhost all all 127.0.0.1/32 scram-sha-256\nhostssl all all 10.0.0.0/8 scram-sha-256\n"), ("mongod.conf", "net:\n  bindIp: 127.0.0.1\nsecurity:\n  authorization: enabled\n"), ("redis.conf", "bind 127.0.0.1 -::1\nrequirepass x\n"), ("listener.ora", "ADMIN_RESTRICTIONS_LISTENER=ON\n"), ("sqlnet.ora", "SQLNET.ENCRYPTION_SERVER=REQUIRED\nTCP.VALIDNODE_CHECKING=YES\n")] { assert_eq!(run(n, t), [""; 0], "{n}") }
    }
}
