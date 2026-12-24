//! This computer: updates, protection, accounts, services, permissions and installed programs.
//! Everything is read only; what needs an administrator is skipped and said so.
use super::Job;
use crate::error::Result;
use crate::model::Finding;
use crate::vulndb::Package;
#[cfg(any(windows, target_os = "macos"))]
use serde_json::Value;
use std::collections::BTreeSet;

/// What was found, and which rules were looked at (a rule looked at without a finding has passed).
#[derive(Default)]
pub struct Checks {
    pub found: Vec<Finding>,
    pub looked: BTreeSet<&'static str>,
    pub programs: Vec<(String, String, String)>,
    pub packages: Vec<Package>,
    pub skipped: Vec<(&'static str, String)>,
}
impl Checks {
    pub fn is(&mut self, rule: &'static str, bad: bool, place: &str, more: impl FnOnce(Finding) -> Finding) {
        self.looked.insert(rule);
        if bad { self.found.push(more(Finding::of(rule, place))) }
    }
}

pub fn scan(job: &Job) -> Result<()> {
    let mut c = Checks::default();
    job.step("system", 0, 4);
    #[cfg(windows)]
    windows::look(job, &mut c)?;
    #[cfg(target_os = "macos")]
    mac::look(job, &mut c)?;
    #[cfg(target_os = "linux")]
    linux::look(job, &mut c)?;
    job.check()?;
    job.add_all(c.found);
    c.looked.iter().for_each(|r| job.looked(r));
    c.skipped.iter().for_each(|(code, d)| job.note(code, d));
    c.programs.sort();
    c.programs.dedup();
    for (n, v, at) in &c.programs { job.asset("program", n, v, at, "") }
    for p in &c.packages { job.asset("package", &p.name, &p.version, &p.file, &p.ecosystem) }
    if job.target.flag("software", true) {
        job.look_up_software(&c.programs, "vuln.software")?;
        if !c.packages.is_empty() { job.look_up_packages(&c.packages, "vuln.system-package")? }
    }
    Ok(())
}

/// The settings of web servers and databases installed here.
fn server_files(job: &Job, c: &mut Checks) {
    job.step("servers", 0, 4);
    super::webserver::installed(c);
    super::dbconf::installed(c);
}

/// Security updates ended (year, month, day).
pub fn ended(day: &str) -> bool {
    day < chrono::Local::now().format("%Y-%m-%d").to_string().as_str()
}
#[cfg(any(windows, test))]
pub fn windows_end(build: u32, server: bool) -> Option<&'static str> {
    Some(match (server, build) {
        (true, ..=9599) => "2020-01-14", (true, 9600) => "2023-10-10", (true, 14393) => "2027-01-12", (true, 17763) => "2029-01-09", (true, 20348) => "2031-10-14", (true, 25398) => "2025-10-24", (true, 26100) => "2034-10-10",
        (false, ..=9600) => "2023-01-10", (false, 10240..=19044) => "2024-06-11", (false, 19045) => "2025-10-14", (false, 22000) => "2023-10-10", (false, 22621) => "2024-10-08", (false, 22631) => "2025-11-11", (false, 26100) => "2026-10-13", (false, 26200) => "2027-10-12",
        _ => return None,
    })
}
pub fn linux_end(id: &str, version: &str) -> Option<&'static str> {
    let major = version.split('.').next().unwrap_or("");
    if id == "alpine" {
        let minor: u32 = version.split('.').nth(1)?.parse().ok()?;
        if major != "3" { return (major < "3").then_some("2020-05-01") }
        return Some(match minor { ..=14 => "2023-05-01", 15 => "2023-11-01", 16 => "2024-05-23", 17 => "2024-11-22", 18 => "2025-05-09", 19 => "2025-11-01", 20 => "2026-04-01", 21 => "2026-11-01", 22 => "2027-05-01", 23 => "2027-11-01", _ => return None });
    }
    Some(match (id, if id == "ubuntu" { version } else { major }) {
        ("ubuntu", "14.04") => "2019-04-25", ("ubuntu", "16.04") => "2021-04-30", ("ubuntu", "18.04") => "2023-05-31", ("ubuntu", "20.04") => "2025-05-31", ("ubuntu", "22.04") => "2027-06-01", ("ubuntu", "24.04") => "2029-05-31", ("ubuntu", "24.10") => "2025-07-10", ("ubuntu", "25.04") => "2026-01-15",
        ("debian", "8") => "2020-06-30", ("debian", "9") => "2022-06-30", ("debian", "10") => "2024-06-30", ("debian", "11") => "2026-08-31", ("debian", "12") => "2028-06-30", ("debian", "13") => "2030-06-30",
        ("fedora", "38") => "2024-05-21", ("fedora", "39") => "2024-11-26", ("fedora", "40") => "2025-05-13", ("fedora", "41") => "2025-12-15", ("fedora", "42") => "2026-05-13",
        ("amzn", "2018") => "2023-12-31", ("amzn", "2") => "2026-06-30", ("amzn", "2023") => "2029-06-30", ("ol", "7") => "2024-12-31", ("ol", "8") => "2029-07-31", ("ol", "9") => "2032-06-30",
        ("centos", "6") => "2020-11-30", ("centos", "7") => "2024-06-30", ("centos", "8") => "2021-12-31",
        ("rhel", "7") => "2024-06-30", ("rhel" | "rocky" | "almalinux", "8") => "2029-05-31", ("rhel" | "rocky" | "almalinux", "9") => "2032-05-31",
        _ => return None,
    })
}
/// Ports of services meant for the computer itself.
#[allow(dead_code)]
fn risky(port: u16) -> Option<&'static str> {
    super::probes::database(super::probes::usual(port)).or(match port { 2375 => Some("Docker"), 2379 => Some("etcd"), 23 => Some("Telnet"), 21 => Some("FTP"), 5984 => Some("CouchDB"), 8888 => Some("Jupyter"), 9229 => Some("Node.js debugger"), 5005 => Some("Java debugger"), _ => None })
}

#[cfg(windows)]
pub mod windows {
    use super::*;
    use super::super::windows_more;
    use crate::util::run;
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
    use winreg::RegKey;

