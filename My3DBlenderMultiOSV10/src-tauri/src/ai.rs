//! The AI connection's desktop side.
//!
//! * HTTP: requests to AI servers go through here, so a server on this computer need not know the page's origin. Answers are
//!   streamed to the page line by line (`ai-chunk`), and a request can be stopped.
//! * API keys: kept in the system's credential store, never in a file and never handed back to the page. A header the page
//!   sends as `{{key}}` gets its key here.
//! * Command line assistants: only the two this program knows, with arguments put together here, in an empty folder of their own.
//! * The local model server: found, and started when it is not running.
use crate::tr;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, WebviewWindow};

const SERVICE: &str = "My3DBlender";
const KEY_MARK: &str = "{{key}}";

static STOPPED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn stopped(op: &str) -> bool {
    STOPPED.lock().unwrap_or_else(|p| p.into_inner()).as_ref().is_some_and(|s| s.contains(op))
}

fn forget(op: &str) {
    if let Some(s) = STOPPED.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
        s.remove(op);
    }
}

#[tauri::command]
pub fn ai_stop(op: String) {
    STOPPED.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashSet::new).insert(op);
}

// ───────────────────────── keys

/// Names of providers are short words: nothing else may be looked up in the credential store.
fn key_name(provider: &str) -> Result<String, String> {
    let ok = !provider.is_empty() && provider.len() <= 32 && provider.chars().all(|c| c.is_ascii_lowercase() || c == '-');
    if ok {
        Ok(format!("ai-{provider}"))
    } else {
        Err(format!("bad provider name: {provider}"))
    }
}

/// Debug builds only: tests keep their keys under another name, away from the user's.
fn service() -> String {
    if cfg!(debug_assertions) {
        if let Ok(name) = std::env::var("MY3DBLENDER_KEY_SERVICE") {
            return name;
        }
    }
    SERVICE.to_string()
}

fn entry(provider: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(&service(), &key_name(provider)?).map_err(|e| e.to_string())
}

fn read_key(provider: &str) -> Option<String> {
    entry(provider).ok()?.get_password().ok().filter(|k| !k.is_empty())
}

/// Saves a key; an empty one deletes it.
#[tauri::command]
pub async fn ai_key_set(provider: String, key: String) -> Result<(), String> {
    crate::blocking(move || {
        let entry = entry(&provider)?;
        let outcome = if key.trim().is_empty() { entry.delete_credential() } else { entry.set_password(key.trim()) };
        match outcome {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(tr!("키를 저장하지 못했습니다: {e}", "The key could not be saved: {e}")),
        }
    })
    .await
}

#[tauri::command]
pub async fn ai_key_has(provider: String) -> Result<bool, String> {
    crate::blocking(move || Ok(read_key(&provider).is_some())).await
}

// ───────────────────────── HTTP

#[derive(Deserialize)]
pub struct Request {
    op: String,
    /// Whose key `{{key}}` stands for.
    provider: String,
    method: String,
    url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    stream: bool,
}

#[derive(Serialize)]
pub struct Answer {
    status: u16,
    body: String,
}

#[derive(Clone, Serialize)]
struct Chunk<'a> {
    op: &'a str,
    text: &'a str,
    /// After the last line: the call's own answer may reach the page before the lines do.
    done: bool,
}

/// Keys go over TLS, or to this computer, and nowhere else.
fn may_carry_key(url: &str) -> bool {
    if url.starts_with("https://") {
        return true;
    }
    let Some(rest) = url.strip_prefix("http://") else { return false };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return false;
    }
    let host = if let Some(v6) = authority.strip_prefix('[') { v6.split(']').next().unwrap_or("") } else { authority.split(':').next().unwrap_or("") };
    matches!(host, "localhost" | "127.0.0.1" | "::1")
}

