//! A project folder: vulnerable libraries (lock files), secrets left behind, dangerous code and settings.
use super::Job;
use crate::catalog::{self, Pattern};
use crate::error::Result;
use crate::model::Finding;
use crate::util::{clip, mask};
use crate::vulndb::Package;
use regex::Regex;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const LARGEST: u64 = 2 << 20;
/// Folders with other people's code or build output.
const SKIP: &[&str] = &["node_modules", "bower_components", "vendor", "target", "dist", "build", "out", "bin", "obj", ".git", ".svn", ".hg", ".venv", "venv", "__pycache__", ".tox", ".gradle", ".next", ".nuxt", "Pods", "third_party", "site-packages", ".terraform", "coverage", ".idea", ".vs"];

/// The kind of a file, as the rules name it.
pub fn kind(path: &Path) -> &'static str {
    let name = path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    if name == "dockerfile" || name.starts_with("dockerfile.") || name.ends_with(".dockerfile") || name == "containerfile" { return "docker" }
    if name == ".htaccess" { return "conf" }
    match name.rsplit_once('.').map(|x| x.1).unwrap_or("") {
        "py" | "pyw" => "py",
        "js" | "jsx" | "ts" | "tsx" | "mjs" | "cjs" | "mts" | "cts" | "vue" | "svelte" => "js",
        "java" | "jsp" => "java",
        "kt" | "kts" => "kt",
        "php" | "phtml" => "php",
        "rb" | "erb" => "rb",
        "go" => "go",
        "cs" | "cshtml" | "razor" => "cs",
        "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" | "hh" | "ino" => "c",
        "rs" => "rs",
        "sh" | "bash" | "zsh" | "ps1" | "psm1" => "sh",
        "yml" | "yaml" => "yaml",
        "tf" | "tfvars" => "tf",
        "json" => "json",
        "xml" | "config" => "xml",
        "conf" => "conf",
        _ => "",
    }
}

/// The name people know a kind by.
fn language(kind: &str) -> &str {
    match kind {
        "py" => "Python", "js" => "JavaScript · TypeScript", "java" => "Java", "kt" => "Kotlin", "php" => "PHP", "rb" => "Ruby", "go" => "Go", "cs" => "C#", "c" => "C · C++", "rs" => "Rust",
        "sh" => "Shell · PowerShell", "docker" => "Dockerfile", "yaml" => "YAML", "tf" => "Terraform", "json" => "JSON", "xml" => "XML", "conf" => "Server configuration", other => other,
    }
}

