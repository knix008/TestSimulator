//! Further checks of Windows: accounts, rights, audit, tasks and start-up programs, remote desktop, DNS, FTP,
//! SNMP and data sources. What only an administrator may read is said to be skipped.
use super::host::windows::{ask, key, list, number, text, CONTROL, SERVICES};
use super::host::Checks;
use super::unix::odd;
use crate::model::{Confidence, Finding};
use serde_json::Value;
use winreg::enums::KEY_READ;

fn word(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}
fn found(c: &mut Checks, rule: &'static str, place: &str, name: &str, evidence: impl Into<String>) {
    c.found.push(Finding::of(rule, place).param("name", name).evidence(evidence));
}

/// Groups that hold everybody.
fn everybody(sid: &str) -> bool {
    matches!(sid, "S-1-1-0" | "S-1-5-7" | "S-1-5-11" | "S-1-5-32-545" | "S-1-5-32-546") || sid.starts_with("S-1-5-21-") && (sid.ends_with("-513") || sid.ends_with("-501"))
}

pub fn registry(c: &mut Checks) {
    let value = |v: Option<u32>| v.map_or("-".to_string(), |v| v.to_string());
    let force = number("SOFTWARE\\Policies\\Microsoft\\Cryptography", "ForceKeyProtection");
    c.is("host.key-protection", force.unwrap_or(0) < 2, "Cryptography", |f| f.evidence(format!("ForceKeyProtection = {}", value(force))));
    let names = |p: &str| key(p).map(|k| k.enum_keys().flatten().collect::<Vec<_>>()).unwrap_or_default();
    let nbt = format!("{SERVICES}\\NetBT\\Parameters\\Interfaces");
    let cards = names(&nbt);
    if !cards.is_empty() {
        let on: Vec<&String> = cards.iter().filter(|i| number(&format!("{nbt}\\{i}"), "NetbiosOptions") != Some(2)).collect();
        c.is("host.netbios", !on.is_empty(), "NetBT", |f| f.evidence(format!("NetbiosOptions != 2: {}", on.len())));
    }
    let rds = format!("{SERVICES}\\W3SVC\\Parameters\\ADCLaunch\\RDSServer.DataFactory");
    c.is("host.rds-factory", key(&rds).is_some(), "W3SVC", |f| f.evidence(&rds));
    if key(&format!("{SERVICES}\\SNMP")).is_some() {
        let p = format!("{SERVICES}\\SNMP\\Parameters");
        let values = |s: &str| key(&format!("{p}\\{s}")).map(|k| k.enum_values().flatten().map(|v| v.0).collect::<Vec<_>>()).unwrap_or_default();
        c.is("host.snmp-access", values("PermittedManagers").is_empty(), "SNMP", |f| f.evidence("PermittedManagers: -"));
        c.is("host.snmp-public", values("ValidCommunities").iter().any(|n| n.eq_ignore_ascii_case("public") || n.eq_ignore_ascii_case("private")), "SNMP", |f| f);
    } else { c.looked.extend(["host.snmp-access", "host.snmp-public"]) }
    if key(&format!("{SERVICES}\\ftpsvc")).is_none() { c.looked.extend(["host.ftp-access", "host.ftp-anonymous", "host.ftp-folder", "host.ftp-banner"]) }
    let mut sources: Vec<String> = ["SOFTWARE\\ODBC\\ODBC.INI\\ODBC Data Sources", "SOFTWARE\\WOW6432Node\\ODBC\\ODBC.INI\\ODBC Data Sources"].iter().filter_map(|p| key(p)).flat_map(|k| k.enum_values().flatten().map(|v| v.0).collect::<Vec<_>>()).filter(|n| !n.is_empty()).collect();
    sources.sort();
    sources.dedup();
    c.is("host.odbc", !sources.is_empty(), "ODBC", |f| f.param("list", sources.join(", ")));
    let ts = format!("{CONTROL}\\Terminal Server");
    if number(&ts, "fDenyTSConnections") == Some(0) {
        let idle = number("SOFTWARE\\Policies\\Microsoft\\Windows NT\\Terminal Services", "MaxIdleTime").or(number(&format!("{ts}\\WinStations\\RDP-Tcp"), "MaxIdleTime")).unwrap_or(0);
        c.is("host.rdp-timeout", idle == 0 || idle > 1_800_000, "RDP", |f| f.evidence(format!("MaxIdleTime = {idle}")));
    } else { c.looked.insert("host.rdp-timeout"); }
    let crash = number(&format!("{CONTROL}\\Lsa"), "CrashOnAuditFail");
    c.is("host.audit-crash", crash.unwrap_or(0) != 0, "LSA", |f| f.evidence(format!("CrashOnAuditFail = {}", value(crash))));
    let dasd = text("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon", "AllocateDASD");
    c.is("host.removable-media", !matches!(dasd.as_str(), "" | "0"), "Winlogon", |f| f.evidence(format!("AllocateDASD = {dasd}")));
    let tcp = format!("{SERVICES}\\Tcpip\\Parameters");
    let weak: Vec<String> = [("EnableDeadGWDetect", 0, None), ("KeepAliveTime", 300_000, None), ("SynAttackProtect", 1, Some(2))].iter().filter(|(n, want, also)| number(&tcp, n).is_none_or(|v| v != *want && Some(v) != *also && !(*n == "KeepAliveTime" && v < *want))).map(|(n, want, _)| format!("{n} = {want}")).chain((number(&format!("{SERVICES}\\NetBT\\Parameters"), "NoNameReleaseOnDemand") != Some(1)).then(|| "NoNameReleaseOnDemand = 1".into())).collect();
    c.is("host.tcp-hardening", !weak.is_empty(), "TCP/IP", |f| f.param("list", weak.join(", ")).evidence(weak.join("\n")));
    for (name, want) in [("DisableIPSourceRouting", 2), ("EnableICMPRedirect", 0)] {
        let v = number(&tcp, name);
        c.is("host.tcp-routes", v != Some(want), "TCP/IP", |f| f.param("name", name).param("want", want).evidence(format!("{name} = {}", value(v))));
    }
    let drivers = number(&format!("{CONTROL}\\Print\\Providers\\LanMan Print Services\\Servers"), "AddPrinterDrivers");
    let point = number("SOFTWARE\\Policies\\Microsoft\\Windows NT\\Printers\\PointAndPrint", "RestrictDriverInstallationToAdministrators");
    c.is("host.printer-drivers", point == Some(0) || drivers != Some(1), "Print", |mut f| { if point != Some(0) { f.severity = crate::model::Severity::Low } f.evidence(format!("RestrictDriverInstallationToAdministrators = {}, AddPrinterDrivers = {}", value(point), value(drivers))) });
    let lan = format!("{SERVICES}\\LanmanServer\\Parameters");
    let (idle, forced) = (number(&lan, "autodisconnect"), number(&lan, "enableforcedlogoff"));
    c.is("host.smb-idle", idle.is_some_and(|m| m > 15) || forced == Some(0), "SMB", |f| f.evidence(format!("autodisconnect = {}, enableforcedlogoff = {}", value(idle), value(forced))));
    let console = number("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Setup\\RecoveryConsole", "SecurityLevel");
    c.is("host.recovery-logon", console == Some(1), "Recovery console", |f| f.evidence("SecurityLevel = 1"));
    let edge = ["", "HKCU\\"].iter().any(|r| number(&format!("{r}SOFTWARE\\Policies\\Microsoft\\Edge"), "ClearBrowsingDataOnExit") == Some(1));
    let cache = number("HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\\Cache", "Persistent");
    c.is("host.browser-cache", !edge && cache != Some(0), "Browser", |f| f.evidence(format!("Cache\\Persistent = {}, ClearBrowsingDataOnExit = -", value(cache))));
    c.is("host.ps-logging", number("SOFTWARE\\Policies\\Microsoft\\Windows\\PowerShell\\ScriptBlockLogging", "EnableScriptBlockLogging") != Some(1), "PowerShell", |f| f.evidence("EnableScriptBlockLogging != 1"));
    c.looked.insert("host.macros-on");
    for version in ["14.0", "15.0", "16.0"] {
        for app in ["Word", "Excel", "PowerPoint", "Access", "Outlook"] {
            for root in ["HKCU\\SOFTWARE\\Policies\\Microsoft\\Office", "HKCU\\SOFTWARE\\Microsoft\\Office"] {
                let p = format!("{root}\\{version}\\{app}\\Security");
                if let Some(v) = number(&p, "VBAWarnings") {
                    if v == 1 { found(c, "host.macros-on", "Office", app, "VBAWarnings = 1") }
                    break;
                }
            }
        }
    }
    dns(c);
    services(c);
    messengers(c);
}