fn headers_with_key(request: &Request, key: impl Fn() -> Option<String>) -> Result<Vec<(String, String)>, String> {
    let mut out = Vec::new();
    for (name, value) in &request.headers {
        if !value.contains(KEY_MARK) {
            out.push((name.clone(), value.clone()));
            continue;
        }
        let Some(key) = key() else { continue };
        if !may_carry_key(&request.url) {
            return Err(tr!("API 키는 https 주소로만 보냅니다.", "An API key is only sent to an https address."));
        }
        out.push((name.clone(), value.replace(KEY_MARK, &key)));
    }
    Ok(out)
}

fn http(request: &Request, mut on_line: impl FnMut(&str)) -> Result<Answer, String> {
    if !request.url.starts_with("http://") && !request.url.starts_with("https://") {
        return Err(format!("not an http address: {}", request.url));
    }
    // A local model may take minutes to load before its first word. A redirect could carry the key elsewhere.
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(8)).timeout_read(Duration::from_secs(600)).redirects(0).build();
    let mut call = agent.request(&request.method, &request.url);
    for (name, value) in headers_with_key(request, || read_key(&request.provider))? {
        call = call.set(&name, &value);
    }
    let response = match &request.body {
        Some(body) => call.send_string(body),
        None => call.call(),
    };
    let response = match response {
        Ok(r) | Err(ureq::Error::Status(_, r)) => r,
        Err(ureq::Error::Transport(e)) => return Err(e.to_string()),
    };
    let status = response.status();
    if !request.stream || status >= 300 {
        let mut body = String::new();
        response.into_reader().take(64 << 20).read_to_string(&mut body).map_err(|e| e.to_string())?;
        return Ok(Answer { status, body });
    }
    // Whole lines only: a letter of several bytes is never cut in two.
    let mut reader = BufReader::new(response.into_reader());
    let mut line = Vec::new();
    loop {
        line.clear();
        if reader.read_until(b'\n', &mut line).map_err(|e| e.to_string())? == 0 || stopped(&request.op) {
            return Ok(Answer { status, body: String::new() });
        }
        on_line(&String::from_utf8_lossy(&line));
    }
}

#[tauri::command]
pub async fn ai_http(window: WebviewWindow, request: Request) -> Result<Answer, String> {
    crate::blocking(move || {
        let op = request.op.clone();
        let app: &AppHandle = tauri::Manager::app_handle(&window);
        let label = window.label().to_string();
        let answer = http(&request, |text| {
            let _ = app.emit_to(label.as_str(), "ai-chunk", Chunk { op: &op, text, done: false });
        });
        let _ = app.emit_to(label.as_str(), "ai-chunk", Chunk { op: &op, text: "", done: true });
        forget(&op);
        answer
    })
    .await
}

// ───────────────────────── programs

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

fn existing(folder: &Path, name: &str) -> Option<PathBuf> {
    let endings: &[&str] = if cfg!(windows) { &[".exe", ".cmd"] } else { &[""] };
    endings.iter().map(|e| folder.join(format!("{name}{e}"))).find(|p| p.is_file())
}

/// A program on the PATH, or in the folders its installer uses (a program started from the desktop may have an older PATH).
fn find(names: &[&str], folders: &[PathBuf]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let all: Vec<PathBuf> = std::env::split_paths(&path).chain(folders.iter().cloned()).filter(|p| p.is_absolute()).collect();
    names.iter().find_map(|name| all.iter().find_map(|folder| existing(folder, name)))
}

fn local_bin() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(home) = home() {
        out.extend([home.join(".local/bin"), home.join(".npm-global/bin")]);
    }
    if let Some(data) = std::env::var_os("APPDATA") {
        out.push(PathBuf::from(data).join("npm"));
    }
    if cfg!(target_os = "macos") {
        out.push("/opt/homebrew/bin".into());
    }
    if !cfg!(windows) {
        out.push("/usr/local/bin".into());
    }
    out
}

