//! A cloud account: AWS, Azure or Google Cloud, asked through the owner's own command line with the
//! sign-in it already has. Only commands that read are sent; no key passes through this program.
use super::Job;
use crate::error::{err, Error, Result};
use crate::model::{Confidence, Finding};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::sync::Mutex;

type Answer = std::result::Result<Value, String>;
type Cli<'a> = &'a (dyn Fn(&[&str]) -> Answer + Sync);

/// What the commands said, and what follows from it.
pub struct Cloud<'a> {
    cli: Cli<'a>,
    stopped: &'a (dyn Fn() -> bool + Sync),
    seen: Mutex<Seen>,
}
#[derive(Default)]
struct Seen {
    found: Vec<Finding>,
    looked: BTreeSet<&'static str>,
    unknown: BTreeSet<&'static str>,
    failed: BTreeMap<String, String>,
    assets: Vec<(String, String, String)>,
}
/// Things that do not exist are answers too.
const NOTHING: &[&str] = &["NoSuchEntity", "NoSuchBucketPolicy", "NoSuchPublicAccessBlockConfiguration", "ServerSideEncryptionConfigurationNotFoundError", "ResourceNotFoundException"];

impl<'a> Cloud<'a> {
    pub fn new(cli: Cli<'a>, stopped: &'a (dyn Fn() -> bool + Sync)) -> Self {
        Cloud { cli, stopped, seen: Mutex::default() }
    }
    fn seen(&self) -> std::sync::MutexGuard<'_, Seen> {
        self.seen.lock().unwrap_or_else(|p| p.into_inner())
    }
    /// Asks; the rules that need the answer count as looked at when it came.
    fn ask(&self, rules: &[&'static str], args: &[&str]) -> Option<Value> {
        if (self.stopped)() { return None }
        match (self.cli)(args) {
            Ok(v) => { self.seen().looked.extend(rules); Some(v) }
            Err(e) if NOTHING.iter().any(|n| e.contains(n)) => { self.seen().looked.extend(rules); Some(Value::Null) }
            Err(e) => {
                let mut s = self.seen();
                s.unknown.extend(rules);
                let name = args.iter().take_while(|a| !a.starts_with("--")).take(3).copied().collect::<Vec<_>>().join(" ");
                let line = e.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
                s.failed.entry(name).or_insert_with(|| crate::util::clip(line, 160));
                None
            }
        }
    }
    fn bad(&self, rule: &'static str, bad: bool, place: &str, name: &str, more: impl FnOnce(Finding) -> Finding) {
        if bad { self.seen().found.push(more(Finding::of(rule, place).param("name", name).confidence(Confidence::High))) }
    }
    fn asset(&self, name: &str, kind: &str, place: &str) {
        self.seen().assets.push((name.into(), kind.into(), place.into()));
    }
    /// Several things at a time: each command is a program of its own and slow to start.
    fn each<T: Sync>(&self, items: &[T], work: impl Fn(&T) + Sync) {
        let n = AtomicUsize::new(0);
        std::thread::scope(|s| {
            for _ in 0..items.len().min(8) {
                s.spawn(|| while let Some(i) = items.get(n.fetch_add(1, SeqCst)) { if (self.stopped)() { return } work(i) });
            }
        });
    }
}

pub fn valid(address: &str) -> Result<(&'static str, String)> {
    let (p, name) = address.trim().split_once(':').unwrap_or((address.trim(), ""));
    let p = match p.to_ascii_lowercase().as_str() { "aws" => "aws", "azure" => "azure", "gcp" | "google" => "gcp", _ => return err("address", address) };
    let name = name.trim();
    if name.starts_with('-') || !name.chars().all(|c| c.is_alphanumeric() || "._-@+: ".contains(c)) || (p == "gcp" && name.is_empty()) { return err("address", address) }
    Ok((p, name.into()))
}

/// The command line where it was installed. On Windows two of them are batch files.
pub fn tool(name: &str) -> Option<String> {
    let ends: &[&str] = if cfg!(windows) { &[".exe", ".cmd"] } else { &[""] };
    std::env::split_paths(&std::env::var_os("PATH")?).filter(|d| d.is_absolute()).flat_map(|d| ends.iter().map(move |e| d.join(format!("{name}{e}")))).find(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned())
}

pub fn scan(job: &Job) -> Result<()> {
    let (provider, name) = valid(&job.target.address)?;
    let program = match provider { "aws" => "aws", "azure" => "az", _ => "gcloud" };
    let path = tool(program).ok_or_else(|| Error::new("no-program", program))?;
    let cli = |args: &[&str]| -> Answer {
        let mut a: Vec<&str> = args.to_vec();
        if provider == "gcp" { a.extend(["--format=json", "--quiet"]) } else { a.extend(["--output", "json"]) }
        match provider {
            "aws" if !name.is_empty() => a.extend(["--profile", &name]),
            "azure" if !name.is_empty() && args[0] != "rest" && args[0] != "account" => a.extend(["--subscription", &name]),
            "gcp" => a.extend(["--project", &name]),
            _ => {}
        }
        let env = [("AWS_PAGER", ""), ("AWS_MAX_ATTEMPTS", "4"), ("AWS_EC2_METADATA_DISABLED", "true"), ("AZURE_CORE_ONLY_SHOW_ERRORS", "true"), ("AZURE_EXTENSION_USE_DYNAMIC_INSTALL", "no"), ("CLOUDSDK_CORE_DISABLE_PROMPTS", "1"), ("PYTHONIOENCODING", "utf-8")];
        let (fine, out, said) = crate::util::talk(&path, &a, "", &env, 120).ok_or("no answer in time")?;
        if !fine { return Err(said) }
        if out.trim().is_empty() { return Ok(Value::Null) }
        serde_json::from_str(&out).map_err(|e| e.to_string())
    };
    let stopped = || job.stopped();
    let k = Cloud::new(&cli, &stopped);
    job.step("cloud", 0, 1);
    let step = |n: usize, of: usize| job.step("cloud", n, of);
    match provider {
        "aws" => aws(&k, job.target.text("regions"), &step)?,
        "azure" => azure(&k, &name, &step)?,
        _ => gcp(&k, &name, &step)?,
    }
    job.check()?;
    let s = k.seen.into_inner().unwrap_or_else(|p| p.into_inner());
    if !s.failed.is_empty() { job.note("cloud-rights", s.failed.iter().map(|(c, e)| format!("{c}: {e}")).collect::<Vec<_>>().join("\n")) }
    for (n, kind, at) in &s.assets { job.asset("cloud", n, "", at, kind) }
    s.looked.iter().filter(|r| !s.unknown.contains(*r)).for_each(|r| job.looked(r));
    job.add_all(s.found);
    Ok(())
}

// ── words of the answers ──

fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
/// Days since a time like 2026-01-02T03:04:05+00:00.
fn age(time: &str) -> Option<i64> {
    let t = chrono::DateTime::parse_from_rfc3339(time).ok()?;
    Some((chrono::Utc::now() - t.with_timezone(&chrono::Utc)).num_days())
}
/// A field that may be one text or several.
fn several(v: &Value) -> Vec<&str> {
    match v { Value::String(s) => vec![s], Value::Array(l) => l.iter().filter_map(Value::as_str).collect(), _ => vec![] }
}
fn everyone(address: &str) -> bool {
    ["0.0.0.0/0", "::/0", "*", "internet", "any", "0.0.0.0"].contains(&address.to_ascii_lowercase().as_str())
}
/// Ports nobody on the internet has business with.
const INNER: &[u16] = &[20, 21, 22, 23, 25, 110, 111, 135, 137, 138, 139, 143, 389, 445, 512, 513, 514, 636, 873, 1433, 1434, 1521, 2049, 2181, 2375, 2376, 2379, 3306, 3389, 4333, 5432, 5500, 5601, 5672, 5900, 5984, 5985, 5986, 6379, 7001, 8020, 8086, 8088, 8500, 9000, 9042, 9092, 9200, 9300, 10250, 11211, 15672, 27017, 27018, 50070];
fn inner_ports(ranges: &[(u32, u32)]) -> Vec<u16> {
    INNER.iter().copied().filter(|p| ranges.iter().any(|r| (r.0..=r.1).contains(&u32::from(*p)))).collect()
}
/// "22", "1000-2000", "*"
fn range(text: &str) -> Option<(u32, u32)> {
    if text == "*" || text.is_empty() { return Some((0, 65535)) }
    let (a, b) = text.split_once('-').unwrap_or((text, text));
    Some((a.trim().parse().ok()?, b.trim().parse().ok()?))
}
impl Cloud<'_> {
    /// One rule that lets the whole internet in.
    fn opened(&self, place: &str, name: &str, ranges: &[(u32, u32)], shown: String) {
        let ports = inner_ports(ranges);
        if ranges.iter().any(|r| r.0 <= 1 && r.1 >= 65535) {
            self.bad("cloud.open-all", true, place, name, |f| f.evidence(shown));
        } else if !ports.is_empty() {
            let l = ports.iter().take(8).map(u16::to_string).collect::<Vec<_>>().join(", ");
            self.bad("cloud.open-port", true, place, name, |f| f.param("port", l).evidence(shown));
        }
    }
}

// ── AWS ──