fn dns(c: &mut Checks) {
    if key(&format!("{SERVICES}\\DNS")).is_none() { c.looked.extend(["host.dns-transfer", "host.dns-update"]); return }
    let p = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\DNS Server\\Zones";
    c.looked.extend(["host.dns-transfer", "host.dns-update"]);
    for z in key(p).map(|k| k.enum_keys().flatten().collect::<Vec<_>>()).unwrap_or_default() {
        let at = format!("{p}\\{z}");
        if number(&at, "SecureSecondaries").unwrap_or(0) == 0 && number(&at, "Type") == Some(1) { found(c, "host.dns-transfer", "DNS", &z, "SecureSecondaries = 0") }
        if number(&at, "AllowUpdate") == Some(1) { found(c, "host.dns-update", "DNS", &z, "AllowUpdate = 1") }
    }
}

/// Databases and web servers that run as the system itself.
fn services(c: &mut Checks) {
    let Some(all) = key(SERVICES) else { return };
    c.looked.extend(["host.db-as-admin", "host.web-as-admin"]);
    for s in all.enum_keys().flatten() {
        let Ok(k) = all.open_subkey_with_flags(&s, KEY_READ) else { continue };
        if k.get_value::<u32, _>("Start").unwrap_or(4) == 4 || k.get_value::<u32, _>("Type").unwrap_or(0) & 0x30 == 0 { continue }
        let who: String = k.get_value("ObjectName").unwrap_or_default();
        let path: String = k.get_value::<String, _>("ImagePath").unwrap_or_default();
        if !who.is_empty() && !who.eq_ignore_ascii_case("LocalSystem") && !who.eq_ignore_ascii_case(".\\Administrator") { continue }
        if let Some(rule) = server_program(&path) { found(c, rule, &s, &s, format!("{path}\n{who}")) }
    }
    let www = format!("{}\\inetpub\\wwwroot", std::env::var("SystemDrive").unwrap_or("C:".into()));
    if number(&format!("{SERVICES}\\W3SVC"), "Start").is_some_and(|s| s < 4) {
        let own = std::fs::read_dir(&www).map(|d| d.flatten().filter(|e| !["iisstart.htm", "iisstart.png", "aspnet_client"].contains(&e.file_name().to_string_lossy().to_lowercase().as_str())).count());
        c.is("host.iis-idle", own.is_ok_and(|n| n == 0), "IIS", |f| f.evidence(&www));
    } else { c.looked.insert("host.iis-idle"); }
}
fn server_program(path: &str) -> Option<&'static str> {
    let low = path.to_lowercase();
    let exe = low.split(".exe").next().unwrap_or("").rsplit(['\\', '/']).next().unwrap_or("").trim_matches('"').to_string();
    match exe.as_str() {
        "mysqld" | "mysqld-nt" | "mariadbd" | "sqlservr" | "postgres" | "pg_ctl" | "mongod" | "redis-server" | "oracle" | "memcached" => Some("host.db-as-admin"),
        "httpd" | "nginx" | "apache" | "caddy" => Some("host.web-as-admin"),
        e if e.starts_with("tomcat") => Some("host.web-as-admin"),
        _ => None,
    }
}
fn messengers(c: &mut Checks) {
    const NAMES: [&str; 14] = ["kakaotalk", "카카오톡", "line", "telegram", "whatsapp", "discord", "skype", "wechat", "weixin", "slack", "nateon", "네이트온", "viber", "signal"];
    let mut l: Vec<String> = c.programs.iter().map(|p| &p.0).filter(|n| { let low = n.to_lowercase(); NAMES.iter().any(|m| low == *m || low.starts_with(&format!("{m} ")) && (*m != "line" && *m != "signal")) }).cloned().collect();
    l.sort();
    l.dedup();
    c.is("host.messenger", !l.is_empty(), "Programs", |f| f.param("list", l.join(", ")));
}