/// The copy of Claude Code inside the editor's extension, the newest one.
fn claude_in_editor() -> Option<PathBuf> {
    let home = home()?;
    let mut found: Vec<(std::time::SystemTime, PathBuf)> = [".vscode", ".vscode-insiders", ".cursor"]
        .iter()
        .filter_map(|e| std::fs::read_dir(home.join(e).join("extensions")).ok())
        .flat_map(|d| d.flatten())
        .filter(|d| d.file_name().to_string_lossy().starts_with("anthropic.claude-code-"))
        .filter_map(|d| existing(&d.path().join("resources/native-binary"), "claude"))
        .filter_map(|p| Some((p.metadata().ok()?.modified().ok()?, p)))
        .collect();
    found.sort();
    found.pop().map(|(_, p)| p)
}

fn program(kind: &str) -> Result<Option<PathBuf>, String> {
    match kind {
        "claude-code" => Ok(find(&["claude"], &local_bin()).or_else(claude_in_editor)),
        "cursor" => {
            let mut folders = local_bin();
            if let Some(data) = std::env::var_os("LOCALAPPDATA") {
                folders.push(PathBuf::from(data).join("cursor-agent"));
            }
            // `agent` alone is a name other programs use too: it counts only where this installer puts it.
            Ok(find(&["cursor-agent"], &folders).or_else(|| folders.iter().find_map(|f| existing(f, "agent"))))
        }
        "ollama" => {
            let mut folders = local_bin();
            if let Some(data) = std::env::var_os("LOCALAPPDATA") {
                folders.push(PathBuf::from(data).join("Programs").join("Ollama"));
            }
            if cfg!(target_os = "macos") {
                folders.push("/Applications/Ollama.app/Contents/Resources".into());
            }
            Ok(find(&["ollama"], &folders))
        }
        _ => Err(format!("unknown program: {kind}")),
    }
}

fn command(path: &Path) -> Command {
    let mut c = Command::new(path);
    // Started from inside another session of it, the assistant would refuse to run.
    for name in ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"] {
        c.env_remove(name);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}

struct Output {
    ok: bool,
    out: String,
    err: String,
}

/// Runs to the end, or until stopped or out of time. Both pipes are read all the while, so neither can fill up.
fn run(mut c: Command, input: Option<String>, op: &str, limit: Duration) -> Result<Output, String> {
    let mut child = c
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    if let (Some(text), Some(mut pipe)) = (input, child.stdin.take()) {
        std::thread::spawn(move || pipe.write_all(text.as_bytes()));
    }
    fn reader(pipe: Option<impl Read + Send + 'static>) -> std::thread::JoinHandle<String> {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut p) = pipe {
                let _ = p.read_to_end(&mut bytes);
            }
            String::from_utf8_lossy(&bytes).into_owned()
        })
    }
    let (out, err) = (reader(child.stdout.take()), reader(child.stderr.take()));
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        let late = start.elapsed() > limit;
        if late || stopped(op) {
            kill_tree(&mut child);
            return Err(if late { tr!("시간 안에 답이 오지 않았습니다.", "There was no answer in time.") } else { "stopped".into() });
        }
        std::thread::sleep(Duration::from_millis(40));
    };
    Ok(Output { ok: status.success(), out: out.join().unwrap_or_default(), err: err.join().unwrap_or_default() })
}