/// A statement that allows; what it allows and to whom.
fn statements(policy: &Value) -> Vec<Value> {
    let p: Value = match policy { Value::String(s) => serde_json::from_str(s).unwrap_or_default(), v => v.clone() };
    match &p["Statement"] { Value::Array(l) => l.clone(), Value::Object(_) => vec![p["Statement"].clone()], _ => vec![] }.into_iter().collect()
}
fn allows_all(policy: &Value) -> bool {
    statements(policy).iter().any(|s| s["Effect"] == "Allow" && several(&s["Action"]).iter().any(|a| *a == "*" || *a == "*:*") && several(&s["Resource"]).contains(&"*") && s["Condition"].is_null())
}
fn anyone_may(policy: &Value) -> bool {
    statements(policy).iter().any(|s| s["Effect"] == "Allow" && s["Condition"].is_null() && (s["Principal"] == "*" || several(&s["Principal"]["AWS"]).contains(&"*")))
}
/// Whether requests without encryption are turned away.
fn tls_only(policy: &Value) -> bool {
    statements(policy).iter().any(|s| s["Effect"] == "Deny" && text(&s["Condition"]["Bool"]["aws:SecureTransport"]).eq_ignore_ascii_case("false"))
}

fn aws(k: &Cloud, wanted: &str, step: &(dyn Fn(usize, usize) + Sync)) -> Result<()> {
    let me = (k.cli)(&["sts", "get-caller-identity"]).map_err(|e| Error::new("refused", crate::util::clip(e.trim(), 300)))?;
    let account = text(&me["Account"]).to_string();
    let at = |region: &str, id: &str| format!("aws:{account}/{region}/{id}");
    let regions: Vec<String> = if wanted.trim().is_empty() {
        k.ask(&[], &["ec2", "describe-regions"]).map(|v| list(&v["Regions"]).iter().map(|r| text(&r["RegionName"]).to_string()).collect()).unwrap_or_default()
    } else {
        wanted.split([',', ' ']).map(str::trim).filter(|r| !r.is_empty() && r.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') && !r.starts_with('-')).map(String::from).collect()
    };
    if regions.is_empty() { return err("refused", "ec2 describe-regions") }
    // The account itself, its storage and each region: independent of each other.
    let total = regions.len() + 2;
    let done = AtomicUsize::new(0);
    let mut parts: Vec<Option<&str>> = vec![None, Some("")];
    parts.extend(regions.iter().map(|r| Some(r.as_str())));
    k.each(&parts, |p| {
        match p {
            None => aws_account(k, &account),
            Some("") => aws_buckets(k, &account),
            Some(region) => aws_region(k, region, &|id| at(region, id)),
        }
        step(done.fetch_add(1, SeqCst) + 1, total);
    });
    // One backup plan, alarm or trail anywhere is enough; none at all is not.
    let plans: Vec<bool> = {
        let m = Mutex::new(Vec::new());
        k.each(&regions, |r| { if let Some(v) = k.ask(&["cloud.no-alarm"], &["cloudwatch", "describe-alarms", "--max-items", "1", "--region", r]) { m.lock().unwrap().push(!list(&v["MetricAlarms"]).is_empty() || !list(&v["CompositeAlarms"]).is_empty()) } });
        m.into_inner().unwrap()
    };
    k.bad("cloud.no-alarm", !plans.is_empty() && !plans.contains(&true), &at("cloudwatch", "alarms"), &account, |f| f);
    Ok(())
}
fn aws_account(k: &Cloud, account: &str) {
    let at = |id: &str| format!("aws:{account}/iam/{id}");
    if let Some(v) = k.ask(&["cloud.root-key", "cloud.no-mfa"], &["iam", "get-account-summary"]) {
        let s = &v["SummaryMap"];
        k.bad("cloud.root-key", s["AccountAccessKeysPresent"].as_i64().unwrap_or(0) > 0, &at("root"), "root", |f| f.evidence("AccountAccessKeysPresent = 1"));
        k.bad("cloud.no-mfa", s["AccountMFAEnabled"] == 0, &at("root"), "root", |mut f| { f.severity = crate::model::Severity::Critical; f.evidence("AccountMFAEnabled = 0") });
    }
    if let Some(v) = k.ask(&["cloud.password-policy"], &["iam", "get-account-password-policy"]) {
        let p = &v["PasswordPolicy"];
        let mut weak = Vec::new();
        if p.is_null() { weak.push("none".to_string()) } else {
            let n = |f: &str| p[f].as_i64().unwrap_or(0);
            if n("MinimumPasswordLength") < 8 { weak.push(format!("MinimumPasswordLength = {}", n("MinimumPasswordLength"))) }
            if n("PasswordReusePrevention") == 0 { weak.push("PasswordReusePrevention = 0".into()) }
            if n("MaxPasswordAge") == 0 { weak.push("MaxPasswordAge = 0".into()) }
            if ["RequireSymbols", "RequireNumbers", "RequireUppercaseCharacters", "RequireLowercaseCharacters"].iter().filter(|f| p[**f] == true).count() < 3 && n("MinimumPasswordLength") < 14 { weak.push("Require* < 3".into()) }
        }
        k.bad("cloud.password-policy", !weak.is_empty(), &at("password-policy"), account, |f| f.param("list", weak.join(", ")).evidence(weak.join("\n")));
    }
    // The report is made first; asking for it again a little later is how it is meant to be used.
    for _ in 0..10 {
        match (k.cli)(&["iam", "generate-credential-report"]) { Ok(v) if v["State"] == "COMPLETE" => break, Err(_) => break, _ => std::thread::sleep(std::time::Duration::from_secs(1)) }
        if (k.stopped)() { return }
    }
    if let Some(v) = k.ask(&["cloud.no-mfa", "cloud.old-key", "cloud.unused-account", "cloud.root-use"], &["iam", "get-credential-report"]) {
        use base64::Engine;
        let csv = base64::engine::general_purpose::STANDARD.decode(text(&v["Content"])).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
        credential_report(k, &csv, &at);
    }
    if let Some(v) = k.ask(&["cloud.admin", "cloud.wildcard-policy", "cloud.open-role", "cloud.direct-policy"], &["iam", "get-account-authorization-details", "--filter", "User", "Role", "Group", "LocalManagedPolicy"]) {
        let admin = |x: &Value, own: &str| list(&x["AttachedManagedPolicies"]).iter().any(|p| text(&p["PolicyArn"]).ends_with(":aws:policy/AdministratorAccess")) || list(&x[own]).iter().any(|p| allows_all(&p["PolicyDocument"]));
        let groups: Vec<&str> = list(&v["GroupDetailList"]).iter().filter(|g| admin(g, "GroupPolicyList")).map(|g| text(&g["GroupName"])).collect();
        for u in list(&v["UserDetailList"]) {
            let name = text(&u["UserName"]);
            let place = at(&format!("user/{name}"));
            k.asset(name, "user", &place);
            let direct = !list(&u["AttachedManagedPolicies"]).is_empty() || !list(&u["UserPolicyList"]).is_empty();
            k.bad("cloud.admin", admin(u, "UserPolicyList") || several(&u["GroupList"]).iter().any(|g| groups.contains(g)), &place, name, |f| f);
            k.bad("cloud.direct-policy", direct, &place, name, |f| f);
        }
        for r in list(&v["RoleDetailList"]) {
            let name = text(&r["RoleName"]);
            k.bad("cloud.open-role", anyone_may(&r["AssumeRolePolicyDocument"]), &at(&format!("role/{name}")), name, |f| f.evidence(r["AssumeRolePolicyDocument"].to_string()));
            // A role servers and functions get by themselves.
            let machine = statements(&r["AssumeRolePolicyDocument"]).iter().any(|s| several(&s["Principal"]["Service"]).iter().any(|p| p.starts_with("ec2.") || p.starts_with("lambda.") || p.starts_with("ecs-tasks.")));
            k.bad("cloud.wide-server-role", machine && admin(r, "RolePolicyList"), &at(&format!("role/{name}")), name, |f| f);
        }
        k.seen().looked.insert("cloud.wide-server-role");
        for p in list(&v["Policies"]) {
            let now = list(&p["PolicyVersionList"]).iter().find(|x| x["IsDefaultVersion"] == true).map(|x| &x["Document"]).unwrap_or(&Value::Null);
            k.bad("cloud.wildcard-policy", allows_all(now), &at(&format!("policy/{}", text(&p["PolicyName"]))), text(&p["PolicyName"]), |f| f);
        }
    }
    if let Some(v) = k.ask(&["cloud.no-trail", "cloud.trail-check"], &["cloudtrail", "describe-trails"]) {
        let mut everywhere = false;
        for t in list(&v["trailList"]) {
            let (name, arn) = (text(&t["Name"]), text(&t["TrailARN"]));
            let region = text(&t["HomeRegion"]);
            if arn.is_empty() || region.is_empty() { continue }
            let on = k.ask(&["cloud.no-trail"], &["cloudtrail", "get-trail-status", "--name", arn, "--region", region]).is_some_and(|s| s["IsLogging"] == true);
            everywhere |= on && t["IsMultiRegionTrail"] == true;
            k.bad("cloud.trail-check", t["LogFileValidationEnabled"] != true, &format!("aws:{account}/cloudtrail/{name}"), name, |f| f);
        }
        k.bad("cloud.no-trail", !everywhere, &format!("aws:{account}/cloudtrail"), account, |f| f);
    }
}
fn credential_report(k: &Cloud, csv: &str, at: &dyn Fn(&str) -> String) {
    let mut lines = csv.lines();
    let head: Vec<&str> = lines.next().unwrap_or("").split(',').collect();
    for l in lines {
        let row: Vec<&str> = l.split(',').collect();
        let get = |n: &str| head.iter().position(|h| *h == n).and_then(|i| row.get(i)).copied().unwrap_or("");
        let user = get("user");
        let root = user == "<root_account>";
        let place = at(&if root { "root".to_string() } else { format!("user/{user}") });
        let signs_in = get("password_enabled") == "true";
        k.bad("cloud.no-mfa", !root && signs_in && get("mfa_active") == "false", &place, user, |f| f);
        for n in ["1", "2"] {
            if get(&format!("access_key_{n}_active")) != "true" { continue }
            if let Some(d) = age(get(&format!("access_key_{n}_last_rotated"))).filter(|d| *d > 90) { k.bad("cloud.old-key", true, &place, user, |f| f.param("days", d).param("n", n).evidence(format!("access_key_{n}_last_rotated {}", get(&format!("access_key_{n}_last_rotated"))))) }
        }
        let used = ["password_last_used", "access_key_1_last_used_date", "access_key_2_last_used_date"].iter().filter_map(|n| age(get(n))).min();
        if root {
            k.bad("cloud.root-use", used.is_some_and(|d| d <= 30), &place, "root", |f| f.param("date", get("password_last_used").split('T').next().unwrap_or("")));
        } else if signs_in || get("access_key_1_active") == "true" || get("access_key_2_active") == "true" {
            let days = used.or_else(|| age(get("user_creation_time"))).unwrap_or(0);
            k.bad("cloud.unused-account", days > 90, &place, user, |f| f.param("days", days));
        }
    }
}
fn aws_buckets(k: &Cloud, account: &str) {
    let shut = |v: &Value| { let p = &v["PublicAccessBlockConfiguration"]; ["BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets"].iter().all(|f| p[*f] == true) };
    let whole = k.ask(&["cloud.bucket-open-able"], &["s3control", "get-public-access-block", "--account-id", account]).is_some_and(|v| shut(&v));
    let Some(v) = k.ask(&["cloud.public-bucket", "cloud.bucket-log", "cloud.bucket-http", "cloud.bucket-version", "cloud.bucket-open-able"], &["s3api", "list-buckets"]) else { return };
    let names: Vec<&str> = list(&v["Buckets"]).iter().map(|b| text(&b["Name"])).filter(|n| !n.is_empty()).collect();
    k.each(&names, |b| {
        let place = format!("aws:{account}/s3/{b}");
        k.asset(b, "bucket", &place);
        let about = |rule: &'static str, what: &str| k.ask(&[rule], &["s3api", what, "--bucket", b]);
        let safe = whole || about("cloud.bucket-open-able", "get-public-access-block").is_none_or(|v| shut(&v));
        k.bad("cloud.bucket-open-able", !safe, &place, b, |f| f);
        if !safe {
            let policy = about("cloud.public-bucket", "get-bucket-policy-status").is_some_and(|v| v["PolicyStatus"]["IsPublic"] == true);
            let acl = about("cloud.public-bucket", "get-bucket-acl").is_some_and(|v| list(&v["Grants"]).iter().any(|g| text(&g["Grantee"]["URI"]).ends_with("/AllUsers") || text(&g["Grantee"]["URI"]).ends_with("/AuthenticatedUsers")));
            k.bad("cloud.public-bucket", policy || acl, &place, b, |f| f.evidence(if policy { "PolicyStatus.IsPublic = true" } else { "ACL: AllUsers" }));
        }
        if let Some(v) = about("cloud.bucket-log", "get-bucket-logging") { k.bad("cloud.bucket-log", v["LoggingEnabled"].is_null(), &place, b, |f| f) }
        if let Some(v) = about("cloud.bucket-version", "get-bucket-versioning") { k.bad("cloud.bucket-version", v["Status"] != "Enabled", &place, b, |f| f) }
        if let Some(v) = about("cloud.bucket-http", "get-bucket-policy") { k.bad("cloud.bucket-http", !tls_only(&v["Policy"]), &place, b, |f| f) }
    });
}
fn aws_region(k: &Cloud, region: &str, at: &dyn Fn(&str) -> String) {
    let ask = |rules: &[&'static str], args: &[&str]| k.ask(rules, &[args, &["--region", region]].concat());
    let named = |v: &Value, id: &str| { let n = list(&v["Tags"]).iter().find(|t| t["Key"] == "Name").map(|t| text(&t["Value"])).unwrap_or(""); if n.is_empty() { id.to_string() } else { format!("{id} ({n})") } };
    let mut used = BTreeSet::new();
    if let Some(v) = ask(&["cloud.public-server", "cloud.metadata-v1"], &["ec2", "describe-instances"]) {
        for i in list(&v["Reservations"]).iter().flat_map(|r| list(&r["Instances"])).filter(|i| i["State"]["Name"] != "terminated") {
            let id = text(&i["InstanceId"]);
            let name = named(i, id);
            used.insert(text(&i["VpcId"]).to_string());
            k.asset(&name, "server", &at(id));
            k.bad("cloud.public-server", !text(&i["PublicIpAddress"]).is_empty(), &at(id), &name, |f| f.evidence(text(&i["PublicIpAddress"])));
            k.bad("cloud.metadata-v1", i["MetadataOptions"]["HttpEndpoint"] != "disabled" && i["MetadataOptions"]["HttpTokens"] != "required", &at(id), &name, |f| f.evidence(format!("HttpTokens = {}", i["MetadataOptions"]["HttpTokens"])));
        }
    }
    let busy = !used.is_empty();
    if let Some(v) = ask(&["cloud.open-port", "cloud.open-all", "cloud.default-network"], &["ec2", "describe-security-groups"]) {
        for g in list(&v["SecurityGroups"]) {
            let id = text(&g["GroupId"]);
            let name = format!("{id} ({})", text(&g["GroupName"]));
            let ranges: Vec<(u32, u32)> = list(&g["IpPermissions"]).iter().filter(|p| list(&p["IpRanges"]).iter().any(|r| everyone(text(&r["CidrIp"]))) || list(&p["Ipv6Ranges"]).iter().any(|r| everyone(text(&r["CidrIpv6"])))).filter(|p| p["IpProtocol"] != "icmp" && p["IpProtocol"] != "icmpv6").map(|p| if p["IpProtocol"] == "-1" { (0, 65535) } else { (p["FromPort"].as_u64().unwrap_or(0) as u32, p["ToPort"].as_u64().unwrap_or(65535) as u32) }).collect();
            if !ranges.is_empty() { k.opened(&at(id), &name, &ranges, ranges.iter().map(|r| format!("0.0.0.0/0 → {}-{}", r.0, r.1)).collect::<Vec<_>>().join("\n")) }
        }
    }
    if let Some(v) = ask(&["cloud.default-network", "cloud.flow-log"], &["ec2", "describe-vpcs"]) {
        let flows = ask(&["cloud.flow-log"], &["ec2", "describe-flow-logs"]);
        for n in list(&v["Vpcs"]) {
            let id = text(&n["VpcId"]);
            k.bad("cloud.default-network", n["IsDefault"] == true && used.contains(id), &at(id), id, |f| f);
            // An empty default network has nothing to record.
            if let Some(l) = &flows { k.bad("cloud.flow-log", (used.contains(id) || n["IsDefault"] != true) && !list(&l["FlowLogs"]).iter().any(|f| f["ResourceId"] == id), &at(id), id, |f| f) }
        }
    }
    if let Some(v) = ask(&["cloud.public-subnet"], &["ec2", "describe-subnets"]) {
        for s in list(&v["Subnets"]).iter().filter(|s| s["MapPublicIpOnLaunch"] == true && (s["DefaultForAz"] != true || used.contains(text(&s["VpcId"])))) { k.bad("cloud.public-subnet", true, &at(text(&s["SubnetId"])), text(&s["SubnetId"]), |f| f) }
    }
    if let Some(v) = ask(&["cloud.unencrypted"], &["ec2", "describe-volumes", "--filters", "Name=encrypted,Values=false"]) {
        for d in list(&v["Volumes"]) { let id = text(&d["VolumeId"]); k.bad("cloud.unencrypted", true, &at(id), &named(d, id), |f| f) }
    }
    if let Some(v) = ask(&["cloud.public-snapshot"], &["ec2", "describe-snapshots", "--owner-ids", "self", "--restorable-by-user-ids", "all"]) {
        for d in list(&v["Snapshots"]) { let id = text(&d["SnapshotId"]); k.bad("cloud.public-snapshot", true, &at(id), id, |f| f) }
    }
    if let Some(v) = ask(&["cloud.db-public", "cloud.unencrypted", "cloud.db-log", "cloud.no-backup"], &["rds", "describe-db-instances"]) {
        for d in list(&v["DBInstances"]) {
            let id = text(&d["DBInstanceIdentifier"]);
            let place = at(&format!("rds/{id}"));
            k.asset(id, text(&d["Engine"]), &place);
            k.bad("cloud.db-public", d["PubliclyAccessible"] == true, &place, id, |f| f);
            k.bad("cloud.unencrypted", d["StorageEncrypted"] != true, &place, id, |f| f);
            k.bad("cloud.db-log", list(&d["EnabledCloudwatchLogsExports"]).is_empty(), &place, id, |f| f);
            // The backups of a cluster are the cluster's.
            k.bad("cloud.no-backup", d["DBClusterIdentifier"].is_null() && d["BackupRetentionPeriod"].as_i64().unwrap_or(0) < 7, &place, id, |f| f.evidence(format!("BackupRetentionPeriod = {}", d["BackupRetentionPeriod"])));
        }
    }
    if let Some(v) = ask(&["cloud.no-backup"], &["rds", "describe-db-clusters"]) {
        for d in list(&v["DBClusters"]) { let id = text(&d["DBClusterIdentifier"]); k.bad("cloud.no-backup", d["BackupRetentionPeriod"].as_i64().unwrap_or(0) < 7, &at(&format!("rds/{id}")), id, |f| f.evidence(format!("BackupRetentionPeriod = {}", d["BackupRetentionPeriod"]))) }
    }
    if let Some(v) = ask(&["cloud.log-retention", "cloud.server-log"], &["logs", "describe-log-groups"]) {
        for g in list(&v["logGroups"]) {
            // Without a number they are kept for ever.
            if let Some(d) = g["retentionInDays"].as_i64().filter(|d| *d < 365) { k.bad("cloud.log-retention", true, &at(text(&g["logGroupName"])), text(&g["logGroupName"]), |f| f.param("days", d)) }
        }
        k.bad("cloud.server-log", busy && list(&v["logGroups"]).is_empty(), &at("logs"), region, |f| f);
    }
    if busy {
        if let Some(v) = ask(&["cloud.no-backup"], &["backup", "list-backup-plans"]) { k.bad("cloud.no-backup", list(&v["BackupPlansList"]).is_empty(), &at("backup"), region, |f| f.evidence("AWS Backup: 0")) }
        if let Some(v) = ask(&["cloud.no-detector"], &["guardduty", "list-detectors"]) { k.bad("cloud.no-detector", list(&v["DetectorIds"]).is_empty(), &at("guardduty"), region, |f| f) }
    }
    if let Some(v) = ask(&["cloud.plain-listener", "cloud.old-tls"], &["elbv2", "describe-load-balancers"]) {
        for b in list(&v["LoadBalancers"]).iter().filter(|b| b["Type"] == "application" && b["Scheme"] == "internet-facing") {
            let (arn, name) = (text(&b["LoadBalancerArn"]), text(&b["LoadBalancerName"]));
            let place = at(&format!("elb/{name}"));
            k.asset(name, "load balancer", &place);
            let Some(l) = ask(&["cloud.plain-listener", "cloud.old-tls"], &["elbv2", "describe-listeners", "--load-balancer-arn", arn]) else { continue };
            for x in list(&l["Listeners"]) {
                k.bad("cloud.plain-listener", x["Protocol"] == "HTTP" && !list(&x["DefaultActions"]).iter().any(|a| a["Type"] == "redirect"), &place, name, |f| f.evidence(format!("HTTP {}", x["Port"])));
                let p = text(&x["SslPolicy"]);
                k.bad("cloud.old-tls", x["Protocol"] == "HTTPS" && !p.contains("TLS13") && !p.contains("TLS-1-2") || p.contains("TLS13-1-0") || p.contains("TLS13-1-1"), &place, name, |f| f.evidence(p));
            }
        }
    }
    if let Some(v) = ask(&["cloud.key-rotation"], &["kms", "list-keys"]) {
        for x in list(&v["Keys"]) {
            let id = text(&x["KeyId"]);
            let own = ask(&["cloud.key-rotation"], &["kms", "describe-key", "--key-id", id]).is_some_and(|d| { let m = &d["KeyMetadata"]; m["KeyManager"] == "CUSTOMER" && m["KeyState"] == "Enabled" && m["KeySpec"] == "SYMMETRIC_DEFAULT" && m["Origin"] == "AWS_KMS" });
            if own { if let Some(r) = ask(&["cloud.key-rotation"], &["kms", "get-key-rotation-status", "--key-id", id]) { k.bad("cloud.key-rotation", r["KeyRotationEnabled"] != true, &at(&format!("kms/{id}")), id, |f| f) } }
        }
    }
    if let Some(v) = ask(&["cloud.cluster-public"], &["eks", "list-clusters"]) {
        for name in several(&v["clusters"]) {
            let place = at(&format!("eks/{name}"));
            k.asset(name, "Kubernetes", &place);
            if let Some(c) = ask(&["cloud.cluster-public"], &["eks", "describe-cluster", "--name", name]) { let n = &c["cluster"]["resourcesVpcConfig"]; k.bad("cloud.cluster-public", n["endpointPublicAccess"] == true && several(&n["publicAccessCidrs"]).iter().any(|a| everyone(a)), &place, name, |f| f) }
        }
    }
}

// ── Azure ──

fn azure(k: &Cloud, wanted: &str, step: &(dyn Fn(usize, usize) + Sync)) -> Result<()> {
    let mut args = vec!["account", "show"];
    if !wanted.is_empty() { args.extend(["--subscription", wanted]) }
    let me = (k.cli)(&args).map_err(|e| Error::new("refused", crate::util::clip(e.trim(), 300)))?;
    let account = text(&me["id"]).to_string();
    let at = |group: &Value, kind: &str, name: &str| if text(group).is_empty() { format!("azure:{account}/{kind}/{name}") } else { format!("azure:{account}/{}/{kind}/{name}", text(group)) };
    let whole = |kind: &str| format!("azure:{account}/{kind}");
    type Work<'a> = Box<dyn Fn() + Sync + 'a>;
    let work: Vec<Work> = vec![
        Box::new(|| {
            let url = "https://graph.microsoft.com/v1.0/reports/authenticationMethods/userRegistrationDetails";
            if let Some(v) = k.ask(&["cloud.no-mfa"], &["rest", "--method", "get", "--url", url]) {
                for u in list(&v["value"]) { k.bad("cloud.no-mfa", u["isMfaRegistered"] == false, &whole(&format!("user/{}", text(&u["userPrincipalName"]))), text(&u["userPrincipalName"]), |mut f| { if u["isAdmin"] == true { f.severity = crate::model::Severity::Critical } f }) }
            }
        }),
        Box::new(|| {
            if let Some(v) = k.ask(&["cloud.admin", "cloud.outside-member", "cloud.direct-policy"], &["role", "assignment", "list", "--all"]) {
                for r in list(&v) {
                    let (who, role, scope) = (text(&r["principalName"]), text(&r["roleDefinitionName"]), text(&r["scope"]));
                    let top = scope.trim_matches('/').split('/').count() <= 2;
                    let place = whole(&format!("role/{who}"));
                    k.bad("cloud.admin", top && ["Owner", "Contributor", "User Access Administrator"].contains(&role), &place, who, |f| f.param("role", role).evidence(format!("{role} @ {scope}")));
                    k.bad("cloud.outside-member", who.contains("#EXT#"), &place, who, |f| f.evidence(format!("{role} @ {scope}")));
                    k.bad("cloud.direct-policy", r["principalType"] == "User", &place, who, |f| f.evidence(format!("{role} @ {scope}")));
                }
            }
            if let Some(v) = k.ask(&["cloud.wildcard-policy"], &["role", "definition", "list", "--custom-role-only", "true"]) {
                for r in list(&v) { k.bad("cloud.wildcard-policy", list(&r["permissions"]).iter().any(|p| several(&p["actions"]).contains(&"*")), &whole(&format!("role-definition/{}", text(&r["roleName"]))), text(&r["roleName"]), |f| f) }
            }
        }),
        Box::new(|| {
            if let Some(v) = k.ask(&["cloud.open-port", "cloud.open-all"], &["network", "nsg", "list"]) {
                for g in list(&v) {
                    let name = text(&g["name"]);
                    for r in list(&g["securityRules"]).iter().filter(|r| r["access"] == "Allow" && r["direction"] == "Inbound" && !text(&r["protocol"]).eq_ignore_ascii_case("icmp")) {
                        let from: Vec<&str> = several(&r["sourceAddressPrefix"]).into_iter().chain(several(&r["sourceAddressPrefixes"])).collect();
                        if !from.iter().any(|a| everyone(a)) { continue }
                        let ports: Vec<(u32, u32)> = several(&r["destinationPortRange"]).into_iter().chain(several(&r["destinationPortRanges"])).filter(|p| !p.is_empty()).filter_map(range).collect();
                        k.opened(&at(&g["resourceGroup"], "nsg", name), &format!("{name}/{}", text(&r["name"])), &ports, format!("{} → {}", from.join(","), ports.iter().map(|p| format!("{}-{}", p.0, p.1)).collect::<Vec<_>>().join(", ")));
                    }
                }
            }
            if let Some(v) = k.ask(&["cloud.no-subnet-filter"], &["network", "vnet", "list"]) {
                for n in list(&v) { for s in list(&n["subnets"]) {
                    let name = text(&s["name"]);
                    // These may not have one.
                    k.bad("cloud.no-subnet-filter", s["networkSecurityGroup"].is_null() && !["GatewaySubnet", "AzureFirewallSubnet", "AzureFirewallManagementSubnet", "RouteServerSubnet"].contains(&name), &at(&n["resourceGroup"], "vnet", &format!("{}/{name}", text(&n["name"]))), name, |f| f);
                } }
            }
            if let Some(v) = k.ask(&["cloud.flow-log"], &["network", "watcher", "list"]) {
                let mut any = false;
                for w in list(&v) { any |= k.ask(&["cloud.flow-log"], &["network", "watcher", "flow-log", "list", "--location", text(&w["location"])]).is_some_and(|l| list(&l).iter().any(|f| f["enabled"] == true)) }
                k.bad("cloud.flow-log", !any, &whole("network-watcher"), &account, |f| f);
            }
        }),
        Box::new(|| {
            if let Some(v) = k.ask(&["cloud.bucket-open-able", "cloud.bucket-http", "cloud.old-tls", "cloud.public-bucket"], &["storage", "account", "list"]) {
                for s in list(&v) {
                    let name = text(&s["name"]);
                    let place = at(&s["resourceGroup"], "storage", name);
                    k.asset(name, "storage", &place);
                    k.bad("cloud.bucket-open-able", s["allowBlobPublicAccess"] != false, &place, name, |f| f.evidence("allowBlobPublicAccess"));
                    k.bad("cloud.bucket-http", s["enableHttpsTrafficOnly"] == false, &place, name, |f| f.evidence("enableHttpsTrafficOnly = false"));
                    k.bad("cloud.old-tls", matches!(text(&s["minimumTlsVersion"]), "TLS1_0" | "TLS1_1"), &place, name, |f| f.evidence(text(&s["minimumTlsVersion"])));
                    let id = text(&s["id"]);
                    if id.is_empty() { continue }
                    if s["allowBlobPublicAccess"] != false {
                        if let Some(c) = k.ask(&["cloud.public-bucket"], &["storage", "container-rm", "list", "--storage-account", id]) { for c in list(&c) { k.bad("cloud.public-bucket", matches!(text(&c["publicAccess"]), "Blob" | "Container"), &format!("{place}/{}", text(&c["name"])), text(&c["name"]), |f| f) } }
                    }
                    let blob = format!("{id}/blobServices/default");
                    if let Some(d) = k.ask(&["cloud.bucket-log"], &["monitor", "diagnostic-settings", "list", "--resource", &blob]) { let l = if d.is_array() { list(&d) } else { list(&d["value"]) }; k.bad("cloud.bucket-log", l.is_empty(), &place, name, |f| f) }
                    if let Some(p) = k.ask(&["cloud.bucket-version"], &["storage", "account", "blob-service-properties", "show", "--account-name", name, "--resource-group", text(&s["resourceGroup"])]) { k.bad("cloud.bucket-version", p["isVersioningEnabled"] != true && p["deleteRetentionPolicy"]["enabled"] != true, &place, name, |f| f) }
                }
            }
        }),
        Box::new(|| {
            let rules = ["cloud.db-public", "cloud.old-tls", "cloud.db-log", "cloud.unencrypted"];
            if let Some(v) = k.ask(&rules, &["sql", "server", "list"]) {
                for s in list(&v) {
                    let (name, group) = (text(&s["name"]), text(&s["resourceGroup"]));
                    let place = at(&s["resourceGroup"], "sql", name);
                    k.asset(name, "SQL Server", &place);
                    if s["publicNetworkAccess"] == "Enabled" {
                        // A rule from 0.0.0.0 to 0.0.0.0 lets every service of Azure in, other customers' too.
                        if let Some(l) = k.ask(&["cloud.db-public"], &["sql", "server", "firewall-rule", "list", "--server", name, "--resource-group", group]) { for r in list(&l).iter().filter(|r| r["startIpAddress"] == "0.0.0.0") { k.bad("cloud.db-public", true, &place, name, |f| f.evidence(format!("{} ~ {}", text(&r["startIpAddress"]), text(&r["endIpAddress"])))) } }
                    }
                    k.bad("cloud.old-tls", matches!(text(&s["minimalTlsVersion"]), "1.0" | "1.1" | "None"), &place, name, |f| f.evidence(text(&s["minimalTlsVersion"])));
                    if let Some(a) = k.ask(&["cloud.db-log"], &["sql", "server", "audit-policy", "show", "--name", name, "--resource-group", group]) { k.bad("cloud.db-log", a["state"] != "Enabled", &place, name, |f| f) }
                    if let Some(l) = k.ask(&["cloud.unencrypted"], &["sql", "db", "list", "--server", name, "--resource-group", group]) {
                        for d in list(&l).iter().filter(|d| d["name"] != "master") { if let Some(t) = k.ask(&["cloud.unencrypted"], &["sql", "db", "tde", "show", "--server", name, "--resource-group", group, "--database", text(&d["name"])]) { k.bad("cloud.unencrypted", t["state"].as_str().or(t["status"].as_str()) != Some("Enabled"), &format!("{place}/{}", text(&d["name"])), text(&d["name"]), |f| f) } }
                    }
                }
            }
            for kind in ["postgres", "mysql"] {
                let Some(v) = k.ask(&["cloud.db-public", "cloud.no-backup", "cloud.db-tls"], &[kind, "flexible-server", "list"]) else { continue };
                for s in list(&v) {
                    let (name, group) = (text(&s["name"]), text(&s["resourceGroup"]));
                    let place = at(&s["resourceGroup"], kind, name);
                    k.asset(name, kind, &place);
                    if s["network"]["publicNetworkAccess"] == "Enabled" { if let Some(l) = k.ask(&["cloud.db-public"], &[kind, "flexible-server", "firewall-rule", "list", if kind == "mysql" { "--name" } else { "--server-name" }, name, "--resource-group", group]) { for r in list(&l).iter().filter(|r| r["startIpAddress"] == "0.0.0.0") { k.bad("cloud.db-public", true, &place, name, |f| f.evidence(format!("{} ~ {}", text(&r["startIpAddress"]), text(&r["endIpAddress"])))) } } }
                    k.bad("cloud.no-backup", s["backup"]["backupRetentionDays"].as_i64().unwrap_or(0) < 7, &place, name, |f| f.evidence(format!("backupRetentionDays = {}", s["backup"]["backupRetentionDays"])));
                    if let Some(p) = k.ask(&["cloud.db-tls"], &[kind, "flexible-server", "parameter", "show", "--server-name", name, "--resource-group", group, "--name", "require_secure_transport"]) { k.bad("cloud.db-tls", text(&p["value"]).eq_ignore_ascii_case("off"), &place, name, |f| f) }
                }
            }
        }),
        Box::new(|| {
            let vms = k.ask(&["cloud.public-server"], &["vm", "list", "--show-details"]);
            for m in vms.iter().flat_map(|v| list(v)) {
                let name = text(&m["name"]);
                let place = at(&m["resourceGroup"], "vm", name);
                k.asset(name, "server", &place);
                k.bad("cloud.public-server", !text(&m["publicIps"]).is_empty(), &place, name, |f| f.evidence(text(&m["publicIps"])));
            }
            let busy = vms.as_ref().is_some_and(|v| !list(v).is_empty());
            if let Some(v) = k.ask(&["cloud.no-backup"], &["backup", "vault", "list"]) { k.bad("cloud.no-backup", busy && list(&v).is_empty(), &whole("backup"), &account, |f| f.evidence("Recovery Services vault: 0")) }
            if let Some(v) = k.ask(&["cloud.log-retention", "cloud.server-log"], &["monitor", "log-analytics", "workspace", "list"]) {
                k.bad("cloud.server-log", busy && list(&v).is_empty(), &whole("log-analytics"), &account, |f| f);
                for w in list(&v) { if let Some(d) = w["retentionInDays"].as_i64().filter(|d| *d < 365) { k.bad("cloud.log-retention", true, &at(&w["resourceGroup"], "logs", text(&w["name"])), text(&w["name"]), |f| f.param("days", d)) } }
            }
        }),
        Box::new(|| {
            if let Some(v) = k.ask(&["cloud.no-trail"], &["monitor", "diagnostic-settings", "subscription", "list"]) { let l = if v.is_array() { list(&v) } else { list(&v["value"]) }; k.bad("cloud.no-trail", l.is_empty(), &whole("activity-log"), &account, |f| f) }
            if let Some(v) = k.ask(&["cloud.no-alarm"], &["monitor", "activity-log", "alert", "list"]) { k.bad("cloud.no-alarm", !list(&v).iter().any(|a| a["enabled"] != false), &whole("alerts"), &account, |f| f) }
            if let Some(v) = k.ask(&["cloud.no-detector"], &["security", "pricing", "list"]) { let l = if v.is_array() { list(&v) } else { list(&v["value"]) }; k.bad("cloud.no-detector", !l.iter().any(|p| p["pricingTier"] == "Standard"), &whole("defender"), &account, |f| f) }
        }),
        Box::new(|| {
            if let Some(v) = k.ask(&["cloud.key-delete"], &["keyvault", "list"]) {
                for x in list(&v) {
                    let name = text(&x["name"]);
                    // The list leaves the settings out.
                    if let Some(d) = k.ask(&["cloud.key-delete"], &["keyvault", "show", "--name", name]) { k.bad("cloud.key-delete", d["properties"]["enablePurgeProtection"] != true, &at(&x["resourceGroup"], "keyvault", name), name, |f| f) }
                }
            }
            if let Some(v) = k.ask(&["cloud.plain-listener", "cloud.old-tls"], &["webapp", "list"]) {
                for w in list(&v) {
                    let name = text(&w["name"]);
                    let place = at(&w["resourceGroup"], "webapp", name);
                    k.asset(name, "web app", &place);
                    k.bad("cloud.plain-listener", w["httpsOnly"] == false, &place, name, |f| f.evidence("httpsOnly = false"));
                    k.bad("cloud.old-tls", matches!(text(&w["siteConfig"]["minTlsVersion"]), "1.0" | "1.1"), &place, name, |f| f.evidence(text(&w["siteConfig"]["minTlsVersion"])));
                }
            }
            if let Some(v) = k.ask(&["cloud.cluster-public"], &["aks", "list"]) {
                for c in list(&v) {
                    let name = text(&c["name"]);
                    let a = &c["apiServerAccessProfile"];
                    k.asset(name, "Kubernetes", &at(&c["resourceGroup"], "aks", name));
                    k.bad("cloud.cluster-public", a["enablePrivateCluster"] != true && list(&a["authorizedIpRanges"]).is_empty(), &at(&c["resourceGroup"], "aks", name), name, |f| f);
                }
            }
        }),
    ];
    let done = AtomicUsize::new(0);
    k.each(&work, |w| { w(); step(done.fetch_add(1, SeqCst) + 1, work.len()) });
    Ok(())
}

// ── Google Cloud ──

fn gcp(k: &Cloud, project: &str, step: &(dyn Fn(usize, usize) + Sync)) -> Result<()> {
    (k.cli)(&["projects", "describe", project]).map_err(|e| Error::new("refused", crate::util::clip(e.trim(), 300)))?;
    let at = |kind: &str, name: &str| format!("gcp:{project}/{kind}/{name}");
    let last = |v: &Value| text(v).rsplit('/').next().unwrap_or("").to_string();
    type Work<'a> = Box<dyn Fn() + Sync + 'a>;
    let work: Vec<Work> = vec![
        Box::new(|| {
            if let Some(v) = k.ask(&["cloud.admin", "cloud.outside-member", "cloud.direct-policy", "cloud.open-role", "cloud.wide-server-role", "cloud.no-trail"], &["projects", "get-iam-policy", project]) {
                for b in list(&v["bindings"]) {
                    let role = text(&b["role"]);
                    let wide = ["roles/owner", "roles/editor", "roles/iam.securityAdmin", "roles/resourcemanager.projectIamAdmin"].contains(&role);
                    for m in several(&b["members"]) {
                        let (kind, who) = m.split_once(':').unwrap_or(("", m));
                        let place = at("iam", who);
                        k.bad("cloud.open-role", m == "allUsers" || m == "allAuthenticatedUsers", &place, m, |f| f.evidence(role));
                        k.bad("cloud.admin", wide && kind == "user", &place, who, |f| f.evidence(role));
                        // Accounts Google makes for its own services end like this.
                        k.bad("cloud.wide-server-role", wide && kind == "serviceAccount" && (who.ends_with("-compute@developer.gserviceaccount.com") || who.ends_with(".iam.gserviceaccount.com") && !who.contains("@gcp-sa-") || who.ends_with("@appspot.gserviceaccount.com")), &place, who, |f| f.evidence(role));
                        k.bad("cloud.outside-member", kind == "user" && who.ends_with("@gmail.com"), &place, who, |f| f.evidence(role));
                        k.bad("cloud.direct-policy", kind == "user", &place, who, |f| f.evidence(role));
                    }
                }
                let audited = list(&v["auditConfigs"]).iter().any(|a| a["service"] == "allServices" && list(&a["auditLogConfigs"]).iter().any(|l| l["logType"] == "DATA_WRITE"));
                k.bad("cloud.no-trail", !audited, &at("iam", "audit"), project, |mut f| { f.severity = crate::model::Severity::Medium; f.evidence("auditConfigs: DATA_READ, DATA_WRITE") });
            }
            if let Some(v) = k.ask(&["cloud.old-key"], &["iam", "service-accounts", "list"]) {
                let l: Vec<&str> = list(&v).iter().map(|a| text(&a["email"])).filter(|e| !e.is_empty()).collect();
                k.each(&l, |e| {
                    let Some(keys) = k.ask(&["cloud.old-key"], &["iam", "service-accounts", "keys", "list", "--iam-account", e, "--managed-by", "user"]) else { return };
                    for x in list(&keys).iter().filter(|x| x["disabled"] != true) { if let Some(d) = age(text(&x["validAfterTime"])).filter(|d| *d > 90) { k.bad("cloud.old-key", true, &at("iam", e), e, |f| f.param("days", d).param("key", last(&x["name"]))) } }
                });
            }
            if let Some(v) = k.ask(&["cloud.wildcard-policy"], &["iam", "roles", "list"]) { for r in list(&v) { if let Some(d) = k.ask(&["cloud.wildcard-policy"], &["iam", "roles", "describe", &last(&r["name"])]) { k.bad("cloud.wildcard-policy", several(&d["includedPermissions"]).iter().any(|p| *p == "resourcemanager.projects.setIamPolicy"), &at("role", &last(&r["name"])), &last(&r["name"]), |f| f.evidence("resourcemanager.projects.setIamPolicy")) } } }
        }),
        Box::new(|| {
            if let Some(v) = k.ask(&["cloud.open-port", "cloud.open-all"], &["compute", "firewall-rules", "list"]) {
                for r in list(&v).iter().filter(|r| r["direction"] == "INGRESS" && r["disabled"] != true && several(&r["sourceRanges"]).iter().any(|a| everyone(a))) {
                    let name = text(&r["name"]);
                    let ports: Vec<(u32, u32)> = list(&r["allowed"]).iter().filter(|a| a["IPProtocol"] != "icmp").flat_map(|a| { let p = several(&a["ports"]); if p.is_empty() { vec![(0, 65535)] } else { p.into_iter().filter_map(range).collect() } }).collect();
                    k.opened(&at("firewall", name), name, &ports, ports.iter().map(|p| format!("0.0.0.0/0 → {}-{}", p.0, p.1)).collect::<Vec<_>>().join("\n"));
                }
            }
            if let Some(v) = k.ask(&["cloud.default-network"], &["compute", "networks", "list"]) { for n in list(&v) { k.bad("cloud.default-network", n["name"] == "default", &at("network", text(&n["name"])), text(&n["name"]), |f| f) } }
            if let Some(v) = k.ask(&["cloud.flow-log"], &["compute", "networks", "subnets", "list"]) {
                for s in list(&v).iter().filter(|s| s["purpose"].is_null() || s["purpose"] == "PRIVATE") { let name = format!("{}/{}", last(&s["region"]), text(&s["name"])); k.bad("cloud.flow-log", s["enableFlowLogs"] != true && s["logConfig"]["enable"] != true && last(&s["network"]) != "default", &at("subnet", &name), &name, |f| f) }
            }
        }),
        Box::new(|| {
            let v = k.ask(&["cloud.public-server", "cloud.wide-server-role"], &["compute", "instances", "list"]);
            for i in v.iter().flat_map(|v| list(v)) {
                let name = text(&i["name"]);
                let place = at("vm", name);
                k.asset(name, "server", &place);
                let ip = list(&i["networkInterfaces"]).iter().flat_map(|n| list(&n["accessConfigs"])).map(|a| text(&a["natIP"])).find(|a| !a.is_empty());
                k.bad("cloud.public-server", ip.is_some(), &place, name, |f| f.evidence(ip.unwrap_or("")));
                k.bad("cloud.wide-server-role", list(&i["serviceAccounts"]).iter().any(|a| text(&a["email"]).ends_with("-compute@developer.gserviceaccount.com") && several(&a["scopes"]).iter().any(|s| s.ends_with("/cloud-platform"))), &place, name, |f| f.evidence("cloud-platform"));
            }
            let busy = v.as_ref().is_some_and(|v| !list(v).is_empty());
            if let Some(s) = k.ask(&["cloud.no-backup"], &["compute", "resource-policies", "list"]) { k.bad("cloud.no-backup", busy && !list(&s).iter().any(|p| !p["snapshotSchedulePolicy"].is_null()), &at("compute", "snapshots"), project, |f| f.evidence("snapshotSchedulePolicy: 0")) }
        }),
        Box::new(|| {
            let Some(v) = k.ask(&["cloud.bucket-open-able", "cloud.bucket-log", "cloud.bucket-version", "cloud.public-bucket"], &["storage", "buckets", "list"]) else { return };
            k.each(list(&v), |b| {
                let name = text(&b["name"]);
                let place = at("storage", name);
                k.asset(name, "bucket", &place);
                let shut = b["public_access_prevention"] == "enforced";
                k.bad("cloud.bucket-open-able", !shut, &place, name, |f| f.evidence("public_access_prevention"));
                k.bad("cloud.bucket-log", b["logging_config"].is_null(), &place, name, |f| f);
                k.bad("cloud.bucket-version", b["versioning_enabled"] != true && b["soft_delete_policy"]["retentionDurationSeconds"].as_str().and_then(|s| s.parse::<i64>().ok()).unwrap_or(0) == 0, &place, name, |f| f);
                if !shut { if let Some(p) = k.ask(&["cloud.public-bucket"], &["storage", "buckets", "get-iam-policy", &format!("gs://{name}")]) { k.bad("cloud.public-bucket", list(&p["bindings"]).iter().any(|b| several(&b["members"]).iter().any(|m| m.starts_with("all"))), &place, name, |f| f.evidence("allUsers")) } }
            });
        }),
        Box::new(|| {
            let Some(v) = k.ask(&["cloud.db-public", "cloud.db-tls", "cloud.no-backup", "cloud.db-log"], &["sql", "instances", "list"]) else { return };
            for d in list(&v) {
                let name = text(&d["name"]);
                let (place, s) = (at("sql", name), &d["settings"]);
                k.asset(name, text(&d["databaseVersion"]), &place);
                let ip = &s["ipConfiguration"];
                k.bad("cloud.db-public", ip["ipv4Enabled"] == true && list(&ip["authorizedNetworks"]).iter().any(|n| everyone(text(&n["value"]))), &place, name, |f| f);
                k.bad("cloud.db-tls", ip["ipv4Enabled"] == true && ip["requireSsl"] != true && !matches!(text(&ip["sslMode"]), "ENCRYPTED_ONLY" | "TRUSTED_CLIENT_CERTIFICATE_REQUIRED"), &place, name, |f| f.evidence(text(&ip["sslMode"])));
                k.bad("cloud.no-backup", s["backupConfiguration"]["enabled"] != true, &place, name, |f| f);
                k.bad("cloud.db-log", !list(&s["databaseFlags"]).iter().any(|f| ["log_connections", "log_statement", "general_log", "cloudsql.enable_pgaudit", "cloudsql_mysql_audit", "slow_query_log"].contains(&text(&f["name"])) && !["off", "none"].contains(&text(&f["value"]))), &place, name, |f| f);
            }
        }),
        Box::new(|| {
            if let Some(v) = k.ask(&["cloud.log-retention"], &["logging", "buckets", "list"]) {
                for b in list(&v) { let name = last(&b["name"]); if let Some(d) = b["retentionDays"].as_i64().filter(|d| *d < 365) { k.bad("cloud.log-retention", true, &at("logs", &name), &name, |f| f.param("days", d)) } }
            }
            if let Some(v) = k.ask(&["cloud.no-alarm"], &["monitoring", "policies", "list"]) { k.bad("cloud.no-alarm", !list(&v).iter().any(|p| p["enabled"] != false), &at("monitoring", "policies"), project, |f| f) }
            if let Some(v) = k.ask(&["cloud.no-detector"], &["services", "list", "--enabled"]) { k.bad("cloud.no-detector", !list(&v).iter().any(|s| text(&s["config"]["name"]) == "securitycenter.googleapis.com" || text(&s["name"]).ends_with("/securitycenter.googleapis.com")), &at("services", "securitycenter"), project, |f| f) }
        }),
        Box::new(|| {
            if let Some(v) = k.ask(&["cloud.cluster-public"], &["container", "clusters", "list"]) {
                for c in list(&v) { let name = text(&c["name"]); k.asset(name, "Kubernetes", &at("gke", name)); k.bad("cloud.cluster-public", c["privateClusterConfig"]["enablePrivateEndpoint"] != true && c["masterAuthorizedNetworksConfig"]["enabled"] != true && c["controlPlaneEndpointsConfig"]["ipEndpointsConfig"]["authorizedNetworksConfig"]["enabled"] != true, &at("gke", name), name, |f| f) }
            }
            if let Some(v) = k.ask(&["cloud.old-tls", "cloud.plain-listener"], &["compute", "target-http-proxies", "list"]) {
                for p in list(&v) {
                    let map = last(&p["urlMap"]);
                    let on = k.ask(&["cloud.plain-listener"], &["compute", "url-maps", "describe", &map, "--global"]).is_some_and(|m| m["defaultUrlRedirect"]["httpsRedirect"] != true);
                    k.bad("cloud.plain-listener", on, &at("load-balancer", text(&p["name"])), text(&p["name"]), |f| f);
                }
            }
            if let Some(v) = k.ask(&["cloud.old-tls"], &["compute", "ssl-policies", "list"]) { for p in list(&v) { k.bad("cloud.old-tls", matches!(text(&p["minTlsVersion"]), "TLS_1_0" | "TLS_1_1"), &at("ssl-policy", text(&p["name"])), text(&p["name"]), |f| f.evidence(text(&p["minTlsVersion"]))) } }
        }),
    ];
    let done = AtomicUsize::new(0);
    k.each(&work, |w| { w(); step(done.fetch_add(1, SeqCst) + 1, work.len()) });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Runs one provider against answers written here: rules found, and commands that were sent.
    fn play(work: impl Fn(&Cloud), answers: &(dyn Fn(&str) -> Option<Value> + Sync)) -> (BTreeSet<String>, Vec<String>, Seen) {
        let sent = Mutex::new(Vec::new());
        let cli = |a: &[&str]| { let c = a.join(" "); sent.lock().unwrap().push(c.clone()); answers(&c).ok_or_else(|| "AccessDenied".to_string()) };
        let never = || false;
        let k = Cloud::new(&cli, &never);
        work(&k);
        let s = k.seen.into_inner().unwrap();
        (s.found.iter().map(|f| format!("{}@{}", f.rule.trim_start_matches("cloud."), f.location.rsplit('/').next().unwrap())).collect(), sent.into_inner().unwrap(), s)
    }
    fn only_reads(sent: &[String]) {
        for c in sent {
            let verb = c.split(" --").next().unwrap();
            assert!(["get-", "list", "describe", "show", "generate-credential-report", "rest", "audit-policy"].iter().any(|v| verb.contains(v)), "{c}");
            for w in ["create", "delete", "update", "set-", "put-", "add", "remove", "start", "stop"] { assert!(!verb.contains(w), "{c}") }
        }
    }
    fn has(found: &BTreeSet<String>, l: &[&str]) {
        for f in l { assert!(found.contains(*f), "{f} is missing in {found:#?}") }
    }

    #[test]
    fn addresses() {
        assert_eq!(valid("aws").unwrap(), ("aws", String::new()));
        assert_eq!(valid("azure:My sub").unwrap(), ("azure", "My sub".into()));
        assert_eq!(valid("GCP:shop-1").unwrap(), ("gcp", "shop-1".into()));
        for a in ["", "gcp", "aws:-x", "aws:a&b", "aws:a\"b", "ibm:x"] { assert!(valid(a).is_err(), "{a}") }
    }
    #[test]
    fn a_careless_aws_account() {
        use base64::Engine;
        let old = "2020-01-01T00:00:00+00:00";
        let csv = format!("user,user_creation_time,password_enabled,password_last_used,mfa_active,access_key_1_active,access_key_1_last_rotated,access_key_1_last_used_date\n<root_account>,{old},not_supported,{},false,false,N/A,N/A\nkim,{old},true,{old},false,true,{old},{old}\nlee,{old},true,{},true,false,N/A,N/A", chrono::Utc::now().to_rfc3339(), chrono::Utc::now().to_rfc3339());
        let csv = base64::engine::general_purpose::STANDARD.encode(csv);
        let all = json!({ "Statement": [{ "Effect": "Allow", "Action": "*", "Resource": "*" }] });
        let answers = |c: &str| -> Option<Value> {
            Some(match c.split(" --").next().unwrap() {
                "sts get-caller-identity" => json!({ "Account": "123" }),
                "ec2 describe-regions" => json!({ "Regions": [{ "RegionName": "r1" }] }),
                "iam get-account-summary" => json!({ "SummaryMap": { "AccountAccessKeysPresent": 1, "AccountMFAEnabled": 0 } }),
                "iam get-account-password-policy" => return None,
                "iam generate-credential-report" => json!({ "State": "COMPLETE" }),
                "iam get-credential-report" => json!({ "Content": csv }),
                "iam get-account-authorization-details" => json!({ "UserDetailList": [{ "UserName": "kim", "AttachedManagedPolicies": [{ "PolicyArn": "arn:aws:iam::aws:policy/AdministratorAccess" }] }, { "UserName": "lee", "GroupList": ["dev"] }], "GroupDetailList": [{ "GroupName": "dev" }],
                    "RoleDetailList": [{ "RoleName": "any", "AssumeRolePolicyDocument": { "Statement": { "Effect": "Allow", "Principal": { "AWS": "*" } } } }, { "RoleName": "ec2", "AssumeRolePolicyDocument": { "Statement": [{ "Effect": "Allow", "Principal": { "Service": "ec2.amazonaws.com" } }] }, "RolePolicyList": [{ "PolicyDocument": all }] }],
                    "Policies": [{ "PolicyName": "full", "PolicyVersionList": [{ "IsDefaultVersion": true, "Document": all }] }] }),
                "cloudtrail describe-trails" => json!({ "trailList": [{ "Name": "t", "TrailARN": "a", "HomeRegion": "r1", "IsMultiRegionTrail": true, "LogFileValidationEnabled": false }] }),
                "cloudtrail get-trail-status" => json!({ "IsLogging": false }),
                "s3control get-public-access-block" => Value::Null,
                "s3api list-buckets" => json!({ "Buckets": [{ "Name": "pics" }] }),
                "s3api get-public-access-block" => Value::Null,
                "s3api get-bucket-policy-status" => json!({ "PolicyStatus": { "IsPublic": true } }),
                "s3api get-bucket-policy" => json!({ "Policy": "{\"Statement\":[{\"Effect\":\"Deny\",\"Principal\":\"*\",\"Condition\":{\"Bool\":{\"aws:SecureTransport\":\"false\"}}}]}" }),
                "ec2 describe-instances" => json!({ "Reservations": [{ "Instances": [{ "InstanceId": "i-1", "VpcId": "vpc-1", "PublicIpAddress": "1.2.3.4", "MetadataOptions": { "HttpTokens": "optional", "HttpEndpoint": "enabled" } }] }] }),
                "ec2 describe-security-groups" => json!({ "SecurityGroups": [{ "GroupId": "sg-1", "IpPermissions": [{ "IpProtocol": "tcp", "FromPort": 22, "ToPort": 22, "IpRanges": [{ "CidrIp": "0.0.0.0/0" }] }] }, { "GroupId": "sg-2", "IpPermissions": [{ "IpProtocol": "tcp", "FromPort": 443, "ToPort": 443, "IpRanges": [{ "CidrIp": "0.0.0.0/0" }] }] }, { "GroupId": "sg-3", "IpPermissions": [{ "IpProtocol": "-1", "Ipv6Ranges": [{ "CidrIpv6": "::/0" }] }] }] }),
                "ec2 describe-vpcs" => json!({ "Vpcs": [{ "VpcId": "vpc-1", "IsDefault": true }] }),
                "ec2 describe-volumes" => json!({ "Volumes": [{ "VolumeId": "vol-1" }] }),
                "ec2 describe-snapshots" => json!({ "Snapshots": [{ "SnapshotId": "snap-1" }] }),
                "rds describe-db-instances" => json!({ "DBInstances": [{ "DBInstanceIdentifier": "db1", "PubliclyAccessible": true, "StorageEncrypted": false, "BackupRetentionPeriod": 1 }] }),
                "logs describe-log-groups" => json!({ "logGroups": [{ "logGroupName": "g", "retentionInDays": 30 }, { "logGroupName": "ever" }] }),
                "elbv2 describe-load-balancers" => json!({ "LoadBalancers": [{ "LoadBalancerArn": "x", "LoadBalancerName": "web", "Type": "application", "Scheme": "internet-facing" }] }),
                "elbv2 describe-listeners" => json!({ "Listeners": [{ "Protocol": "HTTP", "Port": 80, "DefaultActions": [{ "Type": "forward" }] }, { "Protocol": "HTTPS", "SslPolicy": "ELBSecurityPolicy-2016-08" }] }),
                "kms list-keys" => json!({ "Keys": [{ "KeyId": "k1" }] }),
                "kms describe-key" => json!({ "KeyMetadata": { "KeyManager": "CUSTOMER", "KeyState": "Enabled", "KeySpec": "SYMMETRIC_DEFAULT", "Origin": "AWS_KMS" } }),
                "eks list-clusters" => json!({ "clusters": ["c1"] }),
                "eks describe-cluster" => json!({ "cluster": { "resourcesVpcConfig": { "endpointPublicAccess": true, "publicAccessCidrs": ["0.0.0.0/0"] } } }),
                _ => json!({}),
            })
        };
        let (found, sent, seen) = play(|k| aws(k, "", &|_, _| {}).unwrap(), &answers);
        has(&found, &["root-key@root", "root-use@root", "no-mfa@root", "no-mfa@kim", "old-key@kim", "unused-account@kim", "admin@kim", "direct-policy@kim", "open-role@any", "wide-server-role@ec2", "wildcard-policy@full", "no-trail@cloudtrail", "trail-check@t", "public-bucket@pics", "bucket-open-able@pics", "bucket-log@pics", "bucket-version@pics",
            "public-server@i-1", "metadata-v1@i-1", "open-port@sg-1", "open-all@sg-3", "default-network@vpc-1", "flow-log@vpc-1", "unencrypted@vol-1", "public-snapshot@snap-1", "db-public@db1", "unencrypted@db1", "db-log@db1", "no-backup@db1", "log-retention@g", "no-backup@backup", "no-detector@guardduty", "plain-listener@web", "old-tls@web", "key-rotation@k1", "cluster-public@c1", "no-alarm@alarms"]);
        for f in ["bucket-http@pics", "admin@lee", "no-mfa@lee", "open-port@sg-2", "log-retention@ever", "unused-account@lee"] { assert!(!found.contains(f), "{f}") }
        assert!(seen.unknown.contains("cloud.password-policy") && seen.failed.contains_key("iam get-account-password-policy"));
        only_reads(&sent);
    }
    #[test]
    fn a_careless_azure_subscription() {
        let answers = |c: &str| -> Option<Value> {
            Some(match c.split(" --").next().unwrap() {
                "account show" => json!({ "id": "s1" }),
                "rest" => json!({ "value": [{ "userPrincipalName": "kim", "isMfaRegistered": false, "isAdmin": true }, { "userPrincipalName": "lee", "isMfaRegistered": true }] }),
                "role assignment list" => json!([{ "principalName": "kim", "principalType": "User", "roleDefinitionName": "Owner", "scope": "/subscriptions/s1" }, { "principalName": "x#EXT#@a", "principalType": "Group", "roleDefinitionName": "Reader", "scope": "/subscriptions/s1/resourceGroups/g" }]),
                "role definition list" => json!([{ "roleName": "all", "permissions": [{ "actions": ["*"] }] }]),
                "network nsg list" => json!([{ "name": "n1", "resourceGroup": "g", "securityRules": [{ "name": "rdp", "access": "Allow", "direction": "Inbound", "protocol": "Tcp", "sourceAddressPrefix": "*", "destinationPortRange": "3389" }] }, { "name": "n2", "securityRules": [{ "name": "all", "access": "Allow", "direction": "Inbound", "protocol": "*", "sourceAddressPrefix": "Internet", "destinationPortRange": "*" }] }, { "name": "n3", "securityRules": [{ "access": "Deny", "direction": "Inbound", "sourceAddressPrefix": "*", "destinationPortRange": "22" }] }]),
                "network vnet list" => json!([{ "name": "v", "subnets": [{ "name": "a" }, { "name": "GatewaySubnet" }] }]),
                "network watcher list" => json!([{ "location": "kc" }]),
                "storage account list" => json!([{ "name": "st", "id": "/st", "resourceGroup": "g", "allowBlobPublicAccess": true, "enableHttpsTrafficOnly": false, "minimumTlsVersion": "TLS1_0" }]),
                "storage container-rm list" => json!([{ "name": "open", "publicAccess": "Blob" }, { "name": "shut", "publicAccess": "None" }]),
                "sql server list" => json!([{ "name": "sq", "resourceGroup": "g", "publicNetworkAccess": "Enabled", "minimalTlsVersion": "1.0" }]),
                "sql server firewall-rule list" => json!([{ "startIpAddress": "0.0.0.0", "endIpAddress": "255.255.255.255" }]),
                "sql server audit-policy show" => json!({ "state": "Disabled" }),
                "sql db list" => json!([{ "name": "master" }, { "name": "shop" }]),
                "sql db tde show" => json!({ "state": "Disabled" }),
                "postgres flexible-server list" => json!([{ "name": "pg", "network": { "publicNetworkAccess": "Disabled" }, "backup": { "backupRetentionDays": 3 } }]),
                "postgres flexible-server parameter show" => json!({ "value": "off" }),
                "vm list" => json!([{ "name": "m1", "publicIps": "1.2.3.4" }]),
                "keyvault list" => json!([{ "name": "kv" }]),
                "webapp list" => json!([{ "name": "w", "httpsOnly": false }]),
                "aks list" => json!([{ "name": "ak" }]),
                "security pricing list" => json!({ "value": [{ "pricingTier": "Free" }] }),
                "monitor log-analytics workspace list" => json!([{ "name": "la", "retentionInDays": 30 }]),
                _ => json!([]),
            })
        };
        let (found, sent, _) = play(|k| azure(k, "", &|_, _| {}).unwrap(), &answers);
        has(&found, &["no-mfa@kim", "admin@kim", "direct-policy@kim", "outside-member@x#EXT#@a", "wildcard-policy@all", "open-port@n1", "open-all@n2", "no-subnet-filter@a", "flow-log@network-watcher", "bucket-open-able@st", "bucket-http@st", "old-tls@st", "public-bucket@open", "bucket-log@st", "bucket-version@st", "db-public@sq", "old-tls@sq", "db-log@sq", "unencrypted@shop", "no-backup@pg", "db-tls@pg", "public-server@m1", "no-backup@backup", "key-delete@kv", "plain-listener@w", "cluster-public@ak", "no-detector@defender", "no-trail@activity-log", "no-alarm@alerts", "log-retention@la"]);
        assert!(!found.iter().any(|f| f.contains("@n3") || f.contains("GatewaySubnet") || f.contains("@shut") || f.contains("@lee")));
        only_reads(&sent);
    }
    #[test]
    fn a_careless_google_project() {
        let answers = |c: &str| -> Option<Value> {
            Some(match c.split(" --").next().unwrap() {
                "projects describe shop" => json!({}),
                "projects get-iam-policy shop" => json!({ "bindings": [{ "role": "roles/owner", "members": ["user:kim@gmail.com", "serviceAccount:a@shop.iam.gserviceaccount.com", "allUsers"] }, { "role": "roles/viewer", "members": ["group:team@x.com"] }] }),
                "iam service-accounts list" => json!([{ "email": "a@shop" }]),
                "iam service-accounts keys list" => json!([{ "name": "x/keys/1", "validAfterTime": "2020-01-01T00:00:00Z" }]),
                "compute firewall-rules list" => json!([{ "name": "ssh", "direction": "INGRESS", "sourceRanges": ["0.0.0.0/0"], "allowed": [{ "IPProtocol": "tcp", "ports": ["22", "8000-8100"] }] }, { "name": "web", "direction": "INGRESS", "sourceRanges": ["0.0.0.0/0"], "allowed": [{ "IPProtocol": "tcp", "ports": ["443"] }] }, { "name": "icmp", "direction": "INGRESS", "sourceRanges": ["0.0.0.0/0"], "allowed": [{ "IPProtocol": "icmp" }] }]),
                "compute networks list" => json!([{ "name": "default" }, { "name": "own" }]),
                "compute networks subnets list" => json!([{ "name": "s", "region": "x/kr", "network": "x/own" }]),
                "compute instances list" => json!([{ "name": "m", "networkInterfaces": [{ "accessConfigs": [{ "natIP": "1.1.1.1" }] }], "serviceAccounts": [{ "email": "1-compute@developer.gserviceaccount.com", "scopes": ["https://www.googleapis.com/auth/cloud-platform"] }] }]),
                "storage buckets list" => json!([{ "name": "b" }]),
                "storage buckets get-iam-policy gs://b" => json!({ "bindings": [{ "members": ["allUsers"] }] }),
                "sql instances list" => json!([{ "name": "q", "settings": { "ipConfiguration": { "ipv4Enabled": true, "authorizedNetworks": [{ "value": "0.0.0.0/0" }] } } }]),
                "logging buckets list" => json!([{ "name": "x/_Default", "retentionDays": 30 }]),
                "container clusters list" => json!([{ "name": "g" }]),
                "compute target-http-proxies list" => json!([{ "name": "p", "urlMap": "x/m" }]),
                "compute url-maps describe m" => json!({}),
                "compute ssl-policies list" => json!([{ "name": "o", "minTlsVersion": "TLS_1_0" }]),
                _ => json!([]),
            })
        };
        let (found, sent, _) = play(|k| gcp(k, "shop", &|_, _| {}).unwrap(), &answers);
        has(&found, &["admin@kim@gmail.com", "outside-member@kim@gmail.com", "wide-server-role@a@shop.iam.gserviceaccount.com", "open-role@allUsers", "no-trail@audit", "old-key@a@shop", "open-port@ssh", "default-network@default", "flow-log@s", "public-server@m", "wide-server-role@m", "bucket-open-able@b", "public-bucket@b", "bucket-log@b", "db-public@q", "db-tls@q", "no-backup@q", "db-log@q", "log-retention@_Default", "no-alarm@policies", "no-detector@securitycenter", "cluster-public@g", "plain-listener@p", "old-tls@o", "no-backup@snapshots"]);
        assert!(!found.iter().any(|f| f.ends_with("@web") || f.ends_with("@icmp") || f.ends_with("@own")));
        only_reads(&sent);
    }
    #[test]
    fn every_cloud_rule_is_used() {
        let me = include_str!("cloud.rs");
        for r in crate::catalog::all().order.iter().filter(|r| r.starts_with("cloud.")) { assert!(me.contains(&format!("\"{r}\"")), "{r}") }
    }
}