const SCRIPT: &str = r#"$o=@{}
$old=(Get-Date).AddDays(-180)
$o.idle=@(Get-LocalUser | Where-Object { $_.Enabled -and $_.LastLogon -and $_.LastLogon -lt $old } | ForEach-Object { @{name=$_.Name;last=$_.LastLogon.ToString('yyyy-MM-dd')} })
$a=[ADSI]"WinNT://$env:COMPUTERNAME,computer"
$o.maxage=[double]$a.MaxPasswordAge.Value; $o.history=[int]$a.PasswordHistoryLength.Value; $o.unlock=[double]$a.AutoUnlockInterval.Value; $o.window=[double]$a.LockoutObservationInterval.Value; $o.minage=[double]$a.MinPasswordAge.Value; $o.tries=[int]$a.MaxBadPasswordsAllowed.Value
$o.admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$o.rdp=@(Get-LocalGroupMember -SID S-1-5-32-555 | ForEach-Object { @{name=$_.Name;sid=$_.SID.Value} })
$o.tasks=@(Get-ScheduledTask | Where-Object { $_.State -ne 'Disabled' } | ForEach-Object { $t=$_; $t.Actions | Where-Object Execute | ForEach-Object { @{name=$t.TaskPath+$t.TaskName;run="$($_.Execute) $($_.Arguments)"} } })
$run=@()
foreach($k in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run','HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run','HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run','HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce'){ $i=Get-Item $k; if($i){ foreach($n in $i.GetValueNames()){ $run+=@{name=$n;run="$($i.GetValue($n))"} } } }
$w=New-Object -ComObject WScript.Shell
foreach($d in [Environment]::GetFolderPath('Startup'),[Environment]::GetFolderPath('CommonStartup')){ Get-ChildItem $d -File | Where-Object Name -ne 'desktop.ini' | ForEach-Object { if($_.Extension -eq '.lnk'){ $l=$w.CreateShortcut($_.FullName); $run+=@{name=$_.Name;run="$($l.TargetPath) $($l.Arguments)"} } else { $run+=@{name=$_.Name;run=$_.FullName} } } }
$o.run=$run
function Rights($p){ $x=Get-Acl -LiteralPath $p; if($x){ @($x.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | Where-Object { $_.AccessControlType -eq 'Allow' -and $_.PropagationFlags -ne 'InheritOnly' } | ForEach-Object { @{path=$p;sid=$_.IdentityReference.Value;right=[int64]$_.FileSystemRights} }) } }
$o.server=((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').InstallationType -like 'Server*')
$s=$env:SystemRoot
$o.logs=@(Rights "$s\System32\winevt\Logs")+@('Application','Security','System' | ForEach-Object { Rights "$s\System32\winevt\Logs\$_.evtx" })
$o.sam=@('SAM','SYSTEM','SECURITY' | ForEach-Object { Rights "$s\System32\config\$_" })
$o.homes=@(Get-ChildItem (Split-Path $env:PUBLIC) -Directory | Where-Object { $_.FullName -ne $env:PUBLIC -and $_.Name -ne 'Default' } | ForEach-Object { Rights $_.FullName })
$o.path=@([Environment]::GetEnvironmentVariable('Path','Machine') -split ';' | Where-Object { $_ } | Select-Object -Unique | ForEach-Object { Rights ([Environment]::ExpandEnvironmentVariables($_)) })
$o.ftp=@(Rights "$env:SystemDrive\inetpub\ftproot")
$m=Get-MpPreference; $o.skip=@($m.ExclusionPath)+@($m.ExclusionExtension)+@($m.ExclusionProcess) | Where-Object { $_ -and $_ -notlike 'N/A*' }
if($o.admin){
 $t=[IO.Path]::GetTempFileName(); secedit /export /cfg $t /quiet | Out-Null; $o.policy=[IO.File]::ReadAllText($t); Remove-Item $t
 $t=[IO.Path]::GetTempFileName(); auditpol /backup /file:$t | Out-Null; $o.audit=[IO.File]::ReadAllText($t); Remove-Item $t
 $o.boot=@(bcdedit /enum osloader /v | Where-Object { $_ -match '^description\s+(.+)$' } | ForEach-Object { $matches[1] })
}
$o"#;

/// The slow half, asked while the other questions are answered; judged by `judge`.
pub fn questions() -> Option<Value> {
    ask(SCRIPT, 90)
}
pub fn judge(o: Option<Value>, c: &mut Checks) {
    let Some(o) = o else {
        c.skipped.push(("not-readable", "PowerShell (2)".into()));
        return;
    };
    c.looked.insert("host.account-needless");
    for u in list(&o["idle"]) { found(c, "host.account-needless", "Accounts", &word(&u["name"]), format!("LastLogon = {}", word(&u["last"]))) }
    if let Some(s) = o["maxage"].as_f64() {
        // Windows writes "never" as -1 or as 2^32-1 seconds.
        let days = (s / 86400.0).round() as i64;
        c.is("host.password-age", s <= 0.0 || days > 90, "Password policy", |f| f.param("value", if s <= 0.0 || days > 9999 { "MaxPasswordAge = 0".into() } else { format!("MaxPasswordAge = {days}") }));
    }
    if let Some(s) = o["minage"].as_f64() { c.is("host.password-minage", s < 86400.0, "Password policy", |f| f.evidence(format!("MinPasswordAge = {}", (s / 86400.0) as i64))) }
    if let Some(n) = o["history"].as_i64() { c.is("host.password-history", n < 4, "Password policy", |f| f.evidence(format!("PasswordHistoryLength = {n}"))) }
    if let Some(s) = o["unlock"].as_f64().filter(|_| o["tries"].as_i64().unwrap_or(0) > 0) {
        // How long an account stays locked, and how long wrong attempts are remembered.
        let s = match o["window"].as_f64() { Some(w) if w > 0.0 && (s <= 0.0 || w < s) => w, _ => s };
        let minutes = (s / 60.0).round() as i64;
        c.is("host.lockout-short", (0..60).contains(&minutes) && s > 0.0, "Password policy", |f| f.param("value", minutes));
    }
    let wide: Vec<String> = list(&o["rdp"]).iter().filter(|m| everybody(&word(&m["sid"]))).map(|m| word(&m["name"])).collect();
    c.is("host.rdp-users", !wide.is_empty(), "Remote Desktop Users", |f| f.evidence(wide.join("\n")));
    c.looked.extend(["host.task-odd", "host.startup-odd"]);
    for (from, rule) in [("tasks", "host.task-odd"), ("run", "host.startup-odd")] {
        for t in list(&o[from]) {
            let command = word(&t["run"]);
            if odd(&command) { c.found.push(Finding::of(rule, word(&t["name"])).param("name", word(&t["name"])).evidence(command).confidence(Confidence::Medium)) }
        }
    }
    // Reading is enough for the account file, writing counts for the others.
    const WRITE: i64 = 0x2 | 0x4 | 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x4000_0000 | 0x1000_0000;
    let rights = |name: &str| list(&o[name]).iter().map(|r| (word(&r["path"]), word(&r["sid"]), r["right"].as_i64().unwrap_or(0))).collect::<Vec<_>>();
    let log = rights("logs").into_iter().find(|r| r.1 == "S-1-1-0" || everybody(&r.1) && r.2 & WRITE != 0);
    c.is("host.log-access", log.is_some(), "Event Log", |f| f.evidence(log.map(|r| format!("{} {}", r.0, r.1)).unwrap_or_default()));
    // Nobody but the administrators and the system itself.
    let sam = rights("sam").into_iter().find(|r| !matches!(r.1.as_str(), "" | "S-1-5-18" | "S-1-5-32-544"));
    c.is("host.sam-access", sam.is_some(), "SAM", |f| f.evidence(sam.map(|r| format!("{} {}", r.0, r.1)).unwrap_or_default()));
    let mut each = |from: &str, rule: &'static str, bad: &dyn Fn(&str, i64) -> bool| {
        c.looked.insert(rule);
        let mut seen = std::collections::BTreeSet::new();
        for (p, sid, right) in rights(from) {
            if bad(&sid, right) && seen.insert(p.to_lowercase()) { found(c, rule, &p, &p, format!("{sid}: 0x{right:x}")) }
        }
    };
    each("homes", "host.home-access", &|sid, _| sid == "S-1-1-0");
    each("path", "host.path-writable", &|sid, r| everybody(sid) && r & WRITE != 0);
    each("ftp", "host.ftp-folder", &|sid, _| sid == "S-1-1-0");
    let skip: Vec<String> = list(&o["skip"]).iter().map(word).filter(|p| wide_exclusion(p)).collect();
    c.is("host.av-exclusions", !skip.is_empty(), "Antivirus", |f| f.param("list", skip.join(", ")).evidence(skip.join("\n")));
    if o["admin"] == true {
        policy(&word(&o["policy"]), o["server"] == true, c);
        audit(&word(&o["audit"]), c);
        let mut boot: Vec<String> = list(&o["boot"]).iter().map(word).collect();
        boot.sort();
        c.is("host.multi-boot", boot.len() > 1, "Boot", |f| f.param("list", boot.join(", ")));
    } else {
        c.skipped.push(("needs-admin", "secedit, auditpol, bcdedit".into()));
    }
}

/// A drive, a kind of program, a temporary or a user's whole folder.
fn wide_exclusion(p: &str) -> bool {
    let low = p.to_lowercase().replace('/', "\\");
    let low = low.trim_end_matches(['\\', '*']);
    let program = ["exe", "dll", "ps1", "bat", "cmd", "vbs", "js", "scr", "com", "msi"].contains(&low.trim_start_matches(['*', '.']));
    program || low.len() <= 2 || low.ends_with("\\temp") || low.ends_with("\\downloads") || low.ends_with("\\windows") || low.ends_with("\\programdata") || low.ends_with("program files") || low.ends_with("program files (x86)") || low.ends_with("\\appdata") || low.matches('\\').count() <= 2 && low[2..].starts_with("\\users")
}

/// The local security policy as secedit writes it.
fn policy(t: &str, server: bool, c: &mut Checks) {
    if t.is_empty() { return }
    let get = |k: &str| t.lines().filter_map(|l| l.split_once('=')).find(|(n, _)| n.trim().eq_ignore_ascii_case(k)).map(|(_, v)| v.trim().to_string());
    let n = |k: &str| get(k).and_then(|v| v.parse::<i64>().ok());
    c.is("host.password-reversible", n("ClearTextPassword") == Some(1), "Password policy", |f| f.evidence("ClearTextPassword = 1"));
    c.is("host.password-complex", n("PasswordComplexity") != Some(1), "Password policy", |f| f.param("list", "PasswordComplexity").evidence("PasswordComplexity = 0"));
    c.is("host.anonymous-sid", n("LSAAnonymousNameLookup") == Some(1), "LSA", |f| f.evidence("LSAAnonymousNameLookup = 1"));
    if let Some(m) = n("MaxClockSkew") { c.is("host.clock-skew", m > 5, "Kerberos", |f| f.param("value", m)) }
    c.looked.insert("host.right-wide");
    let server_groups = |right: &str| -> &[&str] {
        match right {
            "SeRemoteShutdownPrivilege" | "SeTakeOwnershipPrivilege" | "SeDebugPrivilege" | "SeLoadDriverPrivilege" => &["S-1-5-32-544"],
            "SeBackupPrivilege" | "SeRestorePrivilege" => &["S-1-5-32-544", "S-1-5-32-551", "S-1-5-32-549"],
            _ => &[],
        }
    };
    for right in ["SeRemoteShutdownPrivilege", "SeTakeOwnershipPrivilege", "SeDebugPrivilege", "SeLoadDriverPrivilege", "SeBackupPrivilege", "SeRestorePrivilege", "SeTcbPrivilege", "SeCreateTokenPrivilege", "SeInteractiveLogonRight", "SeRemoteInteractiveLogonRight"] {
        let who = get(right).unwrap_or_default();
        let bad: Vec<&str> = who.split(',').map(|s| s.trim().trim_start_matches('*')).filter(|s| !s.is_empty()).filter(|s| {
            // At a computer ordinary users may sign in, guests and everyone may not; at a server only administrators
            // (and the account of the web server).
            if right == "SeInteractiveLogonRight" && server { *s != "S-1-5-32-544" && *s != "S-1-5-17" && !s.to_uppercase().starts_with("IUSR") } else if right == "SeRemoteInteractiveLogonRight" { everybody(s) } else if right == "SeInteractiveLogonRight" { matches!(*s, "S-1-1-0" | "S-1-5-7" | "S-1-5-32-546" | "Guest") } else { !server_groups(right).contains(s) }
        }).collect();
        if !bad.is_empty() { found(c, "host.right-wide", right, right, bad.join("\n")) }
    }
}
/// The audit policy as auditpol saves it; the last column is 1 success, 2 failure, 3 both.
fn audit(t: &str, c: &mut Checks) {
    if t.is_empty() { return }
    let set = |id: &str| t.lines().find(|l| l.to_uppercase().contains(id)).and_then(|l| l.trim().rsplit(',').next()?.trim().parse::<u32>().ok()).unwrap_or(0);
    let missing: Vec<&str> = [("0CCE9215", 3, "Logon"), ("0CCE923F", 3, "Credential validation"), ("0CCE9235", 1, "User account management"), ("0CCE9237", 1, "Security group management"), ("0CCE922F", 1, "Audit policy change"), ("0CCE9228", 1, "Sensitive privilege use"), ("0CCE9210", 1, "Security state change")].iter().filter(|(id, want, _)| set(id) & want != *want).map(|x| x.2).collect();
    c.is("host.audit-policy", !missing.is_empty(), "Audit policy", |f| f.param("list", missing.join(", ")));
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn names(c: &Checks) -> Vec<String> {
        c.found.iter().map(|f| format!("{} {}", f.rule, f.params.get("name").or(f.params.get("value")).or(f.params.get("list")).cloned().unwrap_or_default())).collect()
    }

    #[test]
    fn policy_and_audit() {
        let mut c = Checks::default();
        policy("[System Access]\r\nClearTextPassword = 1\r\n[Kerberos Policy]\r\nMaxClockSkew = 10\r\nLSAAnonymousNameLookup = 1\r\n[Privilege Rights]\r\nSeRemoteShutdownPrivilege = *S-1-5-32-544,*S-1-5-32-545\r\nSeInteractiveLogonRight = *S-1-5-32-544,*S-1-5-32-545\r\nSeBackupPrivilege = *S-1-5-32-544,*S-1-5-32-551\r\n", false, &mut c);
        audit("Machine Name,Policy Target,Subcategory,Subcategory GUID,Inclusion Setting,Exclusion Setting,Setting Value\r\nPC,System,Logon,{0cce9215-69ae-11d9-bed3-505054503030},Success,,1\r\nPC,System,x,{0cce9235-69ae-11d9-bed3-505054503030},Success,,1\r\n", &mut c);
        assert_eq!(names(&c), ["host.password-reversible ", "host.password-complex PasswordComplexity", "host.anonymous-sid ", "host.clock-skew 10", "host.right-wide SeRemoteShutdownPrivilege", "host.audit-policy Logon, Credential validation, Security group management, Audit policy change, Sensitive privilege use, Security state change"]);
    }
    #[test]
    fn answers_are_judged() {
        let mut c = Checks::default();
        judge(Some(json!({ "idle": { "name": "old", "last": "2020-01-01" }, "maxage": -1.0, "history": 0, "unlock": 600.0, "tries": 5, "admin": false,
            "rdp": [{ "name": "Everyone", "sid": "S-1-1-0" }], "tasks": [{ "name": "\\x", "run": "powershell -w hidden -enc SQBFAFgAIAAoAE4AZQB3AC0ATwBi" }, { "name": "\\ok", "run": "C:\\Windows\\system32\\x.exe" }], "run": [],
            "logs": [{ "path": "L", "sid": "S-1-1-0", "right": 1 }], "sam": [{ "path": "SAM", "sid": "S-1-5-32-545", "right": 0x1200a9 }],
            "homes": [{ "path": "C:\\Users\\a", "sid": "S-1-5-21-1-2-3-1001", "right": 0x1f01ff }], "path": [{ "path": "C:\\x", "sid": "S-1-5-11", "right": 0x1301bf }, { "path": "C:\\y", "sid": "S-1-5-32-545", "right": 0x1200a9 }], "skip": ["C:\\", ".exe", "C:\\work\\a\\b"] })), &mut c);
        assert_eq!(names(&c), ["host.account-needless old", "host.password-age MaxPasswordAge = 0", "host.password-history ", "host.lockout-short 10", "host.rdp-users ", "host.task-odd \\x", "host.log-access ", "host.sam-access ", "host.path-writable C:\\x", "host.av-exclusions C:\\, .exe"]);
        assert!(c.looked.contains("host.home-access"));
    }
    #[test]
    fn servers_by_program() {
        assert_eq!(server_program("\"C:\\Program Files\\MySQL\\bin\\mysqld.exe\" --defaults"), Some("host.db-as-admin"));
        assert_eq!(server_program("C:\\t\\Tomcat9.exe //RS//Tomcat9"), Some("host.web-as-admin"));
        assert_eq!(server_program("C:\\x\\svc.exe"), None);
    }
}
