//! The settings of web servers (Apache, nginx, IIS, Tomcat, PHP): those installed on this computer and those
//! kept in a project folder.
use super::host::Checks;
use super::unix::lines;
use crate::model::Finding;
use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// What a file is, by its name and what is in it.
pub fn kind(name: &str, text: &str) -> Option<&'static str> {
    let name = name.to_lowercase();
    let low = || text.to_lowercase();
    Some(match name.as_str() {
        "httpd.conf" | "apache2.conf" | ".htaccess" | "httpd-vhosts.conf" | "httpd-ssl.conf" => "apache",
        "nginx.conf" => "nginx",
        "web.config" | "applicationhost.config" => "iis",
        "server.xml" if text.contains("<Server") && text.contains("<Service") => "tomcat",
        "web.xml" if text.contains("org.apache.catalina.servlets") => "tomcat-web",
        "context.xml" if text.contains("<Context") => "tomcat-context",
        "tomcat-users.xml" => "tomcat-users",
        "php.ini" | "php.ini-production" => "php",
        n if n.ends_with(".conf") => {
            let t = low();
            if t.contains("<virtualhost") || t.contains("documentroot ") || t.contains("<directory ") { "apache" } else if server_block(&t) { "nginx" } else { return None }
        }
        _ => return None,
    })
}
fn server_block(t: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?m)^\s*(server|http|upstream\s+\S+)\s*\{").unwrap()).is_match(t)
}

/// Judges one configuration. `whole`: all its parts are here, so what is missing is missing.
pub fn judge(kind: &str, place: &str, text: &str, whole: bool, c: &mut Checks) {
    match kind {
        "apache" => apache(place, text, whole, c),
        "nginx" => nginx(place, text, whole, c),
        "iis" => iis(place, text, whole, c),
        "php" => php(place, text, c),
        "tomcat" | "tomcat-web" | "tomcat-context" | "tomcat-users" => tomcat(place, text, c),
        _ => {}
    }
}

/// A place where people's files end up, by its name.
fn uploads(path: &str) -> bool {
    let p = path.to_lowercase();
    ["upload", "attach", "userfiles"].iter().any(|w| p.contains(w))
}
fn old_tls(list: &str) -> Vec<String> {
    list.split([' ', ',', '+', ';', '"']).map(str::trim).filter(|p| ["sslv2", "sslv3", "tlsv1", "tlsv1.0", "tlsv1.1", "sslv2hello"].contains(&p.to_lowercase().as_str())).map(String::from).collect()
}