/// A `.cmd` starts the real program as a child of its own: both have to go.
fn kill_tree(child: &mut std::process::Child) {
    #[cfg(windows)]
    {
        let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| "C:\\Windows".into());
        let _ = command(&root.join("System32").join("taskkill.exe")).args(["/T", "/F", "/PID", &child.id().to_string()]).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgramState {
    found: bool,
    signed_in: bool,
    detail: String,
}

/// Is the program there, and signed in?
#[tauri::command]
pub async fn ai_program(kind: String) -> Result<ProgramState, String> {
    crate::blocking(move || {
        let Some(path) = program(&kind)? else { return Ok(ProgramState { found: false, signed_in: false, detail: String::new() }) };
        let args: &[&str] = match kind.as_str() {
            "claude-code" => &["auth", "status"],
            "cursor" => &["status"],
            _ => return Ok(ProgramState { found: true, signed_in: true, detail: String::new() }),
        };
        let mut c = command(&path);
        c.args(args);
        let o = run(c, None, "", Duration::from_secs(40))?;
        Ok(ProgramState { found: true, signed_in: signed_in(&kind, &o), detail: if o.err.trim().is_empty() { String::new() } else { tail(&o.err) } })
    })
    .await
}

fn signed_in(kind: &str, o: &Output) -> bool {
    if kind == "claude-code" {
        return match serde_json::from_str::<serde_json::Value>(&o.out) {
            Ok(v) => v["loggedIn"].as_bool().unwrap_or(o.ok),
            Err(_) => o.ok,
        };
    }
    let text = format!("{}{}", o.out, o.err).to_lowercase();
    o.ok && !text.contains("not logged in") && !text.contains("not authenticated")
}

fn tail(text: &str) -> String {
    let text = text.trim();
    let start = text.char_indices().rev().nth(600).map_or(0, |(i, _)| i);
    text[start..].to_string()
}

/// Opens the program's own sign-in in a terminal window: the user signs in there, never here.
#[tauri::command]
pub async fn ai_sign_in(kind: String) -> Result<(), String> {
    crate::blocking(move || {
        let path = program(&kind)?.ok_or("not installed")?;
        let args: &[&str] = match kind.as_str() {
            "claude-code" => &["auth", "login"],
            "cursor" => &["login"],
            _ => return Err(format!("{kind} has no sign-in")),
        };
        #[cfg(windows)]
        let mut c = {
            use std::os::windows::process::CommandExt;
            const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
            let mut c = Command::new(&path);
            c.args(args).creation_flags(CREATE_NEW_CONSOLE);
            c
        };
        #[cfg(not(windows))]
        let mut c = {
            // Both sign-ins open the browser by themselves.
            let mut c = Command::new(&path);
            c.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            c
        };
        for name in ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"] {
            c.env_remove(name);
        }
        let mut child = c.spawn().map_err(|e| e.to_string())?;
        std::thread::spawn(move || child.wait());
        Ok(())
    })
    .await
}

/// A model's name goes on a command line: letters, digits and a few marks, and never an option.
fn safe_model(model: &str) -> Result<(), String> {
    let ok = model.len() <= 80 && !model.starts_with('-') && model.chars().all(|c| c.is_ascii_alphanumeric() || "-._:/[]".contains(c));
    if ok {
        Ok(())
    } else {
        Err(format!("bad model name: {model}"))
    }
}