    pub fn key(path: &str) -> Option<RegKey> {
        let (root, p) = match path.strip_prefix("HKCU\\") { Some(p) => (HKEY_CURRENT_USER, p), None => (HKEY_LOCAL_MACHINE, path) };
        RegKey::predef(root).open_subkey_with_flags(p, KEY_READ | KEY_WOW64_64KEY).ok()
    }
    pub fn number(path: &str, name: &str) -> Option<u32> {
        key(path)?.get_value(name).ok()
    }
    pub fn text(path: &str, name: &str) -> String {
        key(path).and_then(|k| k.get_value(name).ok()).unwrap_or_default()
    }
    /// A read-only question to PowerShell, answered as JSON.
    pub fn ask(script: &str, seconds: u64) -> Option<Value> {
        let whole = format!("$ErrorActionPreference='SilentlyContinue';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;& {{ {script} }} | ConvertTo-Json -Compress -Depth 4");
        let shell = format!("{}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into()));
        serde_json::from_str(run(&shell, &["-NoProfile", "-NonInteractive", "-Command", &whole], seconds)?.trim().trim_start_matches('\u{feff}')).ok()
    }
    /// ConvertTo-Json writes a list of one as that one.
    pub fn list(v: &Value) -> Vec<Value> {
        match v { Value::Array(a) => a.clone(), Value::Null => vec![], o => vec![o.clone()] }
    }

    pub const CONTROL: &str = "SYSTEM\\CurrentControlSet\\Control";
    pub const SERVICES: &str = "SYSTEM\\CurrentControlSet\\Services";
    pub const POLICY: &str = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies";

    pub fn look(job: &Job, c: &mut Checks) -> Result<()> {
        let nt = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
        let build: u32 = text(nt, "CurrentBuildNumber").parse().unwrap_or(0);
        let server = text(nt, "InstallationType").starts_with("Server");
        let mut name = text(nt, "ProductName");
        if build >= 22000 && !server { name = name.replace("Windows 10", "Windows 11") }
        let name = format!("{name} {}", text(nt, "DisplayVersion")).trim().to_string();
        job.asset("system", &name, format!("{build}.{}", number(nt, "UBR").unwrap_or(0)), std::env::var("COMPUTERNAME").unwrap_or_default(), "");
        let end = windows_end(build, server);
        c.is("host.os-eol", end.is_some_and(ended), "Windows", |f| f.param("name", &name).param("date", end.unwrap_or("")).evidence(format!("{name} (build {build})")));

        registry(c, build, server);
        services(c);
        programs(c);
        windows_more::registry(c);
        server_files(job, c);
        job.check()?;
        job.step("accounts", 1, 4);
        std::thread::scope(|s| {
            let more = s.spawn(windows_more::questions);
            questions(c);
            windows_more::judge(more.join().unwrap_or_default(), c);
        });
        job.check()?;
        if job.target.flag("updates", true) {
            job.step("updates", 2, 4);
            updates(c);
        }
        job.step("software", 3, 4);
        Ok(())
    }

    fn registry(c: &mut Checks, build: u32, server: bool) {
        for (profile, label) in [("DomainProfile", "Domain"), ("StandardProfile", "Private"), ("PublicProfile", "Public")] {
            let own = number(&format!("{SERVICES}\\SharedAccess\\Parameters\\FirewallPolicy\\{profile}"), "EnableFirewall");
            let policy = number(&format!("SOFTWARE\\Policies\\Microsoft\\WindowsFirewall\\{profile}"), "EnableFirewall");
            c.is("host.firewall-off", policy.or(own) == Some(0), "Windows Firewall", |f| f.param("profile", label).param("key", label).evidence(format!("{profile}\\EnableFirewall = 0")));
        }
        let sys = format!("{POLICY}\\System");
        let uac = number(&sys, "EnableLUA");
        c.is("host.uac-off", uac == Some(0), "UAC", |f| f.evidence("EnableLUA = 0"));
        c.is("host.uac-silent", uac != Some(0) && number(&sys, "ConsentPromptBehaviorAdmin") == Some(0), "UAC", |f| f.evidence("ConsentPromptBehaviorAdmin = 0"));
        let logon = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon";
        let kept = !text(logon, "DefaultPassword").is_empty();
        c.is("host.autologon-password", kept || text(logon, "AutoAdminLogon") == "1", "Winlogon", |f| f.evidence(if kept { "DefaultPassword = ****" } else { "AutoAdminLogon = 1" }));
        let ts = format!("{CONTROL}\\Terminal Server");
        let rdp = number(&ts, "fDenyTSConnections") == Some(0);
        c.is("host.rdp-on", rdp, "RDP", |f| f.evidence("fDenyTSConnections = 0"));
        c.is("host.rdp-no-nla", rdp && number(&format!("{ts}\\WinStations\\RDP-Tcp"), "UserAuthentication") == Some(0), "RDP", |f| f.evidence("UserAuthentication = 0"));
        // The least the server accepts: 1 low, 2 what the client can do, 3 high.
        let sealed = number("SOFTWARE\\Policies\\Microsoft\\Windows NT\\Terminal Services", "MinEncryptionLevel").or(number(&format!("{ts}\\WinStations\\RDP-Tcp"), "MinEncryptionLevel"));
        c.is("host.rdp-encryption", rdp && sealed.is_some_and(|l| l < 2), "RDP", |f| f.evidence(format!("MinEncryptionLevel = {}", shown(sealed))));
        c.is("host.remote-assist", number(&format!("{CONTROL}\\Remote Assistance"), "fAllowToGetHelp") == Some(1), "Remote Assistance", |f| f.evidence("fAllowToGetHelp = 1"));
        let lan = format!("{SERVICES}\\LanmanServer\\Parameters");
        let smb1 = number(&lan, "SMB1") == Some(1) || number(&format!("{SERVICES}\\mrxsmb10"), "Start").is_some_and(|s| s != 4);
        c.is("host.smb1", smb1, "SMB", |f| f.evidence("SMB1 / mrxsmb10"));
        c.is("host.smb-signing", number(&lan, "RequireSecuritySignature") != Some(1), "SMB", |f| f.evidence(format!("RequireSecuritySignature = {}", shown(number(&lan, "RequireSecuritySignature")))));
        let lsa = format!("{CONTROL}\\Lsa");
        let lm = number(&lsa, "LmCompatibilityLevel");
        c.is("host.ntlm-old", lm.is_some_and(|l| l < 3), "LSA", |f| f.evidence(format!("LmCompatibilityLevel = {}", shown(lm))));
        c.is("host.wdigest", number(&format!("{CONTROL}\\SecurityProviders\\WDigest"), "UseLogonCredential") == Some(1), "WDigest", |f| f.evidence("UseLogonCredential = 1"));
        let ppl = number(&lsa, "RunAsPPL");
        c.is("host.lsa-unprotected", ppl.unwrap_or(0) == 0 && (build < 22621 || ppl == Some(0)), "LSA", |f| f.evidence(format!("RunAsPPL = {}", shown(ppl))));
        c.is("host.anonymous-list", number(&lsa, "RestrictAnonymousSAM") == Some(0), "LSA", |f| f.evidence("RestrictAnonymousSAM = 0"));
        c.is("host.anonymous-enum", number(&lsa, "RestrictAnonymous").unwrap_or(0) == 0, "LSA", |f| f.evidence(format!("RestrictAnonymous = {}", shown(number(&lsa, "RestrictAnonymous")))));
        c.is("host.everyone-anonymous", number(&lsa, "EveryoneIncludesAnonymous") == Some(1), "LSA", |f| f.evidence("EveryoneIncludesAnonymous = 1"));
        c.is("host.blank-remote", number(&lsa, "LimitBlankPasswordUse") == Some(0), "LSA", |f| f.evidence("LimitBlankPasswordUse = 0"));
        let open: Vec<String> = ["RequireSignOrSeal", "SealSecureChannel", "SignSecureChannel"].iter().filter(|n| number(&format!("{SERVICES}\\Netlogon\\Parameters"), n) == Some(0)).map(|n| format!("{n} = 0")).collect();
        c.is("host.secure-channel", !open.is_empty(), "Netlogon", |f| f.evidence(open.join("\n")));
        let msi = "SOFTWARE\\Policies\\Microsoft\\Windows\\Installer";
        c.is("host.always-elevated", number(msi, "AlwaysInstallElevated") == Some(1) && number(&format!("HKCU\\{msi}"), "AlwaysInstallElevated") == Some(1), "Windows Installer", |f| f.evidence("AlwaysInstallElevated = 1"));
        let run_all = number(&format!("{POLICY}\\Explorer"), "NoDriveTypeAutoRun").or(number(&format!("HKCU\\{POLICY}\\Explorer"), "NoDriveTypeAutoRun"));
        let play_off = number("HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\AutoplayHandlers", "DisableAutoplay") == Some(1);
        c.is("host.autorun", run_all.unwrap_or(0) & 0xff != 0xff && !play_off, "AutoRun", |f| f.evidence(format!("NoDriveTypeAutoRun = {}", shown(run_all))));
        c.is("host.llmnr", number("SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient", "EnableMulticast") != Some(0), "LLMNR", |f| f);
        let smart = text("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer", "SmartScreenEnabled");
        c.is("host.smartscreen-off", smart.eq_ignore_ascii_case("off") || number("SOFTWARE\\Policies\\Microsoft\\Windows\\System", "EnableSmartScreen") == Some(0), "SmartScreen", |f| f);
        c.is("host.secureboot-off", number(&format!("{CONTROL}\\SecureBoot\\State"), "UEFISecureBootEnabled") != Some(1), "Secure Boot", |f| f);
        let wu = "SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU";
        c.is("host.auto-update-off", number(wu, "NoAutoUpdate") == Some(1) || number(&format!("{SERVICES}\\wuauserv"), "Start") == Some(4), "Windows Update", |f| f);
        c.is("host.reboot-needed", key("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired").is_some(), "Windows Update", |f| f);
        let desk = "HKCU\\Control Panel\\Desktop";
        let pol = "HKCU\\SOFTWARE\\Policies\\Microsoft\\Windows\\Control Panel\\Desktop";
        let either = |n: &str| { let p = text(pol, n); if p.is_empty() { text(desk, n) } else { p } };
        let locks = (either("ScreenSaveActive") == "1" && either("ScreenSaverIsSecure") == "1" && either("ScreenSaveTimeOut").parse::<u32>().is_ok_and(|s| s > 0 && s <= 600)) || number(&sys, "InactivityTimeoutSecs").is_some_and(|s| s > 0 && s <= 600);
        c.is("host.screen-lock", !locks, "Desktop", |f| f.evidence(format!("ScreenSaveActive = {}, ScreenSaverIsSecure = {}, ScreenSaveTimeOut = {}", either("ScreenSaveActive"), either("ScreenSaverIsSecure"), either("ScreenSaveTimeOut"))));
        c.is("host.no-notice", ["legalnoticetext", "legalnoticecaption"].iter().any(|n| text(&sys, n).trim().is_empty()), "Winlogon", |f| f.evidence("legalnoticecaption, legalnoticetext"));
        c.is("host.last-user", number(&sys, "dontdisplaylastusername") != Some(1), "Winlogon", |f| f);
        if server { c.is("host.shutdown-nologon", number(&sys, "shutdownwithoutlogon") == Some(1), "Winlogon", |f| f) }
        let mut small: Vec<String> = ["Application", "Security", "System"].iter().filter_map(|l| number(&format!("{SERVICES}\\EventLog\\{l}"), "MaxSize").filter(|m| *m < 10_485_760).map(|m| format!("{l}: {} KB", m / 1024))).collect();
        // Neither overwritten nor put away: nothing is written any more once the log is full.
        small.extend(["Application", "Security", "System"].iter().filter(|l| { let at = format!("{SERVICES}\\EventLog\\{l}"); number(&at, "Retention") == Some(u32::MAX) && number(&at, "AutoBackupLogFiles") != Some(1) }).map(|l| format!("{l}: Retention = -1")));
        c.is("host.log-small", !small.is_empty(), "Event Log", |f| f.param("list", small.join(", ")).evidence(small.join("\n")));
        let clock = text(&format!("{SERVICES}\\W32Time\\Parameters"), "Type");
        c.is("host.time-sync", number(&format!("{SERVICES}\\W32Time"), "Start") == Some(4) || clock.eq_ignore_ascii_case("NoSync"), "W32Time", |f| f.evidence(format!("W32Time Type = {clock}")));
        let hidden = if server { "AutoShareServer" } else { "AutoShareWks" };
        c.is("host.admin-shares", number(&lan, hidden) != Some(0), "SMB", |f| f.evidence(format!("{hidden} = {}", shown(number(&lan, hidden)))));
    }
    fn shown(v: Option<u32>) -> String {
        v.map(|v| v.to_string()).unwrap_or("-".into())
    }

    fn services(c: &mut Checks) {
        let Some(all) = key(SERVICES) else { return };
        c.looked.extend(["host.unquoted-service", "host.service-risky"]);
        for s in all.enum_keys().flatten() {
            let Ok(k) = all.open_subkey_with_flags(&s, KEY_READ) else { continue };
            let start: u32 = k.get_value("Start").unwrap_or(4);
            let kind: u32 = k.get_value("Type").unwrap_or(0);
            if kind & 0x30 == 0 || start == 4 { continue }
            let path: String = k.get_value("ImagePath").unwrap_or_default();
            if unquoted(&path) { c.found.push(Finding::of("host.unquoted-service", &s).param("name", &s).evidence(&path)) }
            if let Some(what) = match s.to_lowercase().as_str() { "tlntsvr" => Some("Telnet"), "ftpsvc" => Some("FTP"), "snmp" => Some("SNMP"), "simptcp" => Some("Simple TCP/IP"), "nfssvc" => Some("NFS"), "sshd" | "w3svc" => None, _ => None } {
                c.found.push(Finding::of("host.service-risky", &s).param("name", what).evidence(format!("{s}: Start = {start}")));
            }
        }
    }
    pub fn unquoted(path: &str) -> bool {
        let p = path.trim();
        let low = p.to_lowercase();
        if p.starts_with('"') || p.starts_with('\\') || low.starts_with("%systemroot%") || low.starts_with("system32") { return false }
        low.find(".exe").is_some_and(|e| p[..e].contains(' ')) && !low.starts_with("c:\\windows\\")
    }

    fn programs(c: &mut Checks) {
        let base = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
        for p in [base.to_string(), "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall".into(), format!("HKCU\\{base}")] {
            let Some(k) = key(&p) else { continue };
            for s in k.enum_keys().flatten() {
                let Ok(e) = k.open_subkey_with_flags(&s, KEY_READ) else { continue };
                let get = |n: &str| e.get_value::<String, _>(n).unwrap_or_default().trim().to_string();
                let (n, v) = (get("DisplayName"), get("DisplayVersion"));
                if n.is_empty() || e.get_value::<u32, _>("SystemComponent").is_ok_and(|v| v == 1) || !get("ParentKeyName").is_empty() { continue }
                c.programs.push((n, v, get("InstallLocation")));
            }
        }
    }

    fn questions(c: &mut Checks) {
        let script = r#"$o=@{}
$o.av=@(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | ForEach-Object { @{name=$_.displayName;state=[int]$_.productState} })
$d=Get-MpComputerStatus; if($d){$o.defender=@{on=[bool]$d.RealTimeProtectionEnabled;age=[int]$d.AntivirusSignatureAge}}
$o.users=@(Get-LocalUser | Where-Object Enabled | ForEach-Object { @{name=$_.Name;sid=$_.SID.Value;need=[bool]$_.PasswordRequired;set=($_.PasswordLastSet -ne $null)} })
$o.admins=@(Get-LocalGroupMember -SID S-1-5-32-544 | Where-Object { $_.ObjectClass -ne 'User' -or $_.PrincipalSource -ne 'Local' -or (Get-LocalUser -SID $_.SID).Enabled } | ForEach-Object { $_.Name })
$a=[ADSI]"WinNT://$env:COMPUTERNAME,computer"; $o.min=[int]$a.MinPasswordLength.Value; $o.tries=[int]$a.MaxBadPasswordsAllowed.Value
$o.running=@(Get-Service | Where-Object Status -eq Running | ForEach-Object { $_.Name })
$o.printer=[bool](Get-CimInstance Win32_Printer | Where-Object { $_.Name -notmatch 'PDF|XPS|OneNote|Fax' })
$o.disk=(New-Object -ComObject Shell.Application).NameSpace($env:SystemDrive).Self.ExtendedProperty('System.Volume.BitLockerProtection')
$o.fs=@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Where-Object { $_.FileSystem -like 'FAT*' } | ForEach-Object DeviceID)
$n=@{}; Get-Process | ForEach-Object { $n[[int]$_.Id]=$_.ProcessName }
$o.listen=@(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalAddress -in '0.0.0.0','::' } | ForEach-Object { @{port=[int]$_.LocalPort;name=$n[[int]$_.OwningProcess]} })
$o.shares=@(Get-SmbShare -Special $false | ForEach-Object { $s=$_; Get-SmbShareAccess -Name $s.Name | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object { @{name=$s.Name;who=$_.AccountName;right="$($_.AccessRight)"} } })
$o.everyone=(New-Object Security.Principal.SecurityIdentifier 'S-1-1-0').Translate([Security.Principal.NTAccount]).Value
$o.patch=(Get-HotFix | Where-Object InstalledOn | Sort-Object InstalledOn | Select-Object -Last 1 | ForEach-Object { $_.InstalledOn.ToString('yyyy-MM-dd') })
$o"#;
        let Some(o) = ask(script, 90) else {
            c.skipped.push(("not-readable", "PowerShell".into()));
            return;
        };
        let word = |v: &Value| v.as_str().unwrap_or("").to_string();
        // productState: the second byte says on (0x10), the third whether the signatures are old (0x10).
        let av = list(&o["av"]);
        let on: Vec<&Value> = av.iter().filter(|a| a["state"].as_i64().unwrap_or(0) >> 12 & 0xf == 1).collect();
        let defender = o["defender"]["on"] == true;
        if !av.is_empty() || o["defender"].is_object() {
            let names = av.iter().map(|a| word(&a["name"])).collect::<Vec<_>>().join(", ");
            c.is("host.av-off", on.is_empty() && !defender, "Antivirus", |f| f.param("name", if names.is_empty() { "Windows Defender" } else { &names }));
            c.looked.insert("host.av-old");
            for a in on.iter().filter(|a| a["state"].as_i64().unwrap_or(0) & 0x10 != 0) {
                c.found.push(Finding::of("host.av-old", "Antivirus").param("name", word(&a["name"])));
            }
        }
        let users = list(&o["users"]);
        if !users.is_empty() {
            let guest = users.iter().find(|u| word(&u["sid"]).ends_with("-501"));
            c.is("host.guest-on", guest.is_some(), "Accounts", |f| f.evidence(word(&guest.unwrap()["name"])));
            c.looked.insert("host.user-no-password");
            for u in users.iter().filter(|u| u["need"] == false && u["set"] == false && !word(&u["sid"]).ends_with("-501")) {
                c.found.push(Finding::of("host.user-no-password", "Accounts").param("name", word(&u["name"])));
            }
            let admin = users.iter().find(|u| word(&u["sid"]).ends_with("-500"));
            c.is("host.admin-name", admin.is_some_and(|a| word(&a["name"]).eq_ignore_ascii_case("administrator")), "Accounts", |f| f);
        }
        let admins: Vec<String> = list(&o["admins"]).iter().map(word).collect();
        if !admins.is_empty() { c.is("host.admins-many", admins.len() > 1, "Administrators", |mut f| { if admins.len() <= 3 { f.severity = crate::model::Severity::Low } f.param("count", admins.len()).evidence(admins.join("\n")) }) }
        if let Some(m) = o["min"].as_i64() { c.is("host.password-short", m < 8, "Password policy", |f| f.param("value", m)) }
        if let Some(t) = o["tries"].as_i64() { c.is("host.no-lockout", t == 0 || t > 5, "Password policy", |f| f.param("value", 5).evidence(format!("MaxBadPasswordsAllowed = {t}"))) }
        match o["disk"].as_i64() {
            Some(d) => c.is("host.disk-unencrypted", d == 2 || d == 0, "System drive", |f| f.evidence(format!("BitLockerProtection = {d}"))),
            None => c.skipped.push(("not-readable", "BitLocker".into())),
        }
        let running: Vec<String> = list(&o["running"]).iter().map(word).collect();
        if !running.is_empty() {
            if running.iter().any(|n| n.eq_ignore_ascii_case("RemoteRegistry")) { c.found.push(Finding::of("host.service-risky", "RemoteRegistry").param("name", "Remote Registry").evidence("RemoteRegistry: Running")) }
            let idle = needless(&running, o["printer"] == true);
            c.is("host.service-needless", !idle.is_empty(), "Services", |f| f.param("list", idle.join(", ")).evidence(idle.join("\n")));
        }
        let fat: Vec<String> = list(&o["fs"]).iter().map(word).collect();
        c.is("host.fs-fat", !fat.is_empty(), "Drives", |f| f.param("name", fat.join(", ")));
        c.looked.insert("host.listen-risky");
        for l in list(&o["listen"]) {
            let port = l["port"].as_u64().unwrap_or(0) as u16;
            if let Some(what) = risky(port) { c.found.push(Finding::of("host.listen-risky", format!("0.0.0.0:{port}")).param("name", what).param("port", port).evidence(word(&l["name"]))) }
        }
        c.looked.insert("host.share-everyone");
        let everyone = word(&o["everyone"]);
        for s in list(&o["shares"]) {
            if !everyone.is_empty() && word(&s["who"]) == everyone { c.found.push(Finding::of("host.share-everyone", word(&s["name"])).param("name", word(&s["name"])).evidence(format!("{everyone}: {}", word(&s["right"])))) }
        }
        old_updates(c, &word(&o["patch"]), "Windows Update");
    }
    /// The services the Korean guide calls needless as a rule. What it lists with a condition that holds on every
    /// ordinary computer (cryptographic services, DHCP and DNS client, automatic updates) is left out.
    pub fn needless(running: &[String], printer: bool) -> Vec<&'static str> {
        [("Alerter", "Alerter"), ("ClipSrv", "Clipbook"), ("Browser", "Computer Browser"), ("TrkWks", "Distributed Link Tracking Client"), ("TrkSvr", "Distributed Link Tracking Server"), ("ERSvc", "Error Reporting"), ("WerSvc", "Windows Error Reporting"), ("HidServ", "Human Interface Device Access"), ("ImapiService", "IMAPI CD-Burning COM"), ("Irmon", "Infrared Monitor"), ("Messenger", "Messenger"), ("mnmsrvc", "NetMeeting Remote Desktop Sharing"), ("WmdmPmSN", "Portable Media Serial Number"), ("Spooler", "Print Spooler"), ("simptcp", "Simple TCP/IP Services"), ("upnphost", "UPnP Device Host"), ("WZCSVC", "Wireless Zero Configuration")]
            .into_iter().filter(|(id, _)| running.iter().any(|r| r.eq_ignore_ascii_case(id)) && !(*id == "Spooler" && printer)).map(|x| x.1).collect()
    }
    fn updates(c: &mut Checks) {
        // Asks Windows Update as Windows itself does; it may take a minute.
        let Some(o) = ask("$s=(New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher(); $r=$s.Search(\"IsInstalled=0 and Type='Software' and IsHidden=0 and BrowseOnly=0\"); @{ok=($r -ne $null); list=@($r.Updates | ForEach-Object { $_.Title })}", 150) else {
            c.skipped.push(("not-readable", "Windows Update".into()));
            return;
        };
        if o["ok"] != true {
            c.skipped.push(("not-readable", "Windows Update".into()));
            return;
        }
        let names: Vec<String> = list(&o["list"]).iter().filter_map(|t| t.as_str().map(String::from)).collect();
        c.is("host.updates-missing", !names.is_empty(), "Windows Update", |f| f.param("count", names.len()).evidence(names.join("\n")));
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn service_paths() {
            assert!(unquoted("C:\\Program Files\\A B\\x.exe -k"));
            assert_eq!(needless(&["spooler".into(), "TrkWks".into(), "Dhcp".into()], true), ["Distributed Link Tracking Client"]);
            assert_eq!(needless(&["Spooler".into()], false), ["Print Spooler"]);
            for ok in ["\"C:\\Program Files\\x.exe\" -k", "C:\\Tools\\x.exe a b", "%SystemRoot%\\system32\\svchost.exe -k a", "\\??\\C:\\a b\\x.sys", "C:\\WINDOWS\\system32\\svchost.exe -k x"] { assert!(!unquoted(ok), "{ok}") }
        }
    }
}