fn apache(place: &str, text: &str, whole: bool, c: &mut Checks) {
    let rows: Vec<(String, String)> = lines(text).map(|l| { let (k, v) = l.split_once(char::is_whitespace).unwrap_or((l, "")); (k.to_lowercase(), v.trim().to_string()) }).collect();
    let all = |k: &str| rows.iter().filter(|r| r.0 == k).map(|r| r.1.as_str()).collect::<Vec<_>>();
    let (mut cgi, mut links, mut ssi, mut listing) = (vec![], vec![], vec![], vec![]);
    let mut folder: Option<(String, bool)> = None;
    let mut open_uploads = vec![];
    for (k, v) in &rows {
        match k.as_str() {
            "<directory" | "<directorymatch" | "<location" => folder = Some((v.trim_end_matches('>').trim_matches('"').to_string(), false)),
            "</directory>" | "</directorymatch>" | "</location>" => if let Some((p, safe)) = folder.take() { if uploads(&p) && !safe { open_uploads.push(p) } },
            "options" => for o in v.split_whitespace().filter(|o| !o.starts_with('-')) {
                let at = format!("{}: Options {v}", folder.as_ref().map_or("-", |f| f.0.as_str()));
                match o.trim_start_matches('+').to_lowercase().as_str() {
                    "execcgi" if !at.contains("cgi-bin") => cgi.push(at),
                    "followsymlinks" => links.push(at),
                    "includes" => ssi.push(at),
                    "indexes" => listing.push(at),
                    "all" => { cgi.push(at.clone()); links.push(at.clone()); ssi.push(at.clone()); listing.push(at) }
                    _ => {}
                }
            },
            _ => {}
        }
        if let Some(f) = &mut folder {
            let v = v.to_lowercase();
            if matches!(k.as_str(), "removehandler" | "removetype") || k == "sethandler" && (v == "none" || v.contains("default-handler")) || k.starts_with("php_") && v.contains("engine") && (v.ends_with("off") || v.ends_with('0')) || k == "require" && v == "all denied" { f.1 = true }
        }
    }
    for (rule, l) in [("conf.web-cgi", &cgi), ("conf.web-links", &links), ("conf.web-ssi", &ssi), ("conf.web-listing", &listing)] { c.is(rule, !l.is_empty(), place, |f| f.evidence(l.join("\n"))) }
    c.is("conf.web-upload", !open_uploads.is_empty(), place, |f| f.evidence(open_uploads.join("\n")));
    c.is("conf.web-proxy", all("proxyrequests").iter().any(|v| v.eq_ignore_ascii_case("on")), place, |f| f.evidence("ProxyRequests On"));
    c.is("conf.web-dav", all("dav").iter().any(|v| !v.eq_ignore_ascii_case("off")), place, |f| f.evidence("Dav On"));
    let roots: Vec<&str> = all("documentroot").iter().map(|v| v.trim_matches('"')).filter(|v| default_root(v)).collect();
    c.is("conf.web-root", !roots.is_empty(), place, |f| f.param("name", roots[0]));
    let aliases: Vec<&str> = ["alias", "aliasmatch", "scriptalias"].iter().flat_map(|k| all(k)).filter(|v| ["/manual", "/icons", "/examples", "/server-status", "/phpmyadmin", "\"/manual", "^/manual"].iter().any(|n| v.starts_with(n))).map(|v| v.split_whitespace().next().unwrap_or("")).collect();
    c.is("conf.web-virtual", !aliases.is_empty(), place, |f| f.param("list", aliases.join(", ")));
    let ldap: Vec<&str> = all("authldapurl").into_iter().filter(|v| v.trim_matches('"').starts_with("ldap://") && !["STARTTLS", "TLS", "SSL"].iter().any(|w| v.to_uppercase().split_whitespace().any(|x| x == *w))).collect();
    c.is("conf.web-ldap", !ldap.is_empty(), place, |f| f.evidence(ldap.join("\n")));
    // "all" still has the old ones unless they are taken out.
    let old: Vec<String> = all("sslprotocol").iter().flat_map(|v| {
        let kept: Vec<&str> = v.split_whitespace().filter(|p| !p.starts_with('-')).collect();
        let mut l = old_tls(&kept.join(" "));
        if kept.iter().any(|p| p.trim_start_matches('+').eq_ignore_ascii_case("all")) { l.extend(["TLSv1", "TLSv1.1"].iter().filter(|p| !v.split_whitespace().any(|x| x.eq_ignore_ascii_case(&format!("-{p}")))).map(|p| p.to_string())) }
        l
    }).collect();
    c.is("conf.web-tls", !old.is_empty(), place, |f| f.param("list", old.join(", ")));
    c.is("conf.web-user", all("user").iter().any(|v| matches!(*v, "root" | "#0")), place, |f| f.evidence("User root"));
    let limits = all("limitrequestbody");
    if whole || !limits.is_empty() { c.is("conf.web-body-limit", limits.is_empty() || limits.contains(&"0"), place, |f| f.evidence(format!("LimitRequestBody {}", limits.first().unwrap_or(&"-")))) }
    let tokens = all("servertokens");
    let sign = all("serversignature").iter().any(|v| !v.eq_ignore_ascii_case("off"));
    if whole || !tokens.is_empty() || sign { c.is("conf.web-version", sign || tokens.last().is_none_or(|v| !v.to_lowercase().starts_with("prod")), place, |f| f.evidence(format!("ServerTokens {}", tokens.last().unwrap_or(&"-")))) }
}
fn default_root(p: &str) -> bool {
    let p = p.trim_end_matches(['/', '\\']).replace('\\', "/").to_lowercase();
    ["/var/www/html", "/var/www", "/usr/local/apache2/htdocs", "/usr/share/nginx/html", "/usr/local/nginx/html", "/srv/www/htdocs", "/etc/nginx/html", "%systemdrive%/inetpub/wwwroot", "c:/inetpub/wwwroot", "html"].contains(&p.as_str()) || p.ends_with("apache24/htdocs") || p.ends_with("/htdocs") && p.starts_with("${srvroot}")
}