/// An empty folder that goes when the answer is there: the assistants look at the folder they start in.
struct Folder(PathBuf);
impl Folder {
    fn new() -> Result<Self, String> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!("my3dblender-ai-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        std::fs::create_dir(&path).map_err(|e| e.to_string())?;
        Ok(Self(path))
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The text of the answer in what the program printed (one JSON object, or plain text).
fn answer_text(o: &Output) -> Result<String, String> {
    let json = serde_json::from_str::<serde_json::Value>(o.out.trim()).ok();
    let result = json.as_ref().and_then(|v| v["result"].as_str()).map(str::to_string);
    let failed = !o.ok || json.as_ref().is_some_and(|v| v["is_error"].as_bool() == Some(true));
    if failed {
        let text = result.filter(|r| !r.is_empty()).unwrap_or_else(|| if o.err.trim().is_empty() { tail(&o.out) } else { tail(&o.err) });
        return Err(if text.is_empty() { tr!("프로그램이 오류로 끝났습니다.", "The program ended with an error.") } else { text });
    }
    Ok(result.unwrap_or_else(|| o.out.trim().to_string()))
}

/// Asks a command line assistant. It gets no tools and no files of the user's: text in, text out.
#[tauri::command]
pub async fn ai_ask_program(op: String, kind: String, model: String, system: String, prompt: String) -> Result<String, String> {
    crate::blocking(move || {
        safe_model(&model)?;
        let path = program(&kind)?.ok_or_else(|| tr!("프로그램이 설치되어 있지 않습니다.", "The program is not installed."))?;
        let folder = Folder::new()?;
        let limit = Duration::from_secs(900);
        let outcome = match kind.as_str() {
            "claude-code" => {
                let file = folder.0.join("system.txt");
                std::fs::write(&file, &system).map_err(|e| e.to_string())?;
                let mut c = command(&path);
                c.current_dir(&folder.0).args(["-p", "--output-format", "json", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands", "--system-prompt-file"]).arg(&file);
                if !model.is_empty() {
                    c.args(["--model", &model]);
                }
                run(c, Some(prompt), &op, limit).and_then(|o| answer_text(&o))
            }
            "cursor" => {
                // Its prompt is an argument, too short for a scene and a conversation: the text waits in a file beside it.
                std::fs::write(folder.0.join("prompt.md"), format!("{system}\n\n{prompt}")).map_err(|e| e.to_string())?;
                let ask = |trust: bool| {
                    let mut c = command(&path);
                    c.current_dir(&folder.0).args(["-p", "--output-format", "json", "--mode=ask"]);
                    if trust {
                        c.arg("--trust");
                    }
                    if !model.is_empty() {
                        c.args(["--model", &model]);
                    }
                    c.arg("Read prompt.md in this folder and answer it. Print only the answer.");
                    run(c, None, &op, limit)
                };
                let mut o = ask(true)?;
                if !o.ok && o.err.contains("unknown option") {
                    o = ask(false)?;
                }
                answer_text(&o)
            }
            _ => Err(format!("{kind} cannot be asked")),
        };
        forget(&op);
        outcome
    })
    .await
}

/// The models a command line assistant offers, as it prints them: one a line, `name - description`.
fn model_lines(text: &str) -> Vec<String> {
    text.lines()
        .map(|l| l.trim().trim_start_matches(['*', '•', '-', ' ']))
        .filter_map(|l| l.split_whitespace().next())
        .filter(|w| w.len() > 1 && !w.ends_with(':') && safe_model(w).is_ok() && w.chars().any(|c| c.is_ascii_digit() || c == '-') || *w == "auto")
        .map(str::to_string)
        .collect()
}

#[tauri::command]
pub async fn ai_program_models(kind: String) -> Result<Vec<String>, String> {
    crate::blocking(move || {
        if kind != "cursor" {
            return Ok(Vec::new());
        }
        let path = program(&kind)?.ok_or("not installed")?;
        let mut c = command(&path);
        c.arg("--list-models");
        let o = run(c, None, "", Duration::from_secs(40))?;
        Ok(if o.ok { model_lines(&o.out) } else { Vec::new() })
    })
    .await
}

/// Starts the local model server. It goes on running afterwards, as it does when its own program starts it.
#[tauri::command]
pub async fn ai_start_server() -> Result<bool, String> {
    crate::blocking(|| {
        let Some(path) = program("ollama")? else { return Ok(false) };
        let mut c = command(&path);
        let mut child = c.arg("serve").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        std::thread::spawn(move || child.wait());
        Ok(true)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn request(url: &str, stream: bool) -> Request {
        Request { op: "t".into(), provider: "test".into(), method: "POST".into(), url: url.into(), headers: HashMap::from([("x-api-key".to_string(), "{{key}}".to_string())]), body: Some("{}".into()), stream }
    }

    fn serve(answer: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut buffer = [0u8; 4096];
            // All of the request: closing with some of it unread would break the connection.
            let mut seen = Vec::new();
            while !seen.ends_with(b"{}") {
                let n = socket.read(&mut buffer).unwrap();
                assert!(n > 0);
                seen.extend_from_slice(&buffer[..n]);
            }
            let _ = socket.write_all(answer.as_bytes());
        });
        format!("http://{address}/v1")
    }

    #[test]
    fn a_stream_arrives_line_by_line_with_whole_letters() {
        let url = serve("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\ndata: 한글\n\ndata: end\n");
        let mut lines = Vec::new();
        let a = http(&request(&url, true), |l| lines.push(l.to_string())).unwrap();
        assert_eq!(a.status, 200);
        assert_eq!(lines, ["data: 한글\n", "\n", "data: end\n"]);
    }

    #[test]
    fn an_error_keeps_its_status_and_text() {
        let url = serve("HTTP/1.1 401 Unauthorized\r\nContent-Length: 4\r\nConnection: close\r\n\r\nnope");
        let a = http(&request(&url, true), |_| panic!("no lines")).unwrap();
        assert_eq!((a.status, a.body.as_str()), (401, "nope"));
    }

    #[test]
    fn a_key_goes_only_over_tls_or_to_this_computer() {
        for good in ["https://api.example.com/v1", "http://127.0.0.1:1234/v1", "http://localhost/v1", "http://[::1]:80/v1"] {
            assert!(may_carry_key(good), "{good}");
        }
        for bad in ["http://example.com/v1", "http://127.0.0.1.example.com/", "http://localhost@example.com/", "ftp://localhost/"] {
            assert!(!may_carry_key(bad), "{bad}");
        }
        assert!(headers_with_key(&request("http://example.com", false), || Some("secret".into())).is_err());
        assert_eq!(headers_with_key(&request("https://example.com", false), || Some("secret".into())).unwrap()[0].1, "secret");
        assert!(headers_with_key(&request("https://example.com", false), || None).unwrap().is_empty());
    }

    #[test]
    fn names_from_the_page_cannot_become_options_or_other_entries() {
        assert!(safe_model("claude-opus-5-5").is_ok() && safe_model("").is_ok());
        assert!(safe_model("--mcp-config").is_err() && safe_model("a b").is_err() && safe_model("a&b").is_err());
        assert!(key_name("claude").is_ok() && key_name("../x").is_err() && key_name("").is_err());
        assert!(program("cmd").is_err());
    }

    #[test]
    fn answers_of_programs_are_read() {
        let o = |ok, out: &str, err: &str| Output { ok, out: out.into(), err: err.into() };
        assert_eq!(answer_text(&o(true, r#"{"type":"result","is_error":false,"result":"hi"}"#, "")).unwrap(), "hi");
        assert_eq!(answer_text(&o(true, "plain\n", "")).unwrap(), "plain");
        assert_eq!(answer_text(&o(true, r#"{"is_error":true,"result":"limit"}"#, "")).unwrap_err(), "limit");
        assert_eq!(answer_text(&o(false, "", "not signed in")).unwrap_err(), "not signed in");
        assert!(signed_in("claude-code", &o(true, r#"{"loggedIn":true}"#, "")));
        assert!(!signed_in("claude-code", &o(true, r#"{"loggedIn":false}"#, "")));
        assert!(!signed_in("cursor", &o(true, "Not logged in", "")));
    }

    #[test]
    fn model_lists_are_read() {
        assert_eq!(model_lines("Available models\n\nauto - Auto\nsonnet-4.5 - Sonnet (default)\n* gpt-5\nTip: use --model"), ["auto", "sonnet-4.5", "gpt-5"]);
    }

    #[test]
    fn a_stopped_program_ends_at_once() {
        ai_stop("stop-me".into());
        let mut c = if cfg!(windows) { command(Path::new("C:\\Windows\\System32\\ping.exe")) } else { command(Path::new("/bin/sleep")) };
        c.args(if cfg!(windows) { vec!["-n", "30", "127.0.0.1"] } else { vec!["30"] });
        let start = Instant::now();
        assert!(run(c, None, "stop-me", Duration::from_secs(60)).is_err());
        assert!(start.elapsed() < Duration::from_secs(10));
        forget("stop-me");
    }
}
