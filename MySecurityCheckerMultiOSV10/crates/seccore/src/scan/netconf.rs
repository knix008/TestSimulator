//! Settings of routers, switches, firewalls and virtualization hosts, read from the text they print
//! (`show running-config`, `show configuration`, a backup, the output of esxcli) and from .vmx files.
use super::host::Checks;
use crate::util::mask;
use std::collections::BTreeMap;

/// What a file is, by what is in it: these files have no usual name.
pub fn kind(name: &str, text: &str) -> Option<&'static str> {
    if name.to_lowercase().ends_with(".vmx") { return Some("vmx") }
    if name.eq_ignore_ascii_case("libvirtd.conf") { return Some("libvirt") }
    let starts = |w: &str| text.lines().filter(|l| l.starts_with(w)).count();
    if text.contains("#config-version=FG") || starts("config system global") > 0 && text.contains("config firewall policy") { return Some("fortios") }
    if starts("ASA Version") > 0 || starts("interface ") > 0 && text.contains("\n nameif ") && text.contains("\n security-level ") { return Some("asa") }
    if starts("set system ") > 1 && starts("set interfaces ") + starts("set security ") + starts("set snmp ") + starts("set firewall ") > 0 { return Some("junos") }
    if starts("system {") > 0 && (starts("interfaces {") > 0 || starts("security {") > 0) && text.contains("host-name ") { return Some("junos") }
    if starts("hostname ") > 0 && starts("interface ") > 0 && (starts("line vty") > 0 || starts("line con") > 0 || text.contains("Current configuration")) { return Some("ios") }
    let esx = ["VMware ESXi", "Path: /UserVars/", "Path: /Security/", "Path: /Syslog/", "Allow Promiscuous:", "Syslog.global.", "UserVars.", "Config.HostAgent.", "Default Action:", "Enable Clipboard"];
    if esx.iter().any(|w| text.contains(w)) && text.lines().take(400).any(|l| esx.iter().any(|w| l.trim_start().starts_with(w)) || l.contains("key = \"") || l.trim_start().starts_with("Product: VMware")) { return Some("esxi") }
    None
}

pub fn judge(kind: &str, place: &str, text: &str, c: &mut Checks) {
    match kind {
        "ios" => ios(place, text, c),
        "asa" => asa(place, text, c),
        "junos" => junos(place, text, c),
        "fortios" => fortios(place, text, c),
        "vmx" => vmx(place, text, c),
        "libvirt" => libvirt(place, text, c),
        "esxi" => esxi(place, text, c),
        _ => {}
    }
}
/// The system a file speaks of and its version, for the list of assets.
pub fn system(kind: &str, text: &str) -> Option<(&'static str, String)> {
    let after = |w: &str| text.lines().find_map(|l| l.trim().strip_prefix(w)).map(|v| v.trim().trim_end_matches(';').split_whitespace().next().unwrap_or("").to_string());
    Some(match kind {
        "ios" => ("Cisco IOS", after("version ").unwrap_or_default()),
        "asa" => ("Cisco ASA", after("ASA Version ").unwrap_or_default()),
        "junos" => ("Junos", after("set version ").or_else(|| after("version ")).unwrap_or_default()),
        "fortios" => ("FortiOS", text.lines().find_map(|l| l.strip_prefix("#config-version=")).and_then(|v| v.split('-').nth(1)).unwrap_or("").to_string()),
        "esxi" => ("VMware ESXi", after("Version:").or_else(|| after("VMware ESXi ")).unwrap_or_default()),
        _ => return None,
    })
}

type Lines<'a> = Vec<&'a str>;
fn say(c: &mut Checks, rule: &'static str, bad: bool, place: &str, evidence: impl Into<String>) {
    let e = evidence.into();
    c.is(rule, bad, place, |f| f.evidence(e));
}
fn first_number(t: &str) -> Option<u64> {
    t.split_whitespace().find_map(|w| w.parse().ok())
}
/// At least 8 characters of three kinds: capital and small letters, digits, signs.
fn strong(word: &str) -> bool {
    let kinds = [word.chars().any(|c| c.is_ascii_uppercase()), word.chars().any(|c| c.is_ascii_lowercase()), word.chars().any(|c| c.is_ascii_digit()), word.chars().any(|c| !c.is_alphanumeric())];
    word.chars().count() >= 8 && kinds.iter().filter(|k| **k).count() >= 3 && !["public", "private"].iter().any(|w| word.eq_ignore_ascii_case(w))
}
fn communities(c: &mut Checks, place: &str, names: &[&str], who: &str) {
    say(c, "conf.dev-snmp", !names.is_empty(), place, format!("SNMP v1, v2c{who}"));
    let weak: Vec<String> = names.iter().filter(|n| !strong(n)).map(|n| mask(n)).collect();
    say(c, "conf.dev-snmp-community", !weak.is_empty(), place, weak.join("\n"));
}
fn old(c: &mut Checks, place: &str, name: &str, version: &str, bad: bool) {
    c.is("conf.dev-old", bad, place, |f| f.param("name", format!("{name} {version}")));
}
fn major(version: &str) -> (u32, u32) {
    let mut n = version.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).map(|p| p.parse().unwrap_or(0));
    (n.next().unwrap_or(0), n.next().unwrap_or(0))
}

/// Settings with an indented body: the line that begins it and what belongs to it.
struct Part<'a> { head: &'a str, body: Lines<'a> }
fn parts(text: &str) -> (Lines<'_>, Vec<Part<'_>>) {
    let (mut top, mut out): (Lines, Vec<Part>) = (vec![], vec![]);
    for l in text.lines().map(str::trim_end).filter(|l| !l.trim().is_empty() && !l.trim_start().starts_with('!')) {
        if l.starts_with([' ', '\t']) { if let Some(p) = out.last_mut() { p.body.push(l.trim()) } } else { top.push(l); out.push(Part { head: l, body: vec![] }) }
    }
    (top, out)
}