fn nginx(place: &str, text: &str, whole: bool, c: &mut Checks) {
    let clean: String = text.lines().map(|l| l.split(" #").next().unwrap_or("")).filter(|l| !l.trim_start().starts_with('#')).collect::<Vec<_>>().join("\n");
    // Statements and the openings of blocks, one each.
    let rows: Vec<(String, String)> = clean.split_inclusive([';', '{', '}']).map(|s| s.trim().trim_end_matches([';', '{', '}']).trim()).filter(|s| !s.is_empty()).map(|s| { let (k, v) = s.split_once(char::is_whitespace).unwrap_or((s, "")); (k.to_lowercase(), v.trim().to_string()) }).collect();
    let all = |k: &str| rows.iter().filter(|r| r.0 == k).map(|r| r.1.as_str()).collect::<Vec<_>>();
    let on = |k: &str| all(k).contains(&"on");
    c.is("conf.web-listing", on("autoindex"), place, |f| f.evidence("autoindex on"));
    c.is("conf.web-ssi", on("ssi"), place, |f| f.evidence("ssi on"));
    c.is("conf.web-dav", all("dav_methods").iter().any(|v| *v != "off"), place, |f| f.evidence(format!("dav_methods {}", all("dav_methods")[0])));
    let free: Vec<&str> = all("proxy_pass").into_iter().filter(|v| { let v = v.to_lowercase(); let host = v.split("://").nth(1).unwrap_or(&v).to_string(); ["$http_host", "$host", "$arg_", "$1"].iter().any(|n| host.starts_with(n)) }).collect();
    c.is("conf.web-proxy", !free.is_empty(), place, |f| f.evidence(free.join("\n")));
    let roots: Vec<&str> = all("root").into_iter().filter(|v| default_root(v)).collect();
    c.is("conf.web-root", !roots.is_empty(), place, |f| f.param("name", roots[0]));
    let old: Vec<String> = all("ssl_protocols").iter().flat_map(|v| old_tls(v)).collect();
    c.is("conf.web-tls", !old.is_empty(), place, |f| f.param("list", old.join(", ")));
    c.is("conf.web-user", all("user").iter().any(|v| v.split_whitespace().next() == Some("root")), place, |f| f.evidence("user root"));
    c.is("conf.web-body-limit", all("client_max_body_size").iter().any(|v| v.trim_end_matches(char::is_alphabetic) == "0"), place, |f| f.evidence("client_max_body_size 0"));
    let ldap: Vec<&str> = rows.iter().filter(|r| r.1.contains("ldap://")).map(|r| r.1.as_str()).collect();
    c.is("conf.web-ldap", !ldap.is_empty(), place, |f| f.evidence(ldap.join("\n")));
    // A pattern for scripts wins over a plain folder unless the folder is marked with ^~.
    let places = all("location");
    let scripts = places.iter().any(|l| l.starts_with('~') && l.contains("php"));
    let open: Vec<&&str> = places.iter().filter(|l| scripts && uploads(l) && !l.starts_with(['^', '~'])).collect();
    c.is("conf.web-upload", !open.is_empty(), place, |f| f.evidence(open.iter().map(|l| format!("location {l}")).collect::<Vec<_>>().join("\n")));
    let tokens = all("server_tokens");
    if whole || !tokens.is_empty() { c.is("conf.web-version", tokens.is_empty() || tokens.contains(&"on"), place, |f| f.evidence(format!("server_tokens {}", tokens.first().unwrap_or(&"-")))) }
    if whole { c.is("conf.web-links", !all("disable_symlinks").iter().any(|v| *v != "off"), place, |f| f.evidence("disable_symlinks off")) }
}