pub fn scan(job: &Job) -> Result<()> {
    let root = PathBuf::from(&job.target.address);
    job.step("files", 0, 0);
    let own: Vec<String> = job.target.text("exclude").split([',', '\n']).map(|s| s.trim().replace('\\', "/")).filter(|s| !s.is_empty()).collect();
    let mut walk = ignore::WalkBuilder::new(&root);
    let deep = job.target.flag("ignored", false);
    walk.hidden(false).git_ignore(!deep).git_global(false).git_exclude(!deep).parents(false).require_git(false).follow_links(false);
    let base = root.clone();
    walk.filter_entry(move |e| {
        let name = e.file_name().to_string_lossy();
        if e.depth() > 0 && e.file_type().is_some_and(|t| t.is_dir()) && SKIP.contains(&name.as_ref()) { return false }
        let rel = e.path().strip_prefix(&base).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
        rel.is_empty() || !own.iter().any(|x| rel == *x || rel.starts_with(&format!("{}/", x.trim_end_matches('/'))) || (x.starts_with("*.") && rel.ends_with(&x[1..])))
    });
    let mut files = Vec::new();
    let read_by_ai: Mutex<Vec<(String, String)>> = Mutex::default();
    let ai = job.target.flag("aiReview", false);
    for e in walk.build().flatten() {
        job.check()?;
        if e.file_type().is_some_and(|t| t.is_file()) {
            if e.metadata().is_ok_and(|m| m.len() > LARGEST) && !lock_file(e.path()) { continue }
            files.push(e.into_path());
        }
    }
    let total = files.len();
    let (libraries, secrets, code) = (job.target.flag("libraries", true), job.target.flag("secrets", true), job.target.flag("code", true));
    let packages = Mutex::new(BTreeSet::new());
    let kinds: Mutex<HashMap<&str, usize>> = Mutex::default();
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(16);
    job.pool(cores, files, |n, path| {
        if n % 50 == 0 { job.step("files", n, total) }
        let bytes = std::fs::read(&path).ok()?;
        // A zero byte near the start: not text.
        if bytes.iter().take(4096).any(|b| *b == 0) { return None }
        let text = String::from_utf8_lossy(&bytes);
        let rel = path.strip_prefix(&root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
        if libraries && lock_file(&path) {
            let l = libraries_of(&path, &rel, &text);
            packages.lock().unwrap_or_else(|p| p.into_inner()).extend(l);
        }
        let k = kind(&path);
        if !k.is_empty() { *kinds.lock().unwrap_or_else(|p| p.into_inner()).entry(k).or_default() += 1 }
        if secrets && !lock_file(&path) { job.add_all(secrets_in(&rel, &text)) }
        if ai && matches!(k, "py" | "js" | "java" | "kt" | "php" | "rb" | "go" | "cs" | "c" | "rs") && text.len() < 60_000 { read_by_ai.lock().unwrap_or_else(|p| p.into_inner()).push((rel.clone(), text.to_string())) }
        if code && !k.is_empty() { job.add_all(code_in(&rel, k, &text)) }
        Some(())
    });
    job.check()?;
    let kinds = kinds.into_inner().unwrap_or_default();
    if code { catalog::all().patterns.iter().filter(|p| p.kinds.iter().any(|k| kinds.contains_key(k.as_str()))).for_each(|p| job.looked(&p.id)) }
    if secrets { catalog::all().secrets.iter().for_each(|p| job.looked(&p.id)) }
    for (k, n) in kinds {
        job.asset("language", language(k), "", n.to_string(), "");
    }
    // A manifest beside a lock file says nothing more.
    let list: Vec<Package> = packages.into_inner().unwrap_or_default().into_iter().collect();
    for p in &list {
        job.asset("library", &p.name, &p.version, &p.file, &p.ecosystem);
    }
    if libraries {
        if list.is_empty() { job.note("no-libraries", "") }
        job.look_up_packages(&list, "vuln.package")?;
    }
    if ai {
        let mut files = read_by_ai.into_inner().unwrap_or_default();
        // The files where input comes in or rights are decided first.
        let weight = |f: &(String, String)| { let t = f.0.to_lowercase() + &f.1; ["auth", "login", "admin", "request", "upload", "query", "password", "token", "session", "crypt"].iter().filter(|w| t.contains(**w)).count() };
        files.sort_by_cached_key(|f| (std::cmp::Reverse(weight(f)), f.0.clone()));
        let most = job.target.number("aiFiles", 20, 1, 500) as usize;
        if files.len() > most { job.note("ai-files-left", files.len() - most) }
        files.truncate(most);
        crate::ai::review(job, &files)?;
    }
    Ok(())
}

// ── libraries ──

fn lock_file(path: &Path) -> bool {
    let n = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    matches!(n.as_str(), "Cargo.lock" | "package-lock.json" | "npm-shrinkwrap.json" | "yarn.lock" | "pnpm-lock.yaml" | "poetry.lock" | "uv.lock" | "Pipfile.lock" | "go.mod" | "Gemfile.lock" | "composer.lock" | "pom.xml" | "gradle.lockfile" | "packages.lock.json" | "packages.config") || (n.starts_with("requirements") && n.ends_with(".txt")) || n.ends_with(".csproj")
}

fn re(cell: &'static OnceLock<Regex>, text: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(text).expect("a fixed pattern"))
}

pub fn libraries_of(path: &Path, rel: &str, text: &str) -> Vec<Package> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let mut out: Vec<Package> = Vec::new();
    let mut add = |eco: &str, n: &str, v: &str| {
        let v = v.trim();
        if !n.is_empty() && !v.is_empty() { out.push(Package { ecosystem: eco.into(), name: n.trim().into(), version: v.into(), file: rel.into() }) }
    };
    let json = || serde_json::from_str::<Value>(text).unwrap_or_default();
    match name.as_str() {
        "Cargo.lock" | "poetry.lock" | "uv.lock" => {
            let t: toml::Value = toml::from_str(text).unwrap_or(toml::Value::Boolean(false));
            for p in t.get("package").and_then(|p| p.as_array()).into_iter().flatten() {
                let s = |k: &str| p.get(k).and_then(|v| v.as_str()).unwrap_or("");
                // Without a source it is part of the project itself.
                if name == "Cargo.lock" && !s("source").starts_with("registry") { continue }
                add(if name == "Cargo.lock" { "crates.io" } else { "PyPI" }, s("name"), s("version"));
            }
        }
        "package-lock.json" | "npm-shrinkwrap.json" => {
            let v = json();
            if let Some(all) = v["packages"].as_object() {
                for (at, p) in all {
                    let Some((_, n)) = at.rsplit_once("node_modules/") else { continue };
                    if p["link"] == true { continue }
                    add("npm", p["name"].as_str().unwrap_or(n), p["version"].as_str().unwrap_or(""));
                }
            } else {
                fn deep(v: &Value, add: &mut dyn FnMut(&str, &str, &str)) {
                    for (n, p) in v["dependencies"].as_object().into_iter().flatten() {
                        add("npm", n, p["version"].as_str().unwrap_or(""));
                        deep(p, add);
                    }
                }
                deep(&v, &mut add);
            }
        }
        "yarn.lock" => {
            static HEAD: OnceLock<Regex> = OnceLock::new();
            static VERSION: OnceLock<Regex> = OnceLock::new();
            let head = re(&HEAD, r#"^"?((?:@[^@/"\s]+/)?[^@"\s]+)@(?:npm:(@?[^@"\s]+)@)?"#);
            let version = re(&VERSION, r#"^\s+version:?\s+"?([^"\s]+)"#);
            let mut current = String::new();
            for line in text.lines() {
                if !line.starts_with([' ', '#']) && line.ends_with(':') {
                    current = head.captures(line).filter(|_| !line.contains("@workspace:")).map(|c| c.get(2).unwrap_or(c.get(1).unwrap()).as_str().to_string()).unwrap_or_default();
                } else if let Some(c) = version.captures(line) {
                    add("npm", &current, &c[1]);
                    current.clear();
                }
            }
        }
        "pnpm-lock.yaml" => {
            static P: OnceLock<Regex> = OnceLock::new();
            let p = re(&P, r#"^  ['"]?/?((?:@[^@/'"\s]+/)?[^@/'"\s(]+)[@/](\d[^:('"\s_]*)[^:]*['"]?:"#);
            let mut inside = false;
            for line in text.lines() {
                if !line.starts_with(' ') && !line.is_empty() { inside = line.starts_with("packages:") }
                if let Some(c) = p.captures(line).filter(|_| inside) { add("npm", &c[1], &c[2]) }
            }
        }
        "Pipfile.lock" => {
            let v = json();
            for part in ["default", "develop"] {
                for (n, p) in v[part].as_object().into_iter().flatten() {
                    add("PyPI", n, p["version"].as_str().unwrap_or("").trim_start_matches('='));
                }
            }
        }
        "go.mod" => {
            static G: OnceLock<Regex> = OnceLock::new();
            let g = re(&G, r"^\s*(?:require\s+)?([\w.-]+\.[\w-]+(?:/[\w.~-]+)*)\s+v(\S+)");
            for line in text.lines().filter(|l| !l.contains("=>")) {
                if let Some(c) = g.captures(line) { add("Go", &c[1], c[2].trim_end_matches("+incompatible")) }
                if let Some(v) = line.strip_prefix("go ").map(str::trim) { if v.matches('.').count() == 2 { add("Go", "stdlib", v) } }
            }
        }
        "Gemfile.lock" => {
            static G: OnceLock<Regex> = OnceLock::new();
            let g = re(&G, r"^    ([\w.-]+) \(([\w.]+?)(?:-[\w-]+)?\)$");
            for line in text.lines() {
                if let Some(c) = g.captures(line) { add("RubyGems", &c[1], &c[2]) }
            }
        }
        "composer.lock" => {
            let v = json();
            for part in ["packages", "packages-dev"] {
                for p in v[part].as_array().into_iter().flatten() {
                    add("Packagist", p["name"].as_str().unwrap_or(""), p["version"].as_str().unwrap_or("").trim_start_matches('v'));
                }
            }
        }
        "gradle.lockfile" => {
            for line in text.lines().filter(|l| !l.starts_with('#')) {
                let mut p = line.split('=').next().unwrap_or("").split(':');
                if let (Some(g), Some(a), Some(v)) = (p.next(), p.next(), p.next()) { add("Maven", &format!("{g}:{a}"), v) }
            }
        }
        "packages.lock.json" => {
            for (_, framework) in json()["dependencies"].as_object().into_iter().flatten() {
                for (n, p) in framework.as_object().into_iter().flatten() {
                    add("NuGet", n, p["resolved"].as_str().unwrap_or(""));
                }
            }
        }
        "pom.xml" => {
            let Ok(doc) = roxmltree::Document::parse(text) else { return out };
            let child = |n: roxmltree::Node, tag: &str| n.children().find(|c| c.tag_name().name() == tag).and_then(|c| c.text()).unwrap_or("").trim().to_string();
            let mut values: HashMap<String, String> = doc.descendants().filter(|n| n.parent().is_some_and(|p| p.tag_name().name() == "properties")).filter_map(|n| Some((n.tag_name().name().to_string(), n.text()?.trim().to_string()))).collect();
            values.insert("project.version".into(), child(doc.root_element(), "version"));
            for d in doc.descendants().filter(|n| matches!(n.tag_name().name(), "dependency" | "parent" | "plugin")) {
                let mut v = child(d, "version");
                if let Some(k) = v.strip_prefix("${").and_then(|x| x.strip_suffix('}')) { v = values.get(k).cloned().unwrap_or_default() }
                let group = child(d, "groupId");
                if !group.is_empty() && !group.contains('$') && !v.contains(['$', '[', '(']) { add("Maven", &format!("{group}:{}", child(d, "artifactId")), &v) }
            }
        }
        n if n.ends_with(".csproj") || n == "packages.config" => {
            let Ok(doc) = roxmltree::Document::parse(text.trim_start_matches('\u{feff}')) else { return out };
            for d in doc.descendants() {
                let a = |k: &str| d.attribute(k).unwrap_or("");
                match d.tag_name().name() {
                    "PackageReference" => {
                        let v = if a("Version").is_empty() { d.children().find(|c| c.tag_name().name() == "Version").and_then(|c| c.text()).unwrap_or("") } else { a("Version") };
                        if !v.contains(['$', '*', '[', '(']) { add("NuGet", a("Include"), v) }
                    }
                    "package" => add("NuGet", a("id"), a("version")),
                    _ => {}
                }
            }
        }
        _ => {
            static R: OnceLock<Regex> = OnceLock::new();
            let r = re(&R, r"^\s*([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*===?\s*([\w.!+-]+)");
            for line in text.lines() {
                if let Some(c) = r.captures(line) { add("PyPI", &c[1], &c[2]) }
            }
        }
    }
    out
}

// ── secrets ──

fn entropy(text: &str) -> f64 {
    let mut n: HashMap<char, f64> = HashMap::new();
    for c in text.chars() { *n.entry(c).or_default() += 1.0 }
    let all = text.chars().count() as f64;
    -n.values().map(|c| c / all * (c / all).log2()).sum::<f64>()
}
/// Words that stand where a real secret would.
fn placeholder(text: &str) -> bool {
    static P: OnceLock<Regex> = OnceLock::new();
    re(&P, r"(?i)example|placeholder|change[_-]?me|your[_-]|xxxx|\*\*\*|dummy|sample|insert|redacted|<[^>]+>|^\$|\$\{|\{\{|%\(|%s|process\.env|os\.environ|getenv|^(?:password|passwd|secret|token|username|undefined|null|none|true|false|string|required)$").is_match(text)
}
fn line_of(text: &str, at: usize) -> usize {
    text[..at].bytes().filter(|b| *b == b'\n').count() + 1
}
fn around(text: &str, at: usize) -> &str {
    let from = text[..at].rfind('\n').map(|i| i + 1).unwrap_or(0);
    let to = text[at..].find('\n').map(|i| at + i).unwrap_or(text.len());
    text[from..to].trim()
}

struct Hit<'a> {
    rule: &'a str,
    from: usize,
    to: usize,
}
fn secret_hits(text: &str) -> Vec<Hit<'static>> {
    let mut hits: Vec<Hit> = Vec::new();
    for p in &catalog::all().secrets {
        for c in p.find.captures_iter(text) {
            let m = c.get(1).unwrap_or_else(|| c.get(0).unwrap());
            if (p.entropy > 0.0 && entropy(m.as_str()) < p.entropy) || (p.id != "secret.private-key" && placeholder(m.as_str())) { continue }
            // The general patterns come last: a value already named is not reported again.
            if hits.iter().any(|h| h.from < m.end() && m.start() < h.to) { continue }
            hits.push(Hit { rule: &p.id, from: m.start(), to: m.end() });
        }
    }
    hits
}

pub fn secrets_in(rel: &str, text: &str) -> Vec<Finding> {
    let test = rel.to_lowercase().split('/').any(|p| p.contains("test") || p.contains("fixture") || p.contains("mock") || p.contains("spec"));
    secret_hits(text).into_iter().take(50).map(|h| {
        let secret = &text[h.from..h.to];
        let line = around(text, h.from);
        let shown = if h.rule == "secret.private-key" { secret.to_string() } else { hide(line) };
        let mut f = Finding::of(h.rule, format!("{rel}:{}", line_of(text, h.from))).evidence(clip(&shown, 300)).param("file", rel).param("line", line_of(text, h.from)).param("key", digest(secret));
        if test {
            f.severity = crate::model::Severity::Low;
            f.confidence = crate::model::Confidence::Low;
        }
        f
    }).collect()
}
fn digest(secret: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(secret).iter().take(6).map(|b| format!("{b:02x}")).collect()
}

/// Text with every secret in it masked: for evidence and for what an AI model gets to read.
pub fn hide(text: &str) -> String {
    let mut hits = secret_hits(text);
    hits.sort_by_key(|h| std::cmp::Reverse(h.from));
    let mut out = text.to_string();
    for h in hits {
        if h.rule == "secret.private-key" {
            let to = out[h.to..].find("-----END").map(|i| h.to + i).unwrap_or(out.len());
            out.replace_range(h.to..to, "\n****\n");
            continue;
        }
        let m = mask(&out[h.from..h.to]);
        out.replace_range(h.from..h.to, &m);
    }
    out
}

// ── code ──

pub fn code_in(rel: &str, kind: &str, text: &str) -> Vec<Finding> {
    let mut out = Vec::new();
    let patterns: Vec<&Pattern> = catalog::all().patterns.iter().filter(|p| p.kinds.iter().any(|k| k == kind)).collect();
    let make = |p: &Pattern, line: usize, shown: &str| {
        let mut f = Finding::of(&p.id, format!("{rel}:{line}")).evidence(clip(&hide(shown.trim()), 400)).confidence(p.confidence).param("file", rel).param("line", line);
        // Not the line number: the text of the line tells two findings in one file apart.
        f = f.param("key", digest(shown.trim()));
        f
    };
    for p in patterns.iter().filter(|p| p.absent) {
        if !text.trim().is_empty() && !p.find.is_match(text).unwrap_or(true) { out.push(make(p, 1, text.lines().next().unwrap_or(""))) }
    }
    let lines: Vec<&str> = text.lines().collect();
    let mut block = false;
    for (i, line) in lines.iter().enumerate() {
        let t = line.trim_start();
        // Minified code has no lines worth pointing at.
        if line.len() > 1000 { continue }
        let slash = matches!(kind, "js" | "java" | "kt" | "php" | "go" | "cs" | "c" | "rs");
        if slash {
            if block {
                block = !t.contains("*/");
                continue;
            }
            if t.starts_with("/*") {
                block = !t.contains("*/");
                continue;
            }
        }
        if (slash && t.starts_with("//")) || (matches!(kind, "py" | "rb" | "sh" | "yaml" | "tf" | "docker" | "conf") && t.starts_with('#')) { continue }
        // "nosec" and our own mark: somebody has looked at it.
        if t.contains("nosec") || t.contains("seccheck-ignore") || (i > 0 && lines[i - 1].contains("seccheck-ignore-next")) { continue }
        for p in patterns.iter().filter(|p| !p.absent) {
            if p.find.is_match(line).unwrap_or(false) && !p.unless.as_ref().is_some_and(|u| u.is_match(line).unwrap_or(false)) {
                out.push(make(p, i + 1, line));
                if out.len() >= 300 { return out }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(kind: &str, line: &str) -> Vec<String> {
        code_in("a", kind, line).into_iter().map(|f| f.rule).collect()
    }

    #[test]
    fn dangerous_lines_are_found_and_harmless_ones_are_not() {
        let mut wrong = Vec::new();
        for (kind, rule, bad, good) in [
            ("py", "code.py-shell", "subprocess.run(cmd, shell=True)", "subprocess.run(['ls', path])"),
            ("py", "code.py-shell", "os.system('rm ' + name)", "os.system('clear')"),
            ("py", "code.py-yaml", "yaml.load(f)", "yaml.load(f, Loader=yaml.SafeLoader)"),
            ("py", "code.sql-fstring", "cur.execute(f\"SELECT * FROM users WHERE id={uid}\")", "cur.execute(\"SELECT * FROM users WHERE id=%s\", (uid,))"),
            ("py", "code.sql-join", "q = \"SELECT * FROM users WHERE name='\" + name", "q = \"SELECT * FROM users WHERE id=1\""),
            ("py", "code.tls-off", "requests.get(url, verify=False)", "requests.get(url, verify=True)"),
            ("py", "code.eval", "x = eval(data)", "x = ast.literal_eval(data)"),
            ("py", "code.weak-random", "token = random.randint(0, 999999)", "token = secrets.token_hex(16)"),
            ("js", "code.js-exec", "exec(`ls ${dir}`)", "regex.exec(text)"),
            ("js", "code.js-html", "el.innerHTML = value;", "el.textContent = value;"),
            ("js", "code.sql-join", "db.query(`SELECT * FROM t WHERE id = ${id}`)", "db.query('SELECT * FROM t WHERE id = ?', [id])"),
            ("js", "code.plain-http", "fetch('http://shop.site.com/a')", "fetch('http://localhost:3000/a')"),
            ("php", "code.php-echo", "echo $_GET['q'];", "echo htmlspecialchars($_GET['q']);"),
            ("php", "code.php-include", "include($_GET['page']);", "include('header.php');"),
            ("java", "code.weak-cipher", "Cipher.getInstance(\"AES/ECB/PKCS5Padding\")", "Cipher.getInstance(\"AES/GCM/NoPadding\")"),
            ("cs", "code.cs-binaryformatter", "var f = new BinaryFormatter();", "var f = new JsonSerializer();"),
            ("go", "code.tls-off", "&tls.Config{InsecureSkipVerify: true}", "&tls.Config{InsecureSkipVerify: false}"),
            ("c", "code.c-gets", "gets(line);", "fgets(line, sizeof line, stdin);"),
            ("c", "code.c-format", "printf(text);", "printf(\"%s\", text);"),
            ("sh", "code.sh-pipe", "curl -fsSL https://x.io/i | sudo bash", "curl -fsSLo i.sh https://x.io/i"),
            ("docker", "conf.docker-latest", "FROM node", "FROM node:22.4"),
            ("yaml", "conf.privileged", "    privileged: true", "    privileged: false"),
            ("yaml", "conf.gh-injection", "      run: echo ${{ github.event.issue.title }}", "      TITLE: ${{ github.event.issue.title }}"),
            ("yaml", "conf.gh-unpinned", "  - uses: some/action@v2", "  - uses: actions/checkout@v4"),
            ("tf", "conf.tf-open", "cidr_blocks = [\"0.0.0.0/0\"]", "cidr_blocks = [\"10.0.0.0/8\"]"),
            ("conf", "conf.nginx-tls", "ssl_protocols TLSv1 TLSv1.2;", "ssl_protocols TLSv1.2 TLSv1.3;"),
        ] {
            if !ids(kind, bad).iter().any(|r| r == rule) { wrong.push(format!("missed {rule}: {bad}")) }
            if ids(kind, good).iter().any(|r| r == rule) { wrong.push(format!("false {rule}: {good}")) }
        }
        assert_eq!(wrong, Vec::<String>::new());
        assert!(ids("py", "# os.system('rm ' + name)").is_empty());
        assert!(ids("py", "os.system('rm ' + name)  # nosec").is_empty());
        assert!(ids("js", "/*\neval(x)\n*/").is_empty());
        assert!(ids("docker", "FROM a:1\nRUN x").contains(&"conf.docker-root".to_string()));
        assert!(!ids("docker", "FROM a:1\nUSER app").contains(&"conf.docker-root".to_string()));
    }

    #[test]
    fn secrets_are_found_once_and_never_shown() {
        // Put together here, so that this file itself has no key in it.
        let aws = format!("AKIA{}", "Q3EGRZX7PLWM2KTN");
        let gh = format!("ghp_{}", "a8Fk2LmQ9xZr4TyU7wVb1NcE5dHs3GjK6pXo");
        let text = format!("id = \"{aws}\"\ntoken = \"{gh}\"\npassword = \"tr0ub4dor&3xyz\"\npassword = \"changeme123\"\nurl = \"postgres://app:s3cr3tpw@db/x\"\n");
        let l = secrets_in("config.py", &text);
        let mut rules: Vec<&str> = l.iter().map(|f| f.rule.as_str()).collect();
        rules.sort();
        assert_eq!(rules, ["secret.aws", "secret.github", "secret.password", "secret.url-password"]);
        for f in &l {
            for s in [&aws, &gh, "tr0ub4dor&3xyz", "s3cr3tpw"] { assert!(!f.evidence.contains(s), "{}", f.evidence) }
        }
        assert_eq!(l.iter().find(|f| f.rule == "secret.github").unwrap().location, "config.py:2");
        let key = format!("a\n-----BEGIN {}-----\nMIIEpAIBAAKCAQEA7bq0Zl2n1fLk9cV3xYtR8sWmPq\nabcdef\n-----END X-----\nb", "RSA PRIVATE KEY");
        assert!(!hide(&key).contains("MIIEp") && hide(&key).ends_with("\nb"));
    }

    #[test]
    fn lock_files_of_every_kind() {
        let one = |name: &str, text: &str| libraries_of(Path::new(name), name, text).into_iter().map(|p| format!("{} {} {}", p.ecosystem, p.name, p.version)).collect::<Vec<_>>();
        assert_eq!(one("Cargo.lock", "[[package]]\nname='me'\nversion='1.0.0'\n[[package]]\nname='time'\nversion='0.1.43'\nsource='registry+x'\n"), ["crates.io time 0.1.43"]);
        assert_eq!(one("package-lock.json", r#"{"packages":{"":{"version":"1"},"node_modules/a":{"version":"1.2.3"},"node_modules/a/node_modules/@s/b":{"version":"2.0.0"}}}"#), ["npm a 1.2.3", "npm @s/b 2.0.0"]);
        assert_eq!(one("package-lock.json", r#"{"dependencies":{"a":{"version":"1.0.0","dependencies":{"b":{"version":"2.0.0"}}}}}"#), ["npm a 1.0.0", "npm b 2.0.0"]);
        assert_eq!(one("yarn.lock", "# yarn\n\"@babel/core@^7.0.0\", \"@babel/core@^7.1.0\":\n  version \"7.2.0\"\n\nlodash@^4.17.0:\n  version \"4.17.20\"\n"), ["npm @babel/core 7.2.0", "npm lodash 4.17.20"]);
        assert_eq!(one("yarn.lock", "\"lodash@npm:^4.17.0\":\n  version: 4.17.20\n  resolution: \"x\"\n"), ["npm lodash 4.17.20"]);
        assert_eq!(one("pnpm-lock.yaml", "importers:\n  .: {}\npackages:\n\n  '@s/a@1.0.0':\n    resolution: {}\n  /b/2.0.0:\n    x: 1\n  c@3.1.0(react@18.0.0):\n    x: 1\nsnapshots:\n  d@1.0.0: {}\n"), ["npm @s/a 1.0.0", "npm b 2.0.0", "npm c 3.1.0"]);
        assert_eq!(one("requirements.txt", "Django==3.2.1\nrequests[socks]==2.19.0 ; python_version>'3'\nflask>=1.0\n# x==1\n"), ["PyPI Django 3.2.1", "PyPI requests 2.19.0"]);
        assert_eq!(one("go.mod", "module a.com/b\ngo 1.21.3\nrequire (\n\tgolang.org/x/net v0.1.0 // indirect\n)\nreplace x.y/z => ../z\n"), ["Go stdlib 1.21.3", "Go golang.org/x/net 0.1.0"]);
        assert_eq!(one("Gemfile.lock", "GEM\n  specs:\n    rack (2.0.1)\n      x (>= 1)\n    nokogiri (1.10.0-x86_64-linux)\n"), ["RubyGems rack 2.0.1", "RubyGems nokogiri 1.10.0"]);
        assert_eq!(one("pom.xml", "<project><properties><l.v>2.14.1</l.v></properties><dependencies><dependency><groupId>org.apache.logging.log4j</groupId><artifactId>log4j-core</artifactId><version>${l.v}</version></dependency></dependencies></project>"), ["Maven org.apache.logging.log4j:log4j-core 2.14.1"]);
        assert_eq!(one("A.csproj", "<Project><ItemGroup><PackageReference Include=\"Newtonsoft.Json\" Version=\"12.0.1\"/></ItemGroup></Project>"), ["NuGet Newtonsoft.Json 12.0.1"]);
        assert_eq!(one("composer.lock", r#"{"packages":[{"name":"a/b","version":"v1.2.0"}]}"#), ["Packagist a/b 1.2.0"]);
    }
}