fn ios(place: &str, text: &str, c: &mut Checks) {
    let (top, all) = parts(text);
    let has = |w: &str| top.iter().any(|l| *l == w || l.starts_with(&format!("{w} ")));
    let with = |w: &str| top.iter().filter(|l| l.starts_with(w)).copied().collect::<Lines>();
    let version = with("version ").first().map(|v| v[8..].trim().to_string()).unwrap_or_default();
    if !version.is_empty() { old(c, place, "Cisco IOS", &version, major(&version).0 < 15) }
    let aaa = has("aaa new-model");
    let lines: Vec<&Part> = all.iter().filter(|p| p.head.starts_with("line ")).collect();
    let vty: Vec<&Part> = lines.iter().filter(|p| p.head.starts_with("line vty")).copied().collect();
    let inside = |p: &Part, w: &str| p.body.iter().any(|l| *l == w || l.starts_with(&format!("{w} ")));

    // Accounts.
    let mut open: Vec<String> = if has("enable secret") || has("enable password") { vec![] } else { vec!["enable secret: -".into()] };
    if !aaa { open.extend(lines.iter().filter(|p| inside(p, "no login") || !inside(p, "login local") && !inside(p, "password") && !inside(p, "no exec")).map(|p| p.head.to_string())) }
    let words: Vec<(&str, &str)> = top.iter().chain(lines.iter().flat_map(|p| &p.body)).filter(|l| l.contains("password ") && !l.starts_with("security ") && !l.starts_with("no ") && !l.starts_with("service ")).filter_map(|l| Some((*l, l.split("password ").nth(1)?.trim()))).collect();
    let plain = |v: &str| !v.starts_with("7 ") && !v.starts_with("5 ") && !v.starts_with("8 ") && !v.starts_with("9 ");
    open.extend(words.iter().filter(|(_, v)| plain(v) && ["cisco", "admin", "password", "1234", "router", "switch"].contains(&v.trim_start_matches("0 ").to_lowercase().as_str())).map(|(l, _)| l.split("password ").next().unwrap_or("").to_string() + "password ****"));
    say(c, "conf.dev-no-password", !open.is_empty(), place, open.join("\n"));
    let least = with("security passwords min-length").first().and_then(|l| first_number(l)).unwrap_or(0);
    say(c, "conf.dev-password-rules", least < 8 && !has("aaa common-criteria policy"), place, format!("security passwords min-length {least}"));
    let mut bare: Vec<String> = words.iter().filter(|(_, v)| plain(v)).map(|(l, _)| l.split("password ").next().unwrap_or("").to_string() + "password ****").collect();
    if has("enable password") && !has("enable secret") { bare.push("enable password".into()) }
    bare.dedup();
    say(c, "conf.dev-password-plain", !bare.is_empty() || !has("service password-encryption"), place, if bare.is_empty() { "service password-encryption: -".into() } else { bare.join("\n") });
    let tries = with("login block-for").first().and_then(|l| l.split("attempts ").nth(1)).and_then(first_number).or_else(|| with("aaa local authentication attempts max-fail").first().and_then(|l| first_number(l)));
    say(c, "conf.dev-no-lockout", !tries.is_some_and(|n| (1..=5).contains(&n)), place, format!("login block-for … attempts {}", tries.map_or("-".into(), |n| n.to_string())));
    let users = with("username ");
    say(c, "conf.dev-privilege", users.len() > 1 && users.iter().all(|u| u.contains("privilege 15")), place, users.iter().map(|u| u.split_whitespace().take(4).collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join("\n"));

    // Ways in.
    let named = |l: Vec<&Part>| l.iter().map(|p| p.head).collect::<Vec<_>>().join("\n");
    let shut = |p: &Part| inside(p, "transport input none");
    let free: Vec<&Part> = vty.iter().filter(|p| !shut(p) && !inside(p, "access-class")).copied().collect();
    say(c, "conf.dev-vty-open", !free.is_empty(), place, named(free));
    let long: Vec<&Part> = lines.iter().filter(|p| p.body.iter().any(|l| l.strip_prefix("exec-timeout ").is_some_and(|t| { let n: Vec<u64> = t.split_whitespace().filter_map(|x| x.parse().ok()).collect(); let s = n.first().unwrap_or(&0) * 60 + n.get(1).unwrap_or(&0); s == 0 || s > 600 }) || *l == "no exec-timeout")).copied().collect();
    say(c, "conf.dev-timeout", !long.is_empty(), place, named(long));
    let telnet: Vec<&Part> = vty.iter().filter(|p| !shut(p) && p.body.iter().find(|l| l.starts_with("transport input")).is_none_or(|l| l.contains("telnet") || l.contains("all"))).copied().collect();
    say(c, "conf.dev-telnet", !telnet.is_empty() || has("ip ssh version 1"), place, if telnet.is_empty() { "ip ssh version 1".into() } else { named(telnet) });
    let aux: Vec<&Part> = lines.iter().filter(|p| p.head.starts_with("line aux") && !inside(p, "no exec") && !shut(p)).copied().collect();
    say(c, "conf.dev-aux", !aux.is_empty(), place, named(aux));
    say(c, "conf.dev-banner", !has("banner"), place, "banner login, banner motd: -");

    // Records.
    let hosts = with("logging ").into_iter().filter(|l| l.starts_with("logging host ") || l[8..].starts_with(|c: char| c.is_ascii_digit())).count();
    say(c, "conf.dev-no-syslog", hosts == 0, place, "logging host: -");
    let buffer = with("logging buffered").first().map(|l| first_number(l).unwrap_or(4096)).unwrap_or(0);
    say(c, "conf.dev-log-buffer", buffer < 16000, place, format!("logging buffered {buffer}"));
    let few = with("logging trap").into_iter().find(|l| ["emergencies", "alerts", "critical", "errors", " 0", " 1", " 2", " 3"].iter().any(|w| l.ends_with(w)));
    say(c, "conf.dev-log-level", has("no logging on") || few.is_some() || hosts == 0 && buffer == 0, place, few.unwrap_or("logging on: -"));
    say(c, "conf.dev-no-ntp", !has("ntp server") && !has("ntp peer") && !has("ntp pool"), place, "ntp server: -");
    say(c, "conf.dev-timestamps", !has("service timestamps log"), place, "service timestamps log datetime: -");

    // SNMP: community <name> [view x] ro|rw [ACL].
    let snmp: Vec<Vec<&str>> = with("snmp-server community ").iter().map(|l| l.split_whitespace().skip(2).collect()).collect();
    communities(c, place, &snmp.iter().filter_map(|w| w.first().copied()).collect::<Vec<_>>(), "");
    let kept = |w: &Vec<&str>, p: &dyn Fn(&str) -> bool| w.iter().skip(1).any(|x| p(x));
    let wide = |bad: Vec<&Vec<&str>>| bad.iter().map(|w| format!("snmp-server community {} {}", mask(w[0]), w[1..].join(" "))).collect::<Vec<_>>().join("\n");
    let free: Vec<_> = snmp.iter().filter(|w| w.iter().rposition(|x| x.eq_ignore_ascii_case("ro") || x.eq_ignore_ascii_case("rw")).is_none_or(|i| i + 1 >= w.len())).collect();
    say(c, "conf.dev-snmp-open", !free.is_empty(), place, wide(free));
    let write: Vec<_> = snmp.iter().filter(|w| kept(w, &|x| x.eq_ignore_ascii_case("rw"))).collect();
    say(c, "conf.dev-snmp-write", !write.is_empty(), place, wide(write));

    // The interfaces.
    let cards: Vec<&Part> = all.iter().filter(|p| p.head.starts_with("interface ")).collect();
    let up = |p: &Part| !inside(p, "shutdown");
    let routed: Vec<&Part> = cards.iter().filter(|p| up(p) && inside(p, "ip address") && !p.head.contains("Loopback") && !p.head.contains("Null")).copied().collect();
    let which = |bad: &dyn Fn(&Part) -> bool| routed.iter().filter(|p| bad(p)).map(|p| p.head[10..].to_string()).collect::<Vec<_>>();
    let private = text.lines().any(|l| l.contains("deny") && ["10.0.0.0", "127.0.0.0", "192.168.0.0", "172.16.0.0"].iter().any(|n| l.contains(n)));
    let rpf = cards.iter().any(|p| inside(p, "ip verify unicast"));
    say(c, "conf.dev-no-antispoof", !routed.is_empty() && !rpf && !(private && cards.iter().any(|p| p.body.iter().any(|l| l.starts_with("ip access-group") && l.ends_with(" in")))), place, "ip verify unicast, ip access-group … in: -");
    let guard = rpf || has("ip tcp intercept") || all.iter().any(|p| p.head == "control-plane" && inside(p, "service-policy")) || cards.iter().any(|p| ["rate-limit", "service-policy input", "storm-control"].iter().any(|w| inside(p, w)));
    say(c, "conf.dev-no-ddos", !guard, place, "ip tcp intercept, control-plane service-policy, rate-limit, storm-control: -");
    let idle: Vec<&str> = cards.iter().filter(|p| up(p) && p.head.contains("thernet") && p.body.iter().all(|l| *l == "no ip address" || l.starts_with("negotiation") || l.starts_with("duplex") || l.starts_with("speed") || l.starts_with("media-type"))).map(|p| p.head).collect();
    say(c, "conf.dev-idle-port", !idle.is_empty(), place, idle.join("\n"));
    let mut each = |rule: &'static str, list: Vec<String>| say(c, rule, !list.is_empty(), place, list.join("\n"));
    each("conf.dev-directed-broadcast", which(&|p| inside(p, "ip directed-broadcast")));
    each("conf.dev-proxy-arp", if has("ip arp proxy disable") { vec![] } else { which(&|p| !inside(p, "no ip proxy-arp")) });
    each("conf.dev-icmp", which(&|p| !(inside(p, "no ip unreachables") && inside(p, "no ip redirects"))));
    each("conf.dev-mask-reply", which(&|p| inside(p, "ip mask-reply")));
    let cdp = !has("no cdp run") && cards.iter().any(|p| up(p) && !inside(p, "no cdp enable"));
    say(c, "conf.dev-cdp", cdp, place, "no cdp run: -");

    // Services that are on although nobody asked for them, and old ones that somebody turned on.
    let asked = |words: &[&str]| words.iter().filter(|w| has(w)).map(|w| w.to_string()).collect::<Vec<_>>();
    let mut on = |rule: &'static str, l: Vec<String>| say(c, rule, !l.is_empty(), place, l.join("\n"));
    on("conf.dev-tftp", with("tftp-server").iter().map(|l| l.to_string()).chain(asked(&["service tftp"])).collect());
    on("conf.dev-finger", asked(&["ip finger", "service finger"]));
    on("conf.dev-http", if has("ip http access-class") { vec![] } else { asked(&["ip http server", "ip http secure-server"]) });
    on("conf.dev-small-services", asked(&["service tcp-small-servers", "service udp-small-servers"]));
    on("conf.dev-identd", asked(&["ip identd"]));
    let mut off = |rule: &'static str, words: &[&str]| say(c, rule, !words.iter().any(|w| has(w)), place, format!("{}: -", words[0]));
    off("conf.dev-keepalive", &["service tcp-keepalives-in"]);
    off("conf.dev-bootp", &["no ip bootp server", "ip dhcp bootp ignore"]);
    off("conf.dev-source-route", &["no ip source-route"]);
    off("conf.dev-domain-lookup", &["no ip domain-lookup", "no ip domain lookup"]);
    off("conf.dev-pad", &["no service pad"]);
}

fn asa(place: &str, text: &str, c: &mut Checks) {
    let (top, _) = parts(text);
    let has = |w: &str| top.iter().any(|l| *l == w || l.starts_with(&format!("{w} ")));
    let with = |w: &str| top.iter().filter(|l| l.starts_with(w)).copied().collect::<Lines>();
    let version = with("ASA Version ").first().map(|v| v[12..].trim().to_string()).unwrap_or_default();
    if !version.is_empty() { old(c, place, "Cisco ASA", &version, major(&version) < (9, 12)) }
    let users = with("username ");
    let name = |u: &str| u.split_whitespace().nth(1).unwrap_or("").to_string();
    let usual: Vec<String> = users.iter().map(|u| name(u)).filter(|n| ["admin", "asa", "pix", "cisco", "enable_15"].contains(&n.as_str())).collect();
    c.is("conf.dev-default-account", !usual.is_empty(), place, |f| f.param("name", usual.join(", ")));
    let least = with("password-policy minimum-length").first().and_then(|l| first_number(l)).unwrap_or(3);
    say(c, "conf.dev-password-rules", least < 8, place, format!("password-policy minimum-length {least}"));
    let bare: Vec<String> = users.iter().filter(|u| u.contains(" password ") && !["encrypted", "pbkdf2", "nt-encrypted", "mschap"].iter().any(|w| u.contains(w))).map(|u| format!("username {} password ****", name(u))).collect();
    say(c, "conf.dev-password-plain", !bare.is_empty(), place, bare.join("\n"));
    let of_password: Vec<&&str> = users.iter().filter(|u| u.contains(" password ")).collect();
    say(c, "conf.dev-privilege", of_password.len() > 1 && of_password.iter().all(|u| u.contains("privilege 15")), place, of_password.iter().map(|u| format!("{}: privilege 15", name(u))).collect::<Vec<_>>().join("\n"));
    let tries = with("aaa local authentication attempts max-fail").first().and_then(|l| first_number(l));
    say(c, "conf.dev-no-lockout", !tries.is_some_and(|n| (1..=5).contains(&n)), place, format!("aaa local authentication attempts max-fail {}", tries.map_or("-".into(), |n| n.to_string())));
    let wide: Lines = ["ssh 0.0.0.0 0.0.0.0", "http 0.0.0.0 0.0.0.0", "telnet 0.0.0.0 0.0.0.0", "ssh ::/0", "http ::/0"].iter().flat_map(|w| with(w)).collect();
    say(c, "conf.dev-vty-open", !wide.is_empty(), place, wide.join("\n"));
    let telnet: Lines = with("telnet ").into_iter().filter(|l| !l.starts_with("telnet timeout")).collect();
    say(c, "conf.dev-telnet", !telnet.is_empty() || has("ssh version 1"), place, telnet.join("\n"));
    c.looked.insert("conf.dev-http");
    let long: Lines = ["ssh timeout", "console timeout", "http server idle-timeout"].iter().flat_map(|w| with(w)).filter(|l| first_number(l).is_none_or(|n| n == 0 || n > 10)).collect();
    say(c, "conf.dev-timeout", !long.is_empty(), place, long.join("\n"));
    say(c, "conf.dev-log-level", !has("logging enable"), place, "logging enable: -");
    say(c, "conf.dev-no-syslog", !has("logging host"), place, "logging host: -");
    say(c, "conf.dev-no-ntp", !has("ntp server"), place, "ntp server: -");
    let open: Lines = with("access-list ").into_iter().filter(|l| ["permit ip any any", "permit ip any4 any4", "permit ip any6 any6"].iter().any(|w| l.contains(w)) && !l.ends_with("inactive")).collect();
    say(c, "conf.dev-any-any", !open.is_empty(), place, open.join("\n"));
    // snmp-server host inside 10.0.0.5 community <name> version 2c
    let names: Vec<&str> = with("snmp-server ").into_iter().filter_map(|l| l.split("community ").nth(1)?.split_whitespace().find(|w| !["0", "8"].contains(w))).filter(|n| !n.starts_with("***")).collect();
    communities(c, place, &names, "");
    say(c, "conf.dev-no-threat", !has("threat-detection basic-threat") && !text.contains(" ips inline") && !text.contains(" sfr fail"), place, "threat-detection basic-threat: -");
}

/// Junos with braces written as the `set` lines that say the same.
fn flat(text: &str) -> Vec<String> {
    if text.lines().filter(|l| l.starts_with("set ")).count() > 2 { return text.lines().filter_map(|l| l.strip_prefix("set ")).map(|l| l.trim().replace('"', "")).collect() }
    let (mut out, mut path): (Vec<String>, Vec<String>) = (vec![], vec![]);
    for l in text.lines().map(|l| l.split("##").next().unwrap_or("").trim()).filter(|l| !l.is_empty() && !l.starts_with("/*") && !l.starts_with('#')) {
        if let Some(h) = l.strip_suffix('{') { path.push(h.trim().replace("inactive: ", "")) } else if l.starts_with('}') { path.pop(); } else {
            let l = l.trim_end_matches(';').replace('"', "");
            let head = path.join(" ");
            // [ a b c ]: one line for each.
            match l.split_once('[') { Some((k, v)) => out.extend(v.trim_end_matches(']').split_whitespace().map(|x| format!("{head} {}{x}", k))), None => out.push(format!("{head} {l}").trim().to_string()) }
        }
    }
    out
}
fn junos(place: &str, text: &str, c: &mut Checks) {
    let all = flat(text);
    let has = |w: &str| all.iter().any(|l| l == w || l.starts_with(&format!("{w} ")));
    let with = |w: &str| all.iter().filter(|l| l.starts_with(w)).map(String::as_str).collect::<Lines>();
    let version = with("version ").first().map(|v| v[8..].trim().to_string()).unwrap_or_default();
    if !version.is_empty() { old(c, place, "Junos", &version, major(&version).0 < 21) }
    say(c, "conf.dev-no-password", !has("system root-authentication"), place, "system root-authentication: -");
    let least = with("system login password minimum-length").first().and_then(|l| first_number(l)).unwrap_or(6);
    let changes = with("system login password minimum-changes").first().and_then(|l| first_number(l)).unwrap_or(1);
    say(c, "conf.dev-password-rules", least < 8 || changes < 3, place, format!("minimum-length {least}, minimum-changes {changes}"));
    let bare: Vec<String> = all.iter().filter(|l| l.contains("plain-text-password-value") || l.contains("encrypted-password $1$")).map(|l| l.split("password").next().unwrap_or("").to_string() + "password ****").collect();
    say(c, "conf.dev-password-plain", !bare.is_empty(), place, bare.join("\n"));
    let tries = with("system login retry-options tries-before-disconnect").first().and_then(|l| first_number(l)).unwrap_or(3);
    say(c, "conf.dev-no-lockout", tries > 5 || !has("system login retry-options lockout-period"), place, format!("tries-before-disconnect {tries}, lockout-period: {}", if has("system login retry-options lockout-period") { "+" } else { "-" }));
    let users: std::collections::BTreeSet<&str> = with("system login user ").iter().filter_map(|l| l.split_whitespace().nth(3)).collect();
    let top: Vec<&str> = users.iter().filter(|u| has(&format!("system login user {u} class super-user"))).copied().collect();
    say(c, "conf.dev-privilege", users.len() > 1 && top.len() == users.len(), place, top.iter().map(|u| format!("{u}: super-user")).collect::<Vec<_>>().join("\n"));
    let lo = all.iter().any(|l| l.starts_with("interfaces lo0 ") && l.contains("filter input"));
    let zone = all.iter().any(|l| l.contains("host-inbound-traffic"));
    say(c, "conf.dev-vty-open", !lo && !zone, place, "interfaces lo0 … filter input: -");
    let idle = all.iter().filter(|l| l.starts_with("system login class") && l.contains("idle-timeout")).filter_map(|l| first_number(l.split("idle-timeout").nth(1)?)).max();
    say(c, "conf.dev-timeout", !idle.is_some_and(|n| n > 0 && n <= 10), place, format!("idle-timeout {}", idle.map_or("-".into(), |n| n.to_string())));
    say(c, "conf.dev-telnet", has("system services telnet") || all.iter().any(|l| l.starts_with("system services ssh protocol-version v1")), place, "system services telnet");
    say(c, "conf.dev-aux", has("system ports auxiliary") && !has("system ports auxiliary disable"), place, "system ports auxiliary");
    say(c, "conf.dev-banner", !has("system login message") && !has("system login announcement"), place, "system login message: -");
    say(c, "conf.dev-no-syslog", !has("system syslog host"), place, "system syslog host: -");
    say(c, "conf.dev-log-buffer", !has("system syslog file"), place, "system syslog file: -");
    say(c, "conf.dev-log-level", !with("system syslog ").iter().any(|l| [" any", " info", " notice", " authorization", " interactive-commands"].iter().any(|w| l.contains(w))), place, "system syslog: -");
    say(c, "conf.dev-no-ntp", !has("system ntp server"), place, "system ntp server: -");
    let names: std::collections::BTreeSet<&str> = with("snmp community ").iter().filter_map(|l| l.split_whitespace().nth(2)).collect();
    communities(c, place, &names.iter().copied().collect::<Vec<_>>(), "");
    let shown = |l: Vec<&&str>| l.iter().map(|n| format!("snmp community {}", mask(n))).collect::<Vec<_>>().join("\n");
    let free: Vec<&&str> = names.iter().filter(|n| !has(&format!("snmp community {n} clients")) && !has(&format!("snmp community {n} client-list-name"))).collect();
    say(c, "conf.dev-snmp-open", !free.is_empty(), place, shown(free));
    let write: Vec<&&str> = names.iter().filter(|n| has(&format!("snmp community {n} authorization read-write"))).collect();
    say(c, "conf.dev-snmp-write", !write.is_empty(), place, shown(write));
    say(c, "conf.dev-tftp", has("system services tftp-server"), place, "system services tftp-server");
    let private = all.iter().any(|l| ["10.0.0.0/8", "127.0.0.0/8", "192.168.0.0/16"].iter().any(|n| l.contains(n)) && (l.contains("prefix-list") || l.contains("from source-address")));
    let spoof = all.iter().any(|l| l.contains("rpf-check") || l.contains("ip spoofing")) || private && all.iter().any(|l| l.starts_with("interfaces ") && l.contains("filter input"));
    say(c, "conf.dev-no-antispoof", !spoof, place, "rpf-check, filter input: -");
    say(c, "conf.dev-no-ddos", !has("firewall policer") && !has("security screen ids-option") && !has("system ddos-protection"), place, "firewall policer, screen ids-option: -");
    say(c, "conf.dev-finger", has("system services finger"), place, "system services finger");
    let web = has("system services web-management") && !all.iter().any(|l| l.starts_with("system services web-management") && l.contains("interface"));
    say(c, "conf.dev-http", web || has("system services web-management http"), place, "system services web-management");
    say(c, "conf.dev-source-route", !has("chassis no-source-route") && !has("system no-source-route") && !has("system internet-options no-source-route"), place, "no-source-route: -");
    say(c, "conf.dev-proxy-arp", all.iter().any(|l| l.contains("proxy-arp")), place, "proxy-arp");
    say(c, "conf.dev-icmp", !has("system no-redirects"), place, "system no-redirects: -");
    say(c, "conf.dev-directed-broadcast", all.iter().any(|l| l.contains("targeted-broadcast")), place, "targeted-broadcast");
    let open = all.iter().filter(|l| l.ends_with("then permit")).filter_map(|l| l.strip_suffix(" then permit")).filter(|p| ["source-address any", "destination-address any", "application any"].iter().all(|w| has(&format!("{p} match {w}")))).map(String::from).collect::<Vec<_>>();
    say(c, "conf.dev-any-any", !open.is_empty(), place, open.join("\n"));
    // Junos writes the time into every line and does not have the others at all.
    c.looked.extend(["conf.dev-timestamps", "conf.dev-small-services", "conf.dev-bootp", "conf.dev-cdp", "conf.dev-identd", "conf.dev-pad", "conf.dev-mask-reply"]);
}

fn fortios(place: &str, text: &str, c: &mut Checks) {
    // config a / edit "x" / set k v / next / end: each setting with where it stands.
    let (mut path, mut rows): (Vec<String>, Vec<(String, String, String)>) = (vec![], vec![]);
    for l in text.lines().map(str::trim) {
        if let Some(h) = l.strip_prefix("config ") { path.push(h.into()) } else if let Some(n) = l.strip_prefix("edit ") { path.push(format!("#{}", n.trim_matches('"'))) } else if l == "next" || l == "end" {
            if l == "end" && path.last().is_some_and(|p| p.starts_with('#')) { path.pop(); }
            path.pop();
        } else if let Some((k, v)) = l.strip_prefix("set ").and_then(|s| s.split_once(' ')) { rows.push((path.join("/"), k.into(), v.replace('"', ""))) }
    }
    let get = |at: &str, k: &str| rows.iter().find(|r| r.0 == at && r.1 == k).map(|r| r.2.as_str());
    let edits = |at: &str| { let mut l: Vec<String> = rows.iter().filter_map(|r| { let rest = r.0.strip_prefix(&format!("{at}/#"))?; Some(format!("{at}/#{}", rest.split('/').next()?)) }).collect(); l.dedup(); l };
    let short = |p: &str| p.rsplit('#').next().unwrap_or("").to_string();
    let version = system("fortios", text).map(|s| s.1).unwrap_or_default();
    if !version.is_empty() { old(c, place, "FortiOS", &version, major(&version) < (7, 4)) }
    let admins = edits("system admin");
    let usual: Vec<String> = admins.iter().map(|a| short(a)).filter(|n| n == "admin").collect();
    c.is("conf.dev-default-account", !usual.is_empty(), place, |f| f.param("name", "admin"));
    let least = get("system password-policy", "minimum-length").and_then(|v| v.parse::<u32>().ok()).unwrap_or(8);
    say(c, "conf.dev-password-rules", get("system password-policy", "status") != Some("enable") || least < 8, place, format!("system password-policy: status {}", get("system password-policy", "status").unwrap_or("-")));
    let bare: Vec<String> = admins.iter().filter(|a| get(a, "password").is_some_and(|p| !p.starts_with("ENC "))).map(|a| short(a)).collect();
    say(c, "conf.dev-password-plain", !bare.is_empty(), place, bare.join("\n"));
    say(c, "conf.dev-privilege", admins.len() > 1 && admins.iter().all(|a| get(a, "accprofile") == Some("super_admin")), place, admins.iter().map(|a| format!("{}: super_admin", short(a))).collect::<Vec<_>>().join("\n"));
    let tries = get("system global", "admin-lockout-threshold").and_then(|v| v.parse::<u32>().ok()).unwrap_or(3);
    say(c, "conf.dev-no-lockout", tries > 5, place, format!("admin-lockout-threshold {tries}"));
    let free: Vec<String> = admins.iter().filter(|a| !rows.iter().any(|r| r.0 == **a && r.1.contains("trusthost"))).map(|a| short(a)).collect();
    say(c, "conf.dev-vty-open", !free.is_empty(), place, free.iter().map(|a| format!("{a}: trusthost -")).collect::<Vec<_>>().join("\n"));
    let ways = |w: &str| rows.iter().filter(|r| r.0.starts_with("system interface/") && r.1 == "allowaccess" && r.2.split_whitespace().any(|x| x == w)).map(|r| format!("{}: allowaccess {}", short(&r.0), r.2)).collect::<Vec<_>>();
    say(c, "conf.dev-telnet", !ways("telnet").is_empty(), place, ways("telnet").join("\n"));
    say(c, "conf.dev-http", !ways("http").is_empty(), place, ways("http").join("\n"));
    let idle = get("system global", "admintimeout").and_then(|v| v.parse::<u32>().ok()).unwrap_or(5);
    say(c, "conf.dev-timeout", idle > 10 || idle == 0, place, format!("admintimeout {idle}"));
    let policies = edits("firewall policy");
    let accepted: Vec<&String> = policies.iter().filter(|p| get(p, "action") == Some("accept") && get(p, "status") != Some("disable")).collect();
    let quiet: Vec<String> = accepted.iter().filter(|p| get(p, "logtraffic") == Some("disable")).map(|p| short(p)).collect();
    say(c, "conf.dev-log-level", !quiet.is_empty(), place, quiet.iter().map(|p| format!("policy {p}: logtraffic disable")).collect::<Vec<_>>().join("\n"));
    let remote = ["log syslogd setting", "log syslogd2 setting", "log fortianalyzer setting", "log fortianalyzer-cloud setting"].iter().any(|s| get(s, "status") == Some("enable"));
    say(c, "conf.dev-no-syslog", !remote, place, "log syslogd setting: -");
    say(c, "conf.dev-no-ntp", get("system ntp", "ntpsync") == Some("disable"), place, "ntpsync disable");
    let all = |p: &str, k: &str| get(p, k).is_some_and(|v| v.split_whitespace().any(|x| x.eq_ignore_ascii_case("all")));
    let open: Vec<String> = accepted.iter().filter(|p| all(p, "srcaddr") && all(p, "dstaddr") && all(p, "service")).map(|p| short(p)).collect();
    say(c, "conf.dev-any-any", !open.is_empty(), place, open.iter().map(|p| format!("policy {p}")).collect::<Vec<_>>().join("\n"));
    let bare: Vec<String> = accepted.iter().filter(|p| get(p, "utm-status") != Some("enable") && get(p, "ips-sensor").is_none()).map(|p| short(p)).collect();
    say(c, "conf.dev-no-threat", !bare.is_empty(), place, bare.iter().map(|p| format!("policy {p}: utm-status -")).collect::<Vec<_>>().join("\n"));
    let names: Vec<&str> = edits("system snmp community").iter().filter(|p| get(p, "status") != Some("disable")).filter_map(|p| rows.iter().find(|r| r.0 == **p && r.1 == "name").map(|r| r.2.as_str())).collect();
    communities(c, place, &names, "");
}

fn vmx(place: &str, text: &str, c: &mut Checks) {
    let rows: BTreeMap<String, String> = text.lines().filter_map(|l| l.split_once('=')).map(|(k, v)| (k.trim().to_lowercase(), v.trim().trim_matches('"').to_lowercase())).collect();
    let on = |k: &str| rows.get(k).map(|v| v == "true" || v == "1");
    let free: Vec<&str> = ["isolation.device.edit.disable", "isolation.device.connectable.disable"].into_iter().filter(|k| on(k) != Some(true)).collect();
    say(c, "conf.vm-device", !free.is_empty(), place, free.iter().map(|k| format!("{k} = {}", rows.get(*k).map_or("-", |v| v))).collect::<Vec<_>>().join("\n"));
    let extra: Vec<String> = rows.iter().filter(|(k, v)| k.ends_with(".present") && *v == "true" && ["floppy", "serial", "parallel", "usb"].iter().any(|d| k.starts_with(d)) && !k.contains(':')).map(|(k, _)| k.trim_end_matches(".present").to_string())
        .chain(rows.iter().filter(|(k, v)| k.ends_with(".devicetype") && v.contains("cdrom") && on(&k.replace(".devicetype", ".startconnected")) != Some(false)).map(|(k, _)| k.trim_end_matches(".devicetype").to_string())).collect();
    c.is("conf.vm-needless", !extra.is_empty(), place, |f| f.param("list", extra.join(", ")));
    // Left out they are off (copy, paste, drag) in a virtualization host.
    let copy: Vec<&str> = [("isolation.tools.copy.disable", false), ("isolation.tools.paste.disable", false), ("isolation.tools.setguioptions.enable", true)].into_iter().filter(|(k, bad)| on(k) == Some(*bad)).map(|x| x.0).collect();
    say(c, "conf.vm-clipboard", !copy.is_empty(), place, copy.join("\n"));
    say(c, "conf.vm-dragdrop", on("isolation.tools.dnd.disable") == Some(false), place, "isolation.tools.dnd.disable = FALSE");
}

fn libvirt(place: &str, text: &str, c: &mut Checks) {
    let get = |k: &str| super::unix::lines(text).filter_map(|l| l.split_once('=')).find(|(n, _)| n.trim() == k).map(|(_, v)| v.trim().trim_matches('"').to_string());
    say(c, "conf.hv-log-level", get("log_level").and_then(|l| l.parse::<u32>().ok()).unwrap_or(3) > 2 && get("log_filters").is_none(), place, format!("log_level = {}", get("log_level").unwrap_or("-".into())));
    say(c, "conf.hv-open", get("listen_tcp").as_deref() == Some("1") && get("auth_tcp").as_deref() == Some("none"), place, "listen_tcp = 1, auth_tcp = none");
}

/// The advanced settings in any form a host prints them: esxcli's blocks, vim-cmd's, or a table of names and values.
fn advanced(text: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let mut path = String::new();
    let (mut kind, mut whole) = (String::new(), String::new());
    for l in text.lines().map(str::trim) {
        if let Some(p) = l.strip_prefix("Path: /") { path = p.replace('/', ".").to_lowercase(); kind.clear(); continue }
        if !path.is_empty() {
            if let Some(t) = l.strip_prefix("Type: ") { kind = t.into() }
            let v = if kind == "string" { l.strip_prefix("String Value:") } else { l.strip_prefix("Int Value:") };
            if let Some(v) = v { out.insert(path.clone(), v.trim().to_string()); }
            if l.starts_with("Description:") { path.clear() }
            continue;
        }
        if let Some(k) = l.strip_prefix("key = \"") { whole = k.trim_end_matches(['"', ',', ' ']).to_lowercase(); continue }
        if let (false, Some(v)) = (whole.is_empty(), l.strip_prefix("value = ")) { out.insert(std::mem::take(&mut whole), v.trim_end_matches(',').trim_matches('"').to_string()); continue }
        let (k, v) = l.split_once('=').or_else(|| l.split_once(char::is_whitespace)).unwrap_or((l, ""));
        if ["UserVars.", "Security.", "Syslog.global.", "Config.", "Annotations.", "ScratchConfig."].iter().any(|p| k.starts_with(p)) { out.insert(k.trim().to_lowercase(), v.trim().trim_matches('"').to_string()); }
    }
    out
}
fn esxi(place: &str, text: &str, c: &mut Checks) {
    let all = advanced(text);
    let get = |k: &str| all.get(&k.to_lowercase()).map(String::as_str);
    let n = |k: &str| get(k).and_then(|v| v.parse::<i64>().ok());
    let row = |k: &str| text.lines().filter_map(|l| l.trim().strip_prefix(k)).map(str::trim).collect::<Vec<_>>();
    if let Some((name, v)) = system("esxi", text).filter(|s| major(&s.1).0 > 0) { c.is("conf.hv-old", major(&v).0 < 8, place, |f| f.param("name", format!("{name} {v}"))) }
    for (k, rule) in [("UserVars.HostClientSessionTimeout", "conf.hv-timeout"), ("UserVars.ESXiShellInteractiveTimeOut", "conf.hv-shell-timeout")] {
        if let Some(s) = n(k) { say(c, rule, s == 0 || s > 600, place, format!("{k} = {s}")) }
    }
    // min=N0,N1,N2,N3,N4: the shortest password by how many kinds of characters it has.
    if let Some(p) = get("Security.PasswordQualityControl") {
        let least: Vec<u32> = p.split("min=").nth(1).unwrap_or("").split_whitespace().next().unwrap_or("").split(',').filter_map(|x| x.parse().ok()).collect();
        say(c, "conf.hv-password", least.is_empty() || least.iter().any(|x| *x < 8), place, format!("PasswordQualityControl = {p}"));
    }
    if let Some(t) = n("Security.AccountLockFailures") { say(c, "conf.hv-no-lockout", t == 0 || t > 10, place, format!("AccountLockFailures = {t}")) }
    let notices: Vec<&str> = ["Annotations.WelcomeMessage", "Config.Etc.issue", "Config.Etc.motd"].into_iter().filter(|k| get(k).is_some()).collect();
    if !notices.is_empty() { say(c, "conf.hv-notice", notices.iter().any(|k| get(k) == Some("")), place, notices.iter().filter(|k| get(k) == Some("")).map(|k| format!("{k} = ")).collect::<Vec<_>>().join("\n")) }
    if let Some(v) = get("Config.HostAgent.plugins.solo.enableMob") { say(c, "conf.hv-mob", v.eq_ignore_ascii_case("true") || v == "1", place, "enableMob = true") }
    if let Some(v) = get("Syslog.global.logHost").or_else(|| row("Remote Host:").first().copied()) { say(c, "conf.hv-no-syslog", v.is_empty() || v == "<none>", place, "Syslog.global.logHost = ") }
    let kept = row("Local Log Output Is Persistent:").first().map(|v| *v == "true");
    if get("Syslog.global.logDir").is_some() || kept.is_some() { say(c, "conf.hv-log-volatile", kept == Some(false) || get("Syslog.global.logDir") == Some("") || get("ScratchConfig.CurrentScratchLocation").is_some_and(|s| s.starts_with("/tmp")), place, format!("Syslog.global.logDir = {}", get("Syslog.global.logDir").unwrap_or(""))) }
    if let Some(v) = get("Config.HostAgent.log.level") { say(c, "conf.hv-log-level", ["none", "error", "warning"].contains(&v), place, format!("Config.HostAgent.log.level = {v}")) }
    if text.contains("Engineid:") || !row("Communities:").is_empty() {
        let on = row("Enable:").first() == Some(&"true");
        let weak: Vec<String> = row("Communities:").iter().flat_map(|l| l.split(',')).map(str::trim).filter(|n| !n.is_empty() && !super::unix::good_community(n)).map(mask).collect();
        say(c, "conf.hv-snmp-community", on && !weak.is_empty(), place, weak.join("\n"));
    }
    // Get-VMHostService: key, label, policy, running, required.
    let shells: Vec<Vec<&str>> = text.lines().map(|l| l.split_whitespace().collect::<Vec<_>>()).filter(|w| w.len() > 3 && matches!(w[0], "TSM" | "TSM-SSH")).collect();
    if !shells.is_empty() { let on: Vec<&str> = shells.iter().filter(|w| w[w.len() - 2].eq_ignore_ascii_case("true")).map(|w| w[0]).collect(); say(c, "conf.hv-shell", !on.is_empty(), place, on.join("\n")) }
    let blocks: Vec<String> = text.split("\n\n").map(String::from).collect();
    for b in &blocks {
        let has = |w: &str| b.lines().any(|l| l.trim().starts_with(w));
        let off = b.lines().any(|l| matches!(l.trim(), "Enabled: false"));
        if has("Loglevel:") && has("Servers:") { say(c, "conf.hv-no-ntp", off || b.lines().any(|l| l.trim() == "Servers:"), place, "ntp: Enabled: false") }
        if has("Network Server IP:") || has("Host VNic:") { say(c, "conf.hv-coredump", off, place, "coredump network: Enabled: false") }
        if has("Default Action:") { say(c, "conf.hv-open", off || b.contains("Default Action: PASS"), place, b.trim().to_string()) }
    }
    let wide: Vec<&str> = text.lines().map(|l| l.split_whitespace().collect::<Vec<_>>()).filter(|w| w.len() == 2 && w[1] == "All" && ["sshServer", "webAccess", "vSphereClient", "httpClient"].contains(&w[0]) && w[0] != "httpClient").map(|w| w[0]).collect();
    if text.contains("Allowed IP Addresses") { say(c, "conf.hv-open", !wide.is_empty(), place, wide.iter().map(|w| format!("{w}: All")).collect::<Vec<_>>().join("\n")) }
    for (k, rule) in [("Allow Promiscuous:", "conf.hv-promiscuous"), ("Allow MAC Address Change:", "conf.hv-mac-change"), ("Allow Forged Transmits:", "conf.hv-forged")] {
        let v = row(k);
        if !v.is_empty() { say(c, rule, v.contains(&"true"), place, format!("{k} true")) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(name: &str, text: &str) -> (Vec<String>, usize) {
        let mut c = Checks::default();
        let k = kind(name, text).unwrap_or_else(|| panic!("{name}: not known"));
        judge(k, name, text, &mut c);
        (c.found.iter().map(|f| f.rule.replace("conf.", "")).collect(), c.looked.len())
    }

    const ROUTER: &str = "Building configuration...\n\nCurrent configuration : 1200 bytes\n!\nversion 12.4\nhostname R1\nenable password cisco\nusername a privilege 15 password 0 abc\nusername b privilege 15 password 7 0822455D0A16\nip finger\nservice tcp-small-servers\nip identd\ntftp-server flash:x\n!\ninterface FastEthernet0/0\n ip address 1.2.3.4 255.255.255.0\n ip directed-broadcast\n ip mask-reply\n!\ninterface FastEthernet0/1\n no ip address\n!\nip http server\nsnmp-server community public RO\nsnmp-server community private RW 10\nline con 0\n exec-timeout 0 0\nline aux 0\nline vty 0 4\n password cisco\n login\n transport input telnet\nend\n";
    const KEPT: &str = "version 17.9\nservice timestamps log datetime msec\nservice password-encryption\nservice tcp-keepalives-in\nno service pad\nhostname R2\nlogging buffered 64000\nlogging trap informational\nlogging host 10.0.0.9\nenable secret 9 $9$x\nsecurity passwords min-length 10\nusername a privilege 15 secret 9 $9$y\nusername b privilege 5 secret 9 $9$z\nlogin block-for 300 attempts 5 within 60\nno ip domain lookup\nno ip source-route\nno ip bootp server\nno ip http server\nno cdp run\ncontrol-plane\n service-policy input X\ninterface GigabitEthernet0/0\n ip address 1.2.3.4 255.255.255.0\n ip verify unicast source reachable-via rx\n no ip redirects\n no ip unreachables\n no ip proxy-arp\ninterface GigabitEthernet0/1\n no ip address\n shutdown\nbanner login ^C x ^C\nntp server 10.0.0.1\nline con 0\n exec-timeout 5 0\n login local\nline aux 0\n no exec\nline vty 0 4\n access-class 10 in\n login local\n transport input ssh\n";

    #[test]
    fn routers() {
        let (bad, looked) = run("router.txt", ROUTER);
        for r in "old no-password password-rules password-plain no-lockout privilege vty-open timeout telnet aux banner no-syslog log-buffer log-level no-ntp timestamps snmp snmp-community snmp-open snmp-write no-antispoof no-ddos idle-port directed-broadcast proxy-arp icmp mask-reply cdp tftp finger http small-services identd keepalive bootp source-route domain-lookup pad".split(' ') { assert!(bad.contains(&format!("dev-{r}")), "{r}") }
        assert_eq!(looked, 38);
        assert_eq!(run("r2.cfg", KEPT).0, [""; 0]);
    }
    #[test]
    fn junos_in_both_forms() {
        let bad = "version 18.4R1;\nsystem {\n    host-name x;\n    services {\n        telnet;\n    }\n    login {\n        user a { \n            class super-user;\n        }\n        user b {\n            class super-user;\n        }\n    }\n}\ninterfaces {\n    ge-0/0/0 {\n    }\n}\nsnmp {\n    community public {\n        authorization read-write;\n    }\n}\n";
        let got = run("fw.conf", bad).0;
        for r in ["old", "no-password", "password-rules", "no-lockout", "privilege", "vty-open", "timeout", "telnet", "banner", "no-syslog", "no-ntp", "snmp-community", "snmp-open", "snmp-write", "no-antispoof", "no-ddos", "source-route", "icmp"] { assert!(got.contains(&format!("dev-{r}")), "{r}: {got:?}") }
        let kept = "set version 23.4R1\nset system host-name x\nset system root-authentication encrypted-password \"$6$a\"\nset system login password minimum-length 10\nset system login password minimum-changes 3\nset system login retry-options tries-before-disconnect 3\nset system login retry-options lockout-period 5\nset system login class ops idle-timeout 10\nset system login message \"Only for staff\"\nset system services ssh\nset system no-redirects\nset system internet-options no-source-route\nset system syslog host 10.0.0.9 any info\nset system syslog file messages any notice\nset system ntp server 10.0.0.1\nset interfaces lo0 unit 0 family inet filter input keep\nset interfaces ge-0/0/0 unit 0 family inet rpf-check\nset firewall policer x\n";
        assert_eq!(run("a.txt", kept).0, [""; 0]);
    }
    #[test]
    fn firewalls() {
        let asa = "ASA Version 9.8(4)\nhostname fw\nusername admin password abc privilege 15\ninterface GigabitEthernet0/0\n nameif outside\n security-level 0\naccess-list out extended permit ip any any\nssh 0.0.0.0 0.0.0.0 outside\ntelnet 10.0.0.0 255.0.0.0 inside\ntelnet timeout 5\nconsole timeout 0\nsnmp-server host inside 10.0.0.5 community public version 2c\n";
        assert_eq!(run("asa.cfg", asa).0, ["dev-old", "dev-default-account", "dev-password-rules", "dev-password-plain", "dev-no-lockout", "dev-vty-open", "dev-telnet", "dev-timeout", "dev-log-level", "dev-no-syslog", "dev-no-ntp", "dev-any-any", "dev-snmp", "dev-snmp-community", "dev-no-threat"]);
        let forti = "#config-version=FGT60F-7.0.12-FW-build0523-230606:opmode=0\nconfig system global\n    set admintimeout 60\n    set hostname \"FW\"\nend\nconfig system interface\n    edit \"wan1\"\n        set allowaccess ping https http telnet\n    next\nend\nconfig system admin\n    edit \"admin\"\n        set accprofile \"super_admin\"\n        set password ENC SH2x\n    next\nend\nconfig firewall policy\n    edit 1\n        set srcaddr \"all\"\n        set dstaddr \"all\"\n        set action accept\n        set service \"ALL\"\n        set logtraffic disable\n    next\nend\n";
        assert_eq!(run("fg.conf", forti).0, ["dev-old", "dev-default-account", "dev-password-rules", "dev-vty-open", "dev-telnet", "dev-http", "dev-timeout", "dev-log-level", "dev-no-syslog", "dev-any-any", "dev-no-threat"]);
    }
    #[test]
    fn virtual_machines_and_their_host() {
        assert_eq!(run("a.vmx", "floppy0.present = \"TRUE\"\nide1:0.deviceType = \"cdrom-image\"\nisolation.tools.copy.disable = \"FALSE\"\nisolation.tools.dnd.disable = \"FALSE\"\n").0, ["vm-device", "vm-needless", "vm-clipboard", "vm-dragdrop"]);
        assert_eq!(run("b.vmx", "isolation.device.edit.disable = \"TRUE\"\nisolation.device.connectable.disable = \"TRUE\"\nfloppy0.present = \"FALSE\"\nisolation.tools.copy.disable = \"TRUE\"\n").0, [""; 0]);
        let host = "   Product: VMware ESXi\n   Version: 7.0.3\n\n   Path: /UserVars/HostClientSessionTimeout\n   Type: integer\n   Int Value: 900\n   Default Int Value: 900\n   String Value: \n   Description: x\n\n   Path: /Security/PasswordQualityControl\n   Type: string\n   Int Value: 0\n   String Value: retry=3 min=disabled,disabled,disabled,7,7\n   Description: x\n\n(vim.option.OptionValue) [\n   (vim.option.OptionValue) {\n      key = \"Config.HostAgent.plugins.solo.enableMob\",\n      value = true\n   }\n]\n\n   Allow Promiscuous: false\n   Allow MAC Address Change: true\n   Allow Forged Transmits: true\n\n   Enabled: false\n   Host VNic: \n   Network Server IP: \n\nTSM  ESXi Shell  off  False  False\nTSM-SSH  SSH  on  True  False\nSyslog.global.logHost\n";
        assert_eq!(run("esxi.txt", host).0, ["hv-old", "hv-timeout", "hv-password", "hv-mob", "hv-no-syslog", "hv-shell", "hv-coredump", "hv-mac-change", "hv-forged"]);
    }
    #[test]
    fn ordinary_files_are_not_devices() {
        for (n, t) in [("a.md", "# hostname\nconfigure system\n"), ("main.tf", "system {\n}\n"), ("x.sh", "set system x\n"), ("notes.txt", "The host runs VMware ESXi 8 and is fine.\n")] { assert_eq!(kind(n, t), None, "{n}") }
    }
}