fn iis(place: &str, text: &str, whole: bool, c: &mut Checks) {
    let Ok(doc) = roxmltree::Document::parse(text.trim_start_matches('\u{feff}')) else { return };
    let all = |tag: &'static str| doc.descendants().filter(move |n| n.tag_name().name() == tag);
    let is = |n: &roxmltree::Node, k: &str, v: &str| n.attribute(k).is_some_and(|x| x.eq_ignore_ascii_case(v));
    c.is("conf.web-listing", all("directoryBrowse").any(|n| is(&n, "enabled", "true")), place, |f| f.evidence("directoryBrowse enabled=\"true\""));
    c.is("conf.web-dav", all("authoring").any(|n| is(&n, "enabled", "true")), place, |f| f.evidence("webdav authoring enabled=\"true\""));
    c.is("conf.web-cgi", all("isapiCgiRestriction").any(|n| is(&n, "notListedIsapisAllowed", "true") || is(&n, "notListedCgisAllowed", "true")), place, |f| f.evidence("notListed…Allowed=\"true\""));
    c.is("conf.web-debug", all("httpErrors").any(|n| is(&n, "errorMode", "Detailed")) || whole && all("customErrors").any(|n| is(&n, "mode", "Off")), place, |f| f.evidence("httpErrors errorMode=\"Detailed\""));
    let old: Vec<&str> = all("handlers").flat_map(|h| h.children()).filter(|n| n.tag_name().name() == "add").filter_map(|n| n.attribute("path")).filter(|p| [".htr", ".idc", ".stm", ".shtm", ".shtml", ".printer", ".htw", ".ida", ".idq"].iter().any(|e| p.to_lowercase().ends_with(e))).collect();
    c.is("conf.web-mapping", !old.is_empty(), place, |f| f.param("list", old.join(", ")));
    c.is("conf.web-ssi", old.iter().any(|p| p.contains(".s")), place, |f| f.evidence(old.join("\n")));
    let big = all("requestLimits").filter_map(|n| n.attribute("maxAllowedContentLength")?.parse::<u64>().ok()).find(|n| *n > 1 << 30);
    c.is("conf.web-body-limit", big.is_some(), place, |f| f.evidence(format!("maxAllowedContentLength={}", big.unwrap_or(0))));
    let folders: Vec<(&str, &str)> = all("virtualDirectory").map(|n| (n.attribute("path").unwrap_or(""), n.attribute("physicalPath").unwrap_or(""))).collect();
    let root = folders.iter().find(|f| default_root(f.1));
    c.is("conf.web-root", root.is_some(), place, |f| f.param("name", root.unwrap().1));
    let samples: Vec<&str> = folders.iter().map(|f| f.0).filter(|p| ["/iisadmin", "/iishelp", "/iissamples", "/scripts", "/msadc", "/printers", "/iisadmpwd"].contains(&p.to_lowercase().as_str())).collect();
    c.is("conf.web-virtual", !samples.is_empty(), place, |f| f.param("list", samples.join(", ")));
    let open: Vec<&str> = all("location").filter(|n| n.attribute("path").is_some_and(uploads) && !n.descendants().any(|d| d.tag_name().name() == "handlers" && (d.attribute("accessPolicy").is_some_and(|a| !a.contains("Script") && !a.contains("Execute")) || d.children().any(|x| x.tag_name().name() == "clear")))).filter_map(|n| n.attribute("path")).collect();
    c.is("conf.web-upload", !open.is_empty(), place, |f| f.evidence(open.join("\n")));
    let free = all("action").filter_map(|n| n.attribute("url")).find(|u| u.starts_with("http://{HTTP_HOST}") || u.starts_with("{C:0}"));
    c.is("conf.web-proxy", free.is_some(), place, |f| f.evidence(free.unwrap_or("")));
    if whole { c.is("conf.web-version", !all("requestFiltering").any(|n| is(&n, "removeServerHeader", "true")), place, |f| f.evidence("removeServerHeader != true")) }
    for p in all("applicationPools").flat_map(|n| n.children()).filter(|n| n.tag_name().name() == "add" && n.children().any(|m| m.tag_name().name() == "processModel" && is(&m, "identityType", "LocalSystem"))) {
        let name = p.attribute("name").unwrap_or("");
        c.found.push(Finding::of("host.web-as-admin", name).param("name", name).evidence("identityType=\"LocalSystem\""));
    }
    let ftp = all("binding").any(|b| is(&b, "protocol", "ftp"));
    if ftp {
        c.is("host.ftp-anonymous", all("anonymousAuthentication").any(|n| is(&n, "enabled", "true") && n.ancestors().any(|a| a.tag_name().name() == "ftpServer")), "ftpsvc", |f| f.evidence("ftpServer/anonymousAuthentication enabled"));
        c.is("host.ftp-access", !doc.descendants().any(|n| n.tag_name().name() == "ipSecurity" && is(&n, "allowUnlisted", "false") && n.ancestors().any(|a| a.tag_name().name() == "system.ftpServer")), "ftpsvc", |f| f.evidence(place));
    } else if whole { c.looked.extend(["host.ftp-anonymous", "host.ftp-access"]) }
}