#[allow(dead_code)]
fn old_updates(c: &mut Checks, last: &str, place: &str) {
    let Ok(day) = chrono::NaiveDate::parse_from_str(last, "%Y-%m-%d") else { return };
    let days = (chrono::Local::now().date_naive() - day).num_days();
    c.is("host.updates-old", days > 45, place, |f| f.param("date", last).param("days", days));
}

/// Checks of files that Linux and other Unix systems keep, under any root so that they can be tested.
#[cfg(any(unix, test))]
mod files {
    use super::*;
    use std::path::Path;

    fn read(root: &Path, p: &str) -> String {
        std::fs::read(root.join(p.trim_start_matches('/'))).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default()
    }
    fn lines(t: &str) -> impl Iterator<Item = &str> {
        t.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#'))
    }
    /// The file and the pieces of its .d folder.
    fn with_parts(root: &Path, file: &str, folder: &str) -> String {
        let mut names: Vec<_> = std::fs::read_dir(root.join(folder.trim_start_matches('/'))).map(|d| d.flatten().map(|e| e.path()).collect()).unwrap_or_default();
        names.sort();
        // sshd takes the first value it meets, and its file includes the folder at the top.
        let mut t: String = names.iter().map(|p| std::fs::read_to_string(p).unwrap_or_default() + "\n").collect();
        t.push_str(&read(root, file));
        t
    }