fn php(place: &str, text: &str, c: &mut Checks) {
    let on = |k: &str| lines(text).filter_map(|l| l.split_once('=')).any(|(n, v)| n.trim() == k && matches!(v.trim().trim_matches('"').to_lowercase().as_str(), "on" | "1" | "stdout" | "true" | "yes"));
    c.is("conf.web-debug", on("display_errors"), place, |f| f.evidence("display_errors = On"));
    c.is("conf.web-version", on("expose_php"), place, |f| f.evidence("expose_php = On"));
    c.is("conf.web-cgi", on("allow_url_include"), place, |f| f.evidence("allow_url_include = On"));
}

fn tomcat(place: &str, text: &str, c: &mut Checks) {
    let Ok(doc) = roxmltree::Document::parse(text.trim_start_matches('\u{feff}')) else { return };
    let all = |tag: &'static str| doc.descendants().filter(move |n| n.tag_name().name() == tag);
    let a = |n: &roxmltree::Node, k: &str| n.attribute(k).unwrap_or("").to_string();
    if doc.root_element().tag_name().name() == "tomcat-users" {
        c.looked.extend(["conf.web-admin-name", "conf.web-admin-password"]);
        for u in all("user") {
            let (name, word, roles) = (a(&u, "username") + &a(&u, "name"), a(&u, "password"), a(&u, "roles"));
            if !roles.contains("manager") && !roles.contains("admin") { continue }
            if ["admin", "tomcat", "root", "manager", "administrator", "both", "role1"].contains(&name.to_lowercase().as_str()) { c.found.push(Finding::of("conf.web-admin-name", place).param("name", &name)) }
            if weak_password(&name, &word) { c.found.push(Finding::of("conf.web-admin-password", place).param("name", &name)) }
        }
        return;
    }
    if doc.root_element().tag_name().name() == "web-app" {
        let set = |servlet: &str, key: &str| all("servlet").filter(|s| s.descendants().any(|d| d.tag_name().name() == "servlet-class" && d.text().is_some_and(|t| t.trim().ends_with(servlet)))).flat_map(|s| s.children().filter(|x| x.tag_name().name() == "init-param").collect::<Vec<_>>()).any(|p| {
            let get = |t: &str| p.children().find(|x| x.tag_name().name() == t).and_then(|x| x.text()).unwrap_or("").trim().to_string();
            get("param-name") == key && get("param-value") == if key == "readonly" { "false" } else { "true" }
        });
        let has = |servlet: &str| all("servlet-class").any(|s| s.text().is_some_and(|t| t.trim().ends_with(servlet)));
        c.is("conf.web-listing", set("DefaultServlet", "listings"), place, |f| f.evidence("listings = true"));
        c.is("conf.web-dav", set("DefaultServlet", "readonly") || has("WebdavServlet"), place, |f| f.evidence("readonly = false"));
        c.is("conf.web-cgi", has("CGIServlet"), place, |f| f.evidence("CGIServlet"));
        c.is("conf.web-ssi", has("SSIServlet"), place, |f| f.evidence("SSIServlet"));
        return;
    }
    c.is("conf.web-links", doc.descendants().any(|n| a(&n, "allowLinking") == "true"), place, |f| f.evidence("allowLinking=\"true\""));
    if doc.root_element().tag_name().name() == "Context" { return }
    let valve = all("Valve").find(|v| a(v, "className").ends_with("ErrorReportValve"));
    c.is("conf.web-version", valve.is_none_or(|v| a(&v, "showServerInfo") != "false"), place, |f| f.evidence("ErrorReportValve showServerInfo"));
    let old: Vec<String> = doc.descendants().flat_map(|n| old_tls(&[a(&n, "sslEnabledProtocols"), a(&n, "protocols")].join(","))).collect();
    c.is("conf.web-tls", !old.is_empty(), place, |f| f.param("list", old.join(", ")));
    c.is("conf.web-ldap", all("Realm").any(|r| a(&r, "connectionURL").starts_with("ldap://") && a(&r, "useStartTls") != "true"), place, |f| f.evidence("ldap://"));
    c.is("conf.web-body-limit", all("Connector").any(|n| a(&n, "maxPostSize").starts_with('-') || a(&n, "maxPostSize") == "0"), place, |f| f.evidence("maxPostSize"));
    c.is("conf.web-ajp", all("Connector").any(|n| a(&n, "protocol").to_uppercase().contains("AJP") && a(&n, "secret").is_empty() && !matches!(a(&n, "address").as_str(), "127.0.0.1" | "::1" | "localhost")), place, |f| f.evidence("Connector protocol=\"AJP/1.3\""));
}
/// A password anyone would try.
pub fn weak_password(name: &str, word: &str) -> bool {
    let w = word.to_lowercase();
    w.chars().count() < 8 || w == name.to_lowercase() || ["password", "tomcat", "admin", "manager", "s3cret", "12345678", "qwerty", "changeme", "changeit", "must-be-changed"].iter().any(|b| w.trim_end_matches(|c: char| c.is_ascii_digit() || c == '!') == *b || w == *b)
}