    pub fn look(root: &Path, c: &mut Checks) {
        let passwd = read(root, "/etc/passwd");
        let rows: Vec<Vec<&str>> = lines(&passwd).map(|l| l.split(':').collect()).filter(|r: &Vec<&str>| r.len() >= 7).collect();
        if !rows.is_empty() {
            c.looked.extend(["host.uid0", "host.uid-twice", "host.gid-missing", "host.hash-weak", "host.system-shell"]);
            let group = read(root, "/etc/group");
            let gids: BTreeSet<&str> = lines(&group).filter_map(|l| l.split(':').nth(2)).collect();
            let mut seen = BTreeSet::new();
            for r in &rows {
                if r[2] == "0" && r[0] != "root" { c.found.push(Finding::of("host.uid0", "/etc/passwd").param("name", r[0])) } else if !seen.insert(r[2]) { c.found.push(Finding::of("host.uid-twice", "/etc/passwd").param("name", r[0]).evidence(format!("UID {}", r[2]))) }
                if !gids.is_empty() && !gids.contains(r[3]) { c.found.push(Finding::of("host.gid-missing", "/etc/passwd").param("name", r[0]).evidence(format!("GID {}", r[3]))) }
                if r[1].len() > 1 { c.found.push(Finding::of("host.hash-weak", "/etc/passwd").param("name", r[0]).evidence("/etc/passwd: ****")) }
                let uid: u32 = r[2].parse().unwrap_or(u32::MAX);
                if (1..1000).contains(&uid) && !["nologin", "false", "sync", "shutdown", "halt"].iter().any(|s| r[6].ends_with(s)) && !r[6].is_empty() && r[0] != "postgres" { c.found.push(Finding::of("host.system-shell", "/etc/passwd").param("name", r[0]).evidence(r[6])) }
            }
            let shadow = read(root, "/etc/shadow");
            for l in lines(&shadow) {
                let mut p = l.split(':');
                let (n, h) = (p.next().unwrap_or(""), p.next().unwrap_or(""));
                if h.is_empty() { c.found.push(Finding::of("host.user-no-password", "/etc/shadow").param("name", n)) } else if ["$1$", "$2", "$md5"].iter().any(|m| h.starts_with(m)) || (!h.starts_with(['$', '!', '*']) && h.len() == 13) { c.found.push(Finding::of("host.hash-weak", "/etc/shadow").param("name", n).evidence(if h.starts_with("$2") { "Blowfish" } else if h.starts_with('$') { "MD5" } else { "DES" })) }
            }
            if !shadow.is_empty() { c.looked.insert("host.user-no-password"); }
            // What a new password will be kept as.
            let defs = read(root, "/etc/login.defs");
            if let Some(m) = lines(&defs).find_map(|l| l.strip_prefix("ENCRYPT_METHOD")).map(str::trim).filter(|m| ["DES", "MD5"].contains(&m.to_uppercase().as_str())) { c.found.push(Finding::of("host.hash-weak", "/etc/login.defs").param("name", m).evidence(format!("ENCRYPT_METHOD {m}"))) };
        }
        ssh(root, c);
        let sudo = with_parts(root, "/etc/sudoers", "/etc/sudoers.d");
        if !sudo.trim().is_empty() {
            let open: Vec<&str> = lines(&sudo).filter(|l| l.contains("NOPASSWD:") && l.trim_end().ends_with("ALL")).collect();
            c.is("host.sudo-nopasswd", !open.is_empty(), "/etc/sudoers", |f| f.evidence(open.join("\n")));
        }
        let pam: String = ["common-auth", "common-password", "system-auth", "password-auth", "su"].iter().map(|p| read(root, &format!("/etc/pam.d/{p}")) + "\n").collect();
        if !pam.trim().is_empty() {
            // The number is with the module, or in its own file; without either it is 3.
            let conf = read(root, "/etc/security/faillock.conf");
            let deny = |t: &str| t.split("deny").nth(1).and_then(|r| r.trim_start_matches([' ', '=', '\t']).split(|c: char| !c.is_ascii_digit()).next()?.parse::<i64>().ok());
            let locks = lines(&pam).any(|l| l.contains("pam_faillock") || l.contains("pam_tally"));
            let tries = lines(&pam).filter(|l| l.contains("pam_faillock") || l.contains("pam_tally")).find_map(deny).or_else(|| lines(&conf).find(|l| l.starts_with("deny")).and_then(deny)).unwrap_or(if locks { 3 } else { 0 });
            c.is("host.no-lockout", !locks || tries == 0 || tries > 10, "/etc/pam.d", |f| f.param("value", 10).evidence(format!("deny = {}", if locks { tries.to_string() } else { "-".into() })));
            c.is("host.su-open", !lines(&read(root, "/etc/pam.d/su")).any(|l| l.contains("pam_wheel")), "/etc/pam.d/su", |f| f);
            let quality = with_parts(root, "/etc/security/pwquality.conf", "/etc/security/pwquality.conf.d");
            let min = |t: &str| t.split("minlen").nth(1).and_then(|r| r.trim_start_matches([' ', '=', '\t']).split(|c: char| !c.is_ascii_digit()).next()?.parse::<i64>().ok());
            let asked = lines(&pam).find(|l| l.contains("pwquality") || l.contains("cracklib"));
            let n = asked.and_then(min).or_else(|| lines(&quality).find(|l| l.starts_with("minlen")).and_then(min)).unwrap_or(if asked.is_some() { 8 } else { 0 });
            c.is("host.password-short", n < 8, "/etc/security/pwquality.conf", |f| f.param("value", n));
            // Letters, digits and signs each asked for (a credit below 0), or at least three kinds together.
            let all = format!("{}\n{quality}", asked.unwrap_or(""));
            let value = |k: &str| all.split(k).nth(1).and_then(|r| { let r = r.trim_start_matches([' ', '=', '\t']); r.split(|c: char| !(c.is_ascii_digit() || c == '-')).next()?.parse::<i64>().ok() });
            let all = lines(&all).collect::<Vec<_>>().join("\n");
            let missing: Vec<&str> = [("dcredit", &["dcredit"][..]), ("ocredit", &["ocredit"]), ("lcredit, ucredit", &["lcredit", "ucredit"])].iter().filter(|(_, k)| !k.iter().any(|k| all.contains(k) && value(k).is_some_and(|v| v < 0))).map(|x| x.0).collect();
            let kinds = all.contains("minclass") && value("minclass").is_some_and(|v| v >= 3);
            c.is("host.password-complex", asked.is_none() || !kinds && !missing.is_empty(), "/etc/security/pwquality.conf", |f| f.param("list", missing.join(", ")).evidence(format!("minclass, {}: -", missing.join(", "))));
        }
        let profile = with_parts(root, "/etc/profile", "/etc/profile.d") + &read(root, "/etc/bash.bashrc") + &read(root, "/etc/bashrc");
        if !profile.is_empty() {
            let idle = lines(&profile).filter_map(|l| l.split("TMOUT=").nth(1)?.trim_start_matches(['"', '\'']).split(|c: char| !c.is_ascii_digit()).next()?.parse::<u32>().ok()).last();
            c.is("host.no-timeout", !idle.is_some_and(|s| s > 0 && s <= 600), "/etc/profile", |f| f.evidence(format!("TMOUT = {}", idle.map_or("-".into(), |s| s.to_string()))));
            let defs = read(root, "/etc/login.defs");
            let mask = lines(&defs).filter(|l| l.starts_with("UMASK")).chain(lines(&profile).filter(|l| l.starts_with("umask"))).filter_map(|l| l.split_whitespace().nth(1)).last();
            c.is("host.umask", mask.and_then(|m| u32::from_str_radix(m, 8).ok()).is_some_and(|m| m & 0o022 != 0o022), "/etc/login.defs", |f| f.param("value", mask.unwrap_or("")));
            let own: String = [".profile", ".bash_profile", ".bashrc", ".cshrc"].iter().map(|f| read(root, &format!("/root/{f}")) + "\n").collect();
            let dot = lines(&profile).chain(lines(&own)).find(|l| l.contains("PATH=") && (l.contains("=.:") || l.contains(":.:") || l.contains("::") || l.ends_with(":.") || l.ends_with(":.\"")));
            c.is("host.path-dot", dot.is_some(), "/etc/profile", |f| f.evidence(dot.unwrap_or("")));
        }
        c.looked.insert("host.rhosts");
        let homes = rows.iter().map(|r| format!("{}/.rhosts", r[5])).chain(["/etc/hosts.equiv".into()]);
        for p in homes.collect::<BTreeSet<_>>() {
            if !read(root, &p).trim().is_empty() { c.found.push(Finding::of("host.rhosts", &p).param("name", &p)) }
        }
        let exports = read(root, "/etc/exports");
        let open: Vec<&str> = lines(&exports).filter(|l| l.contains("no_root_squash") || l.split_whitespace().skip(1).any(|h| h.starts_with('*') || h.starts_with('('))).collect();
        c.is("host.nfs-open", !open.is_empty(), "/etc/exports", |f| f.evidence(open.join("\n")));
        let snmp = read(root, "/etc/snmp/snmpd.conf");
        if !snmp.is_empty() { c.is("host.snmp-public", lines(&snmp).any(|l| (l.starts_with("rocommunity") || l.starts_with("rwcommunity") || l.starts_with("com2sec")) && (l.contains("public") || l.contains("private"))), "/etc/snmp/snmpd.conf", |f| f) }
        let banner = read(root, "/etc/issue.net") + &read(root, "/etc/motd");
        c.is("host.no-notice", banner.trim().is_empty() || banner.to_lowercase().starts_with("ubuntu") || banner.to_lowercase().starts_with("debian"), "/etc/issue.net", |f| f);
    }
    fn ssh(root: &Path, c: &mut Checks) {
        let t = with_parts(root, "/etc/ssh/sshd_config", "/etc/ssh/sshd_config.d");
        if t.trim().is_empty() { return }
        let get = |k: &str| lines(&t).take_while(|l| !l.to_lowercase().starts_with("match ")).filter_map(|l| l.split_once([' ', '\t', '='])).find(|(n, _)| n.eq_ignore_ascii_case(k)).map(|(_, v)| v.trim().trim_matches('"').to_lowercase());
        let root_in = get("PermitRootLogin");
        c.is("host.ssh-root", root_in.as_deref() == Some("yes"), "/etc/ssh/sshd_config", |f| f.evidence("PermitRootLogin yes"));
        c.is("host.ssh-empty", get("PermitEmptyPasswords").as_deref() == Some("yes"), "/etc/ssh/sshd_config", |f| f.evidence("PermitEmptyPasswords yes"));
        c.is("host.ssh-password", get("PasswordAuthentication").as_deref() != Some("no"), "/etc/ssh/sshd_config", |f| f.evidence(format!("PasswordAuthentication {}", get("PasswordAuthentication").unwrap_or("-".into()))));
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use crate::util::run;
    use std::os::unix::fs::MetadataExt;
    use std::path::Path;

    pub fn look(job: &Job, c: &mut Checks) -> Result<()> {
        let release = std::fs::read_to_string("/etc/os-release").unwrap_or_default();
        let get = |k: &str| release.lines().find_map(|l| l.strip_prefix(k)?.strip_prefix('=')).unwrap_or("").trim_matches('"').to_string();
        let (id, version, name) = (get("ID"), get("VERSION_ID"), get("PRETTY_NAME"));
        job.asset("system", &name, &version, run("uname", &["-n"], 5).unwrap_or_default().trim(), run("uname", &["-r"], 5).unwrap_or_default().trim());
        let end = linux_end(&id, &version);
        c.is("host.os-eol", end.is_some_and(ended), &name, |f| f.param("name", &name).param("date", end.unwrap_or("")));
        files::look(Path::new("/"), c);
        super::super::unix::look(Path::new("/"), c);
        super::super::unix::processes(&run("ps", &["-eo", "user=,args="], 10).unwrap_or_default(), c);
        server_files(job, c);
        modes(c);
        if std::fs::read("/etc/shadow").is_err() { c.skipped.push(("needs-admin", "/etc/shadow, /etc/sudoers".into())) }
        for (n, want, fine) in [("kernel.randomize_va_space", "2", &["2"][..]), ("net.ipv4.tcp_syncookies", "1", &["1"]), ("net.ipv4.conf.all.accept_redirects", "0", &["0"]), ("net.ipv4.conf.all.accept_source_route", "0", &["0"]), ("kernel.kptr_restrict", "1", &["1", "2"]), ("kernel.dmesg_restrict", "1", &["1"]), ("fs.protected_symlinks", "1", &["1"]), ("fs.suid_dumpable", "0", &["0", "2"]), ("kernel.yama.ptrace_scope", "1", &["1", "2", "3"])] {
            if let Ok(v) = std::fs::read_to_string(format!("/proc/sys/{}", n.replace('.', "/"))) {
                let v = v.trim().to_string();
                c.is("host.sysctl", !fine.contains(&v.as_str()), n, |f| f.param("name", n).param("value", &v).param("want", want));
            }
        }
        job.step("accounts", 1, 4);
        let active = |u: &str| run("systemctl", &["is-active", u], 5).is_some_and(|t| t.trim() == "active");
        let nft = run("nft", &["list", "ruleset"], 5).unwrap_or_default();
        let tables = run("iptables", &["-S"], 5).unwrap_or_default();
        c.is("host.firewall-off", !(active("ufw") && run("ufw", &["status"], 5).is_none_or(|t| !t.contains("inactive"))) && !active("firewalld") && !nft.contains("hook input") && !tables.contains("-A INPUT"), "Linux", |f| f.param("profile", "Linux"));
        let mac = Path::new("/sys/fs/selinux/enforce").exists() && std::fs::read_to_string("/sys/fs/selinux/enforce").is_ok_and(|t| t.trim() == "1") || std::fs::read_to_string("/sys/module/apparmor/parameters/enabled").is_ok_and(|t| t.trim() == "Y");
        c.is("host.mac-off", !mac, "Linux", |f| f);
        c.is("host.time-sync", !["systemd-timesyncd", "chronyd", "chrony", "ntpd", "ntp"].iter().any(|u| active(u)), "Linux", |f| f);
        c.is("host.no-audit", !active("auditd"), "Linux", |f| f);
        c.is("host.no-logging", !["rsyslog", "syslog-ng", "systemd-journald"].iter().any(|u| active(u)), "Linux", |f| f);
        let running = run("systemctl", &["list-units", "--type=service,socket", "--state=running,listening", "--no-legend", "--plain"], 10).unwrap_or_default();
        c.looked.insert("host.service-risky");
        for (unit, what) in [("telnet", "Telnet"), ("rsh", "rsh"), ("rlogin", "rlogin"), ("rexec", "rexec"), ("tftp", "TFTP"), ("talk", "talk"), ("finger", "finger"), ("ypserv", "NIS"), ("autofs", "automountd"), ("rpcbind", "RPC"), ("nfs-server", "NFS"), ("vsftpd", "FTP"), ("proftpd", "FTP"), ("snmpd", "SNMP")] {
            if let Some(l) = running.lines().find(|l| l.starts_with(unit)) { c.found.push(Finding::of("host.service-risky", unit).param("name", what).evidence(l.trim())) }
        }
        c.looked.insert("host.listen-risky");
        for l in run("ss", &["-Hltn"], 5).unwrap_or_default().lines() {
            let Some(at) = l.split_whitespace().nth(3) else { continue };
            let Some((a, p)) = at.rsplit_once(':') else { continue };
            if let Some(what) = matches!(a, "0.0.0.0" | "*" | "[::]").then(|| p.parse().ok().and_then(risky)).flatten() { c.found.push(Finding::of("host.listen-risky", at).param("name", what).param("port", p)) }
        }
        let crypt = run("lsblk", &["-o", "TYPE,MOUNTPOINT", "-n"], 5);
        if let Some(t) = crypt { c.is("host.disk-unencrypted", !t.contains("crypt"), "/", |f| f) }
        c.is("host.reboot-needed", Path::new("/run/reboot-required").exists(), "Linux", |f| f);
        packages(c, &id, &version);
        job.step("software", 3, 4);
        Ok(())
    }
    /// Files, the most they may allow, and links followed.
    fn modes(c: &mut Checks) {
        c.looked.insert("host.file-mode");
        let mut one = |p: &str, most: u32| {
            let Ok(m) = std::fs::metadata(p) else { return };
            let mode = m.mode() & 0o7777;
            if mode & !most != 0 || m.uid() != 0 { c.found.push(Finding::of("host.file-mode", p).param("name", p).param("mode", format!("{mode:04o}")).param("want", format!("{most:04o}")).evidence(format!("mode {mode:04o}, uid {}", m.uid()))) }
        };
        for (p, most) in [("/etc/passwd", 0o644), ("/etc/shadow", 0o400), ("/etc/gshadow", 0o640), ("/etc/group", 0o644), ("/etc/hosts", 0o644), ("/etc/services", 0o644), ("/etc/inetd.conf", 0o600), ("/etc/xinetd.conf", 0o600), ("/etc/rsyslog.conf", 0o640), ("/etc/syslog.conf", 0o640), ("/etc/exports", 0o644), ("/etc/hosts.lpd", 0o600), ("/etc/crontab", 0o640), ("/etc/at.allow", 0o640), ("/etc/at.deny", 0o640), ("/etc/cron.allow", 0o640), ("/etc/cron.deny", 0o640), ("/etc/ssh/sshd_config", 0o644), ("/etc/sudoers", 0o640), ("/etc/ftpusers", 0o640), ("/root", 0o750), ("/etc/profile", 0o755), ("/var/log", 0o775)] { one(p, most) }
        for d in ["/etc/ssh", "/etc/systemd/system", "/etc/init.d", "/etc/profile.d"] {
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                let p = e.path().to_string_lossy().into_owned();
                if e.path().is_file() { one(&p, if p.ends_with("_key") { 0o640 } else { 0o755 }) }
            }
        }
        c.looked.extend(["host.suid-unusual", "host.world-writable", "host.no-owner"]);
        let known = ["su", "sudo", "sudoedit", "passwd", "chsh", "chfn", "chage", "gpasswd", "newgrp", "mount", "umount", "ping", "ping6", "pkexec", "fusermount", "fusermount3", "crontab", "at", "ssh-keysign", "dbus-daemon-launch-helper", "polkit-agent-helper-1", "unix_chkpwd", "pam_timestamp_check", "snap-confine", "pppd", "Xorg.wrap", "vmware-user-suid-wrapper", "expiry", "wall", "write", "bsd-write", "ssh-agent", "locate", "plocate", "utempter", "pam_extrausers_chkpwd", "mount.nfs", "mount.cifs", "ntfs-3g", "chrome-sandbox", "newuidmap", "newgidmap", "userhelper", "usernetctl", "cockpit-session", "VBoxNetAdpCtl", "lockdev", "postdrop", "postqueue", "doas"];
        let find = |more: &[&str]| run("find", &[&["/usr", "/etc", "/opt", "/bin", "/sbin", "/var/lib", "/srv", "-xdev"], more].concat(), 60).unwrap_or_default();
        for p in find(&["-type", "f", "(", "-perm", "-4000", "-o", "-perm", "-2000", ")"]).lines().filter(|p| !known.contains(&p.rsplit('/').next().unwrap_or(""))).take(50) { c.found.push(Finding::of("host.suid-unusual", p).param("name", p)) }
        for p in find(&["-type", "f", "-perm", "-0002"]).lines().take(50) { c.found.push(Finding::of("host.world-writable", p).param("name", p)) }
        for p in find(&["(", "-nouser", "-o", "-nogroup", ")"]).lines().take(20) { c.found.push(Finding::of("host.no-owner", p).param("name", p)) }
    }
    fn packages(c: &mut Checks, id: &str, version: &str) {
        use super::super::image::{apk, ecosystem};
        let Some(eco) = ecosystem(id, version) else { c.skipped.push(("no-package-data", id.into())); return };
        let mut add = |name: &str, v: &str| c.packages.push(Package { ecosystem: eco.clone(), name: name.into(), version: v.into(), file: id.into() });
        match id {
            "ubuntu" | "debian" => {
                for l in run("dpkg-query", &["-W", "-f=${db:Status-Status}\t${source:Package}\t${source:Version}\n"], 30).unwrap_or_default().lines() {
                    if let [ "installed", n, v] = l.split('\t').collect::<Vec<_>>()[..] { add(n, v) }
                }
            }
            "alpine" | "wolfi" | "chainguard" => {
                let text = std::fs::read_to_string("/lib/apk/db/installed").or_else(|_| std::fs::read_to_string("/usr/lib/apk/db/installed")).unwrap_or_default();
                for (n, v) in apk(&text) { add(&n, &v) }
            }
            _ => {
                for l in run("rpm", &["-qa", "--qf", "%{NAME}\t%{EPOCHNUM}:%{VERSION}-%{RELEASE}\n"], 30).unwrap_or_default().lines() {
                    if let Some((n, v)) = l.split_once('\t') { add(n, v.trim_start_matches("0:")) }
                }
            }
        }
        c.packages.sort();
        c.packages.dedup();
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use crate::util::run;

    pub fn look(job: &Job, c: &mut Checks) -> Result<()> {
        let version = run("sw_vers", &["-productVersion"], 10).unwrap_or_default().trim().to_string();
        job.asset("system", "macOS", &version, run("uname", &["-n"], 5).unwrap_or_default().trim(), "");
        // Apple mends the newest three; each autumn the oldest drops out.
        let major: u32 = version.split('.').next().and_then(|v| v.parse().ok()).unwrap_or(0);
        let end = match major { 1..=12 => Some("2024-09-16"), 13 => Some("2025-09-15"), 14 => Some("2026-09-14"), _ => None };
        c.is("host.os-eol", end.is_some_and(ended), "macOS", |f| f.param("name", format!("macOS {version}")).param("date", end.unwrap_or("")));
        let has = |p: &str, a: &[&str], t: &str| run(p, a, 15).map(|o| o.contains(t));
        if let Some(on) = has("/usr/libexec/ApplicationFirewall/socketfilterfw", &["--getglobalstate"], "enabled") { c.is("host.firewall-off", !on, "macOS", |f| f.param("profile", "macOS")) }
        if let Some(on) = has("csrutil", &["status"], "enabled") { c.is("host.sip-off", !on, "macOS", |f| f) }
        if let Some(on) = has("spctl", &["--status"], "assessments enabled") { c.is("host.gatekeeper-off", !on, "macOS", |f| f) }
        if let Some(on) = has("fdesetup", &["status"], "FileVault is On") { c.is("host.disk-unencrypted", !on, "macOS", |f| f) }
        let read = |d: &str, k: &str| run("defaults", &["read", d, k], 10).unwrap_or_default().trim().to_string();
        c.is("host.auto-update-off", read("/Library/Preferences/com.apple.SoftwareUpdate", "AutomaticCheckEnabled") == "0", "macOS", |f| f);
        c.is("host.guest-on", read("/Library/Preferences/com.apple.loginwindow", "GuestEnabled") == "1", "macOS", |f| f);
        job.step("accounts", 1, 4);
        files::look(std::path::Path::new("/"), c);
        super::super::unix::look(std::path::Path::new("/"), c);
        super::super::unix::processes(&run("ps", &["-axo", "user=,args="], 10).unwrap_or_default(), c);
        server_files(job, c);
        c.looked.insert("host.listen-risky");
        for l in run("lsof", &["-nP", "-iTCP", "-sTCP:LISTEN"], 15).unwrap_or_default().lines() {
            let Some(at) = l.split_whitespace().nth(8) else { continue };
            if let Some(what) = at.strip_prefix("*:").and_then(|p| p.parse().ok()).and_then(risky) { c.found.push(Finding::of("host.listen-risky", at).param("name", what).param("port", &at[2..])) }
        }
        job.step("software", 3, 4);
        let apps: Value = run("system_profiler", &["SPApplicationsDataType", "-json"], 120).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        for a in apps["SPApplicationsDataType"].as_array().into_iter().flatten() {
            let g = |k: &str| a[k].as_str().unwrap_or("").to_string();
            if g("obtained_from") != "apple" { c.programs.push((g("_name"), g("version"), g("path"))) }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_neglected_unix_system() {
        let d = tempfile::tempdir().unwrap();
        let put = |p: &str, t: &str| {
            let f = d.path().join(p);
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(f, t).unwrap();
        };
        put("etc/passwd", "root:x:0:0::/root:/bin/bash\ntoor:x:0:0::/x:/bin/sh\nold:abcdefghijklm:1001:1001::/home/old:/bin/sh\ngames:x:5:60::/g:/bin/sh\ntwin:x:1001:9::/t:/bin/sh\n");
        put("etc/group", "root:x:0:\nold:x:1001:\ngames:x:60:\n");
        put("etc/shadow", "root:$6$abc:1\nold::1\ntwin:$1$x$y:1\n");
        put("etc/ssh/sshd_config", "PermitRootLogin yes\nPermitEmptyPasswords yes\nMatch User x\nPasswordAuthentication no\n");
        put("etc/sudoers", "root ALL=(ALL) ALL\ndev ALL=(ALL) NOPASSWD: ALL\n");
        put("etc/pam.d/su", "auth sufficient pam_rootok.so\n");
        put("etc/profile", "umask 000\nPATH=.:/bin\n");
        put("etc/exports", "/srv *(rw)\n");
        put("home/old/.rhosts", "+ +\n");
        let mut c = Checks::default();
        files::look(d.path(), &mut c);
        let got: BTreeSet<&str> = c.found.iter().map(|f| f.rule.as_str()).collect();
        for r in ["host.uid0", "host.uid-twice", "host.gid-missing", "host.hash-weak", "host.system-shell", "host.user-no-password", "host.ssh-root", "host.ssh-empty", "host.ssh-password", "host.sudo-nopasswd", "host.no-lockout", "host.su-open", "host.password-short", "host.password-complex", "host.no-timeout", "host.umask", "host.path-dot", "host.rhosts", "host.nfs-open", "host.no-notice"] { assert!(got.contains(r), "{r}") }

        let d = tempfile::tempdir().unwrap();
        let put = |p: &str, t: &str| {
            let f = d.path().join(p);
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(f, t).unwrap();
        };
        put("etc/passwd", "root:x:0:0::/root:/bin/bash\ndaemon:x:1:1::/:/usr/sbin/nologin\n");
        put("etc/group", "root:x:0:\ndaemon:x:1:\n");
        put("etc/shadow", "root:$6$abc:1\ndaemon:*:1\n");
        put("etc/ssh/sshd_config.d/a.conf", "PasswordAuthentication no\n");
        put("etc/ssh/sshd_config", "PermitRootLogin no\nPasswordAuthentication yes\n");
        put("etc/pam.d/common-auth", "auth required pam_faillock.so deny=5\n");
        put("etc/pam.d/common-password", "password requisite pam_pwquality.so minlen=10 minclass=3\n");
        put("etc/pam.d/su", "auth required pam_wheel.so\n");
        put("etc/profile", "umask 027\nTMOUT=600\nPATH=/bin:/usr/bin\n");
        put("etc/issue.net", "Authorized use only.\n");
        let mut c = Checks::default();
        files::look(d.path(), &mut c);
        assert!(c.found.is_empty(), "{:?}", c.found);
        assert!(c.looked.len() > 15);
    }
    #[test]
    fn support_dates() {
        assert!(windows_end(19045, false).is_some_and(ended) && windows_end(9600, true).is_some_and(ended));
        assert!(!windows_end(26100, true).is_some_and(ended) && windows_end(99999, false).is_none());
        assert_eq!(linux_end("ubuntu", "18.04"), Some("2023-05-31"));
        assert_eq!(linux_end("rocky", "9.3"), Some("2032-05-31"));
    }
}