/// The web servers of this computer: the main file with all its parts, in their usual places.
pub fn installed(c: &mut Checks) {
    let mut servers: Vec<(&str, PathBuf, Vec<PathBuf>)> = vec![];
    let p = |s: &str| PathBuf::from(s);
    for (main, parts) in [("/etc/httpd/conf/httpd.conf", &["/etc/httpd/conf.d", "/etc/httpd/conf.modules.d"][..]), ("/etc/apache2/apache2.conf", &["/etc/apache2/conf-enabled", "/etc/apache2/mods-enabled", "/etc/apache2/sites-enabled"]), ("/etc/apache2/httpd.conf", &["/etc/apache2/conf.d", "/etc/apache2/other"]), ("/usr/local/apache2/conf/httpd.conf", &["/usr/local/apache2/conf/extra"])] { servers.push(("apache", p(main), parts.iter().map(|x| p(x)).collect())) }
    for main in ["/etc/nginx", "/usr/local/nginx/conf", "/usr/local/etc/nginx", "/opt/homebrew/etc/nginx"] { servers.push(("nginx", p(main).join("nginx.conf"), ["conf.d", "sites-enabled", "servers", "http.d"].iter().map(|x| p(main).join(x)).collect())) }
    let mut tomcats: Vec<PathBuf> = ["CATALINA_BASE", "CATALINA_HOME"].iter().filter_map(std::env::var_os).map(PathBuf::from).collect();
    for up in ["/opt", "/etc", "/usr/share", "/var/lib", "/usr/local", "C:\\Program Files\\Apache Software Foundation"] {
        tomcats.extend(std::fs::read_dir(up).into_iter().flatten().flatten().filter(|e| e.file_name().to_string_lossy().to_lowercase().contains("tomcat")).map(|e| e.path()));
    }
    #[cfg(windows)]
    for folder in places_of_services(&["httpd", "nginx", "tomcat"]).into_iter().chain(["C:\\Apache24", "C:\\xampp\\apache", "C:\\nginx"].iter().map(PathBuf::from)) {
        servers.push(("apache", folder.join("conf\\httpd.conf"), vec![folder.join("conf\\extra")]));
        servers.push(("nginx", folder.join("conf\\nginx.conf"), vec![folder.join("conf\\conf.d")]));
        tomcats.push(folder);
    }
    servers.sort();
    servers.dedup();
    for (kind, main, parts) in servers {
        let Ok(mut text) = std::fs::read_to_string(&main) else { continue };
        for part in parts {
            let mut l: Vec<PathBuf> = std::fs::read_dir(part).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
            l.sort();
            for f in l { text.push('\n'); text.push_str(&std::fs::read_to_string(f).unwrap_or_default()) }
        }
        judge(kind, &main.to_string_lossy(), &text, true, c);
        #[cfg(unix)]
        mode(&main, 0o644, c);
    }
    tomcats.sort();
    tomcats.dedup();
    for t in tomcats { one_tomcat(&t, c) }
    #[cfg(windows)]
    {
        let root = std::env::var("SystemRoot").unwrap_or("C:\\Windows".into());
        let main = Path::new(&root).join("System32\\inetsrv\\config\\applicationHost.config");
        match std::fs::read_to_string(&main) {
            Ok(t) => judge("iis", &main.to_string_lossy(), &t, true, c),
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => c.skipped.push(("needs-admin", "IIS applicationHost.config".into())),
            Err(_) => {}
        }
    }
    #[cfg(unix)]
    for log in ["/var/log/httpd", "/var/log/apache2", "/var/log/nginx", "/var/log/tomcat"] { mode(Path::new(log), 0o750, c) }
}
fn one_tomcat(t: &Path, c: &mut Checks) {
    for f in ["server.xml", "web.xml", "context.xml", "tomcat-users.xml"] {
        let at = [t.join("conf").join(f), t.join(f)].into_iter().find(|p| p.is_file());
        let Some((at, text)) = at.and_then(|p| Some((p.clone(), std::fs::read_to_string(p).ok()?))) else { continue };
        if let Some(k) = kind(f, &text) { judge(k, &at.to_string_lossy(), &text, true, c) }
        #[cfg(unix)]
        mode(&at, 0o640, c);
    }
    let apps: Vec<&str> = ["examples", "docs", "manager", "host-manager"].into_iter().filter(|a| t.join("webapps").join(a).is_dir()).collect();
    if t.join("webapps").is_dir() { c.is("conf.web-virtual", !apps.is_empty(), &t.join("webapps").to_string_lossy(), |f| f.param("list", apps.join(", "))) }
}
#[cfg(unix)]
pub fn mode(p: &Path, most: u32, c: &mut Checks) {
    use std::os::unix::fs::MetadataExt;
    let Ok(m) = std::fs::metadata(p) else { return };
    let mode = m.mode() & 0o777;
    let name = p.to_string_lossy();
    c.is("host.file-mode", mode & !most != 0, &name, |f| f.param("name", &name).param("mode", format!("{mode:04o}")).param("want", format!("{most:04o}")));
}
/// The folders of services whose program begins with one of these names (…\bin\httpd.exe → …).
#[cfg(windows)]
pub fn places_of_services(names: &[&str]) -> Vec<PathBuf> {
    use super::host::windows::{key, SERVICES};
    let Some(all) = key(SERVICES) else { return vec![] };
    let mut out = vec![];
    for s in all.enum_keys().flatten() {
        let Ok(path) = all.open_subkey(&s).and_then(|k| k.get_value::<String, _>("ImagePath")) else { continue };
        let Some(end) = path.to_lowercase().find(".exe") else { continue };
        let Some(path) = path.get(..end) else { continue };
        let exe = PathBuf::from(path.trim_start_matches('"'));
        let name = exe.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        if !names.iter().any(|n| name.starts_with(n)) { continue }
        let Some(folder) = exe.parent() else { continue };
        out.push(if folder.ends_with("bin") { folder.parent().unwrap_or(folder).to_path_buf() } else { folder.to_path_buf() });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(name: &str, text: &str, whole: bool) -> Vec<String> {
        let mut c = Checks::default();
        judge(kind(name, text).expect(name), name, text, whole, &mut c);
        c.found.iter().map(|f| f.rule.trim_start_matches("conf.web-").to_string()).collect()
    }

    #[test]
    fn apache_settings() {
        let bad = "ServerTokens Full\nUser root\nDocumentRoot \"/var/www/html\"\nProxyRequests On\nSSLProtocol all -SSLv3\nAuthLDAPURL ldap://ldap.a.kr/ou=x\nAlias /manual /usr/share/man\nDav On\n<Directory \"/var/www/html\">\nOptions Indexes FollowSymLinks Includes +ExecCGI\n</Directory>\n<Directory /srv/uploads>\nRequire all granted\n</Directory>\n";
        assert_eq!(run("httpd.conf", bad, true), ["cgi", "links", "ssi", "listing", "upload", "proxy", "dav", "root", "virtual", "ldap", "tls", "user", "body-limit", "version"]);
        let good = "ServerTokens Prod\nServerSignature Off\nUser www-data\nDocumentRoot /srv/site\nLimitRequestBody 10485760\nSSLProtocol -all +TLSv1.2 +TLSv1.3\n# Options Indexes\n<Directory /srv/site>\nOptions -Indexes -FollowSymLinks\n</Directory>\n<Directory /srv/uploads>\nphp_admin_flag engine off\n</Directory>\n<Directory /srv/cgi-bin>\nOptions +ExecCGI\n</Directory>\n";
        assert_eq!(run("httpd.conf", good, true), [""; 0]);
    }
    #[test]
    fn nginx_settings() {
        let bad = "user root;\nhttp {\n autoindex on; ssi on;\n client_max_body_size 0;\n ssl_protocols TLSv1 TLSv1.2;\n server { root /usr/share/nginx/html; location /uploads/ { }\n location ~ \\.php$ { fastcgi_pass x; }\n location /p { proxy_pass http://$http_host$uri; }\n location /d { dav_methods PUT DELETE; } } }\n";
        assert_eq!(run("nginx.conf", bad, true), ["listing", "ssi", "dav", "proxy", "root", "tls", "user", "body-limit", "upload", "version", "links"]);
        let good = "user nginx;\nhttp {\n server_tokens off; # on\n disable_symlinks if_not_owner;\n ssl_protocols TLSv1.2 TLSv1.3;\n server { root /srv/a; location ^~ /uploads/ { }\n location ~ \\.php$ { }\n location / { proxy_pass http://127.0.0.1:3000; } } }\n";
        assert_eq!(run("nginx.conf", good, true), [""; 0]);
    }
    #[test]
    fn iis_settings() {
        let bad = r#"<configuration><system.applicationHost><applicationPools><add name="P"><processModel identityType="LocalSystem"/></add></applicationPools><sites><site name="D"><application path="/"><virtualDirectory path="/" physicalPath="%SystemDrive%\inetpub\wwwroot"/><virtualDirectory path="/IISHelp" physicalPath="c:\x"/></application><bindings><binding protocol="ftp"/></bindings></site></sites></system.applicationHost><system.webServer><directoryBrowse enabled="true"/><httpErrors errorMode="Detailed"/><security><isapiCgiRestriction notListedCgisAllowed="true"/></security><handlers><add name="s" path="*.stm"/></handlers><webdav><authoring enabled="true"/></webdav></system.webServer><location path="site/upload"/></configuration>"#;
        assert_eq!(run("applicationHost.config", bad, true), ["listing", "dav", "cgi", "debug", "mapping", "ssi", "root", "virtual", "upload", "version", "host.web-as-admin", "host.ftp-access"]);
        assert_eq!(run("web.config", r#"<configuration><system.webServer><directoryBrowse enabled="false"/></system.webServer><location path="upload"><system.webServer><handlers accessPolicy="Read"/></system.webServer></location></configuration>"#, false), [""; 0]);
    }
    #[test]
    fn tomcat_and_php_settings() {
        assert_eq!(run("server.xml", r#"<Server><Service><Connector protocol="AJP/1.3" port="8009"/><Connector port="8443" sslEnabledProtocols="TLSv1.1,TLSv1.2" maxPostSize="-1"/><Engine><Realm connectionURL="ldap://x"/></Engine></Service></Server>"#, false), ["version", "tls", "ldap", "body-limit", "ajp"]);
        assert_eq!(run("tomcat-users.xml", r#"<tomcat-users><user username="tomcat" password="tomcat" roles="manager-gui"/><user username="op7x" password="kE8!mdPq02xL" roles="manager-gui"/><user username="u" password="u" roles="reader"/></tomcat-users>"#, false), ["admin-name", "admin-password"]);
        assert_eq!(run("web.xml", "<web-app><servlet><servlet-class>org.apache.catalina.servlets.DefaultServlet</servlet-class><init-param><param-name>listings</param-name><param-value>true</param-value></init-param></servlet><servlet><servlet-class>org.apache.catalina.servlets.CGIServlet</servlet-class></servlet></web-app>", false), ["listing", "cgi"]);
        assert_eq!(run("php.ini", "display_errors = On\nexpose_php = Off\n;allow_url_include = On\n", false), ["debug"]);
    }
}
