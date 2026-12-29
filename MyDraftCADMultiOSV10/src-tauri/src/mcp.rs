//! Cursor, Claude and other AI programs draw in the open window. They start this program once more
//! with `--mcp` and speak the Model Context Protocol with it, a line of JSON each way; it hands what
//! they ask to the window over a connection on this computer. The window listens only while the user
//! allows it, and only to who knows the word it left in a file of the user's own folder.
use crate::{say, test_folder, R};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const NAME: &str = "mydraftcad";
const MOST: u64 = 16 << 20;
/// How long a question may take: a large model is worked out for a while.
const PATIENCE: Duration = Duration::from_secs(300);
const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

// ───────────── the window's side

struct Link { stop: Arc<AtomicBool>, port: u16 }
static LINK: Mutex<Option<Link>> = Mutex::new(None);
static WAITING: Mutex<Option<HashMap<u64, mpsc::Sender<Value>>>> = Mutex::new(None);
static NEXT: AtomicU64 = AtomicU64::new(1);
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

/// The folder of the program's own files, also where there is no window to ask.
fn folder() -> Option<PathBuf> {
    if let Some(d) = test_folder() { return Some(d) }
    let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    let base = if cfg!(windows) { var("APPDATA") } else if cfg!(target_os = "macos") { var("HOME").map(|h| h.join("Library/Application Support")) } else { var("XDG_CONFIG_HOME").or_else(|| var("HOME").map(|h| h.join(".config"))) };
    base.map(|b| b.join("com.shkwon.mydraftcad"))
}
fn link_file() -> Option<PathBuf> { folder().map(|f| f.join("link.json")) }

/// Writes a file that only the user can read, whole or not at all.
fn write_own(path: &Path, text: &str) -> R<()> {
    if let Some(d) = path.parent() { std::fs::create_dir_all(d).map_err(say)? }
    let part = path.with_extension("part");
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    o.open(&part).and_then(|mut f| f.write_all(text.as_bytes())).map_err(say)?;
    std::fs::rename(&part, path).map_err(say)
}

/// One question on a connection: a line with the word, the tool and what it needs; a line back.
fn answer(mut c: TcpStream, word: &str, ask: &dyn Fn(&str, Value) -> R<Value>) {
    let _ = c.set_read_timeout(Some(Duration::from_secs(10)));
    let mut l = String::new();
    let Ok(copy) = c.try_clone() else { return };
    if BufReader::new(copy.take(MOST)).read_line(&mut l).is_err() { return }
    let Ok(q) = serde_json::from_str::<Value>(&l) else { return };
    let said = q["word"].as_str().unwrap_or("").as_bytes();
    if said.len() != word.len() || said.iter().zip(word.as_bytes()).fold(0, |n, (a, b)| n | (a ^ b)) != 0 { return }
    let r = match ask(q["tool"].as_str().unwrap_or(""), q["args"].clone()) { Ok(v) => json!({ "ok": v }), Err(e) => json!({ "error": e }) };
    let _ = writeln!(c, "{r}");
}
fn listen(ask: impl Fn(&str, Value) -> R<Value> + Send + Sync + 'static) -> R<Link> {
    let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(say)?;
    let port = l.local_addr().map_err(say)?.port();
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(say)?;
    let word: String = b.iter().map(|x| format!("{x:02x}")).collect();
    write_own(&link_file().ok_or("no folder")?, &json!({ "port": port, "word": word }).to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    let (end, ask) = (stop.clone(), Arc::new(ask));
    std::thread::spawn(move || {
        for c in l.incoming().flatten() {
            if end.load(Ordering::SeqCst) { break }
            let (word, ask) = (word.clone(), ask.clone());
            std::thread::spawn(move || answer(c, &word, &*ask));
        }
    });
    Ok(Link { stop, port })
}
impl Drop for Link {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        // Wakes the listener, which then ends.
        let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, self.port));
        // Another window may have left its own there since.
        if let Some(f) = link_file() { if known(&f).is_some_and(|k| k.0 == self.port) { let _ = std::fs::remove_file(f); } }
    }
}

/// Lets other programs in, or no longer.
#[tauri::command]
pub fn link_set(app: AppHandle, on: bool) -> R<()> {
    let mut link = lock(&LINK);
    if on == link.is_some() { return Ok(()) }
    *link = None;
    if on {
        *link = Some(listen(move |tool, args| {
            let id = NEXT.fetch_add(1, Ordering::SeqCst);
            let (tell, hear) = mpsc::channel();
            lock(&WAITING).get_or_insert_with(HashMap::new).insert(id, tell);
            let asked = app.emit_to("main", "tool-asked", json!({ "id": id, "tool": tool, "args": args })).map_err(say);
            let r = asked.and_then(|()| hear.recv_timeout(PATIENCE).map_err(|_| "MyDraftCAD did not answer in time".to_string()));
            lock(&WAITING).as_mut().map(|w| w.remove(&id));
            r
        })?);
    }
    Ok(())
}
/// The page's answer to a question.
#[tauri::command]
pub fn link_answer(id: u64, answer: Value) {
    if let Some(t) = lock(&WAITING).as_ref().and_then(|w| w.get(&id)) { let _ = t.send(answer); }
}
pub fn close() { *lock(&LINK) = None }

// ───────────── the lists of the other programs

fn program() -> String {
    // What an AppImage runs from is gone when it ends; the file itself stays.
    std::env::var("APPIMAGE").ok().or_else(|| std::env::current_exe().ok().map(|p| p.to_string_lossy().into_owned())).unwrap_or_else(|| "MyDraftCAD".into())
}
fn list_of(which: &str) -> R<PathBuf> {
    let home = || std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).ok_or("no home folder".to_string());
    match (which, test_folder()) {
        ("cursor" | "claude", Some(d)) => Ok(d.join(format!("{which}.json"))),
        ("cursor", None) => Ok(home()?.join(".cursor").join("mcp.json")),
        ("claude", None) => Ok(if cfg!(windows) { std::env::var_os("APPDATA").map(PathBuf::from).ok_or("no folder")?.join("Claude") } else if cfg!(target_os = "macos") { home()?.join("Library/Application Support/Claude") } else { home()?.join(".config/Claude") }.join("claude_desktop_config.json")),
        _ => Err("unknown program".into()),
    }
}
fn read_list(path: &Path) -> R<Map<String, Value>> {
    let t = match std::fs::read_to_string(path) { Ok(t) => t, Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()), Err(e) => return Err(say(e)) };
    let t = t.trim_start_matches('\u{feff}');
    if t.trim().is_empty() { return Ok(Map::new()) }
    // What cannot be read is not written over.
    serde_json::from_str(t).map_err(|e| format!("{}: {e}", path.display()))
}
/// Puts this program on a list, or takes it off. Everything else on it stays; a copy is kept beside it.
fn enter(path: &Path, program: Option<&str>) -> R<()> {
    let mut all = read_list(path)?;
    let servers = all.entry("mcpServers").or_insert_with(|| json!({})).as_object_mut().ok_or(format!("{}: mcpServers", path.display()))?;
    let entry = program.map(|p| json!({ "command": p, "args": ["--mcp"] }));
    if servers.get(NAME) == entry.as_ref() { return Ok(()) }
    match entry { Some(e) => { servers.insert(NAME.into(), e); } None => { servers.shift_remove(NAME); } }
    if path.exists() { std::fs::copy(path, path.with_extension("json.bak")).map_err(say)?; }
    write_own(path, &serde_json::to_string_pretty(&all).map_err(say)?)
}
#[tauri::command]
pub fn link_enter(which: String, on: bool) -> R<()> { enter(&list_of(&which)?, on.then(program).as_deref()) }
/// Which of them have it, and what to write into others by hand.
#[tauri::command]
pub fn link_about() -> Value {
    let p = program();
    let has = |w: &str| list_of(w).and_then(|f| read_list(&f)).is_ok_and(|l| l.get("mcpServers").and_then(|s| s.get(NAME)).is_some_and(|e| e["command"] == json!(p)));
    json!({ "cursor": has("cursor"), "claude": has("claude"), "code": format!("claude mcp add {NAME} -- \"{p}\" --mcp"), "json": serde_json::to_string_pretty(&json!({ "mcpServers": { NAME: { "command": p, "args": ["--mcp"] } } })).unwrap_or_default() })
}

// ───────────── the side of the other programs

fn known(file: &Path) -> Option<(u16, String)> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()?;
    Some((u16::try_from(v["port"].as_u64()?).ok()?, v["word"].as_str()?.into()))
}
fn ask_window(tool: &str, args: &Value) -> R<Value> {
    const SHUT: &str = "MyDraftCAD is not connected. Ask the user to open MyDraftCAD and to turn on Settings → Cursor and Claude → Let them draw here, then try again.";
    let (port, word) = link_file().and_then(|f| known(&f)).ok_or(SHUT)?;
    let mut c = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_secs(3)).map_err(|_| SHUT)?;
    c.set_read_timeout(Some(PATIENCE + Duration::from_secs(10))).map_err(say)?;
    writeln!(c, "{}", json!({ "word": word, "tool": tool, "args": args })).map_err(say)?;
    let mut l = String::new();
    BufReader::new(c).read_line(&mut l).map_err(say)?;
    let mut v: Value = serde_json::from_str(&l).map_err(|_| SHUT)?;
    match v["error"].as_str() { Some(e) => Err(e.into()), None => Ok(v["ok"].take()) }
}

fn tools() -> Value {
    let tool = |name: &str, about: &str, props: Value, need: &[&str], reads: bool| json!({ "name": name, "description": about, "inputSchema": { "type": "object", "properties": props, "required": need }, "annotations": { "readOnlyHint": reads, "destructiveHint": false, "openWorldHint": false } });
    let lines = |about: &str| json!({ "lines": { "type": "array", "items": { "type": "string" }, "description": about } });
    json!([
        tool("help", "How to write commands. Read it before the first draw or model call: topic \"drawing\" for all 2D tools, \"model\" for solids and mechanisms, or the name of a 3D command such as \"solid.extrude\" for all its parameters.", json!({ "topic": { "type": "string" } }), &["topic"], true),
        tool("look", "What is open in MyDraftCAD, and what the drawing or model on show holds, in numbers.", json!({}), &[], true),
        tool("picture", "A picture of the drawing or model on show, to check the result with your own eyes.", json!({ "all": { "type": "boolean", "description": "Show everything first (default true)" } }), &[], true),
        tool("new", "Opens an empty 2D drawing or 3D model in a tab of its own.", json!({ "kind": { "type": "string", "enum": ["drawing", "model"] } }), &["kind"], false),
        tool("show", "Brings an open drawing or model to the front, by the id that look tells.", json!({ "id": { "type": "string" } }), &["id"], false),
        tool("draw", "Draws and changes the 2D drawing on show. All lines are carried out as one step, or none: then you are told which line was wrong and why.", lines("One command to a line, as help \"drawing\" tells: \"rect; 0,0; 100,60\""), &["lines"], false),
        tool("model", "Builds and changes the 3D model on show, all lines or none.", lines("One command to a line, its name and its parameters as JSON, as help \"model\" tells: solid.box {\"corner\":[0,0,0],\"length\":80,\"width\":50,\"height\":10,\"operation\":\"new\"}"), &["lines"], false),
        tool("measure", "Answers questions about the model on show: model.faces {\"body\":\"Body1\"}, model.edges {\"body\":\"Body1\"}, inspect.measure {}, inspect.interference {}, joint.list {}, parameters.list {} …", lines("One question to a line"), &["lines"], true),
        tool("convert", "Makes a 3D model of the 2D drawing on show, or a 2D drawing with lined-up views of the 3D model on show.", json!({ "to": { "type": "string", "enum": ["3d", "2d"] }, "how": { "type": "string", "enum": ["best", "views", "axis", "parts", "solid", "walls", "turned", "sketch"], "description": "To 3D: best (default) takes the first of these the drawing allows: parts (heights kept in the drawing, set with its pieces), views (front, top and side views put together to one part), axis (a profile on both sides of a centre line, turned about it), solid (extruded). Also walls (lines raised as walls), turned (about the left edge), sketch (no solid)" }, "height": { "type": "number", "description": "To 3D, mm (default: suits the size)" }, "wall": { "type": "number", "description": "Thickness of walls, mm (default: suits the size)" }, "angle": { "type": "number", "description": "How far to turn, degrees (default 360)" }, "upright": { "type": "boolean", "description": "The drawing is an elevation, not a plan" }, "views": { "type": "string", "enum": ["all", "three", "now", "front", "top", "right"], "description": "To 2D (default all)" } }), &["to"], false),
        tool("undo", "Takes the last step of the drawing or model on show back.", json!({}), &[], false),
        tool("save", "Saves what is on show to its file. Something that has no file yet has to be saved by the user first.", json!({}), &[], false)
    ])
}

/// Answers one message; none: it wants no answer.
fn reply(m: &Value, ask: &dyn Fn(&str, &Value) -> R<Value>) -> Option<Value> {
    let id = m.get("id").filter(|i| !i.is_null())?.clone();
    let ok = |r: Value| json!({ "jsonrpc": "2.0", "id": id, "result": r });
    let no = |code: i32, t: &str| json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": t } });
    let p = &m["params"];
    Some(match m["method"].as_str()? {
        "initialize" => {
            let v = p["protocolVersion"].as_str().filter(|v| VERSIONS.contains(v)).unwrap_or(VERSIONS[1]);
            ok(json!({ "protocolVersion": v, "capabilities": { "tools": {} }, "serverInfo": { "name": NAME, "title": "MyDraftCAD", "version": env!("CARGO_PKG_VERSION") },
                "instructions": "Draws exact 2D drawings and 3D models in the MyDraftCAD window the user has open. Call help first, look at what is there, draw, then check with picture. Names and texts in drawings are in the language of the user." }))
        }
        "ping" => ok(json!({})),
        "tools/list" => ok(json!({ "tools": tools() })),
        "tools/call" => {
            let name = p["name"].as_str().unwrap_or("");
            if !tools().as_array().is_some_and(|t| t.iter().any(|t| t["name"] == name)) { return Some(no(-32602, "There is no such tool")) }
            let args = if p["arguments"].is_object() { p["arguments"].clone() } else { json!({}) };
            ok(match ask(name, &args) {
                Ok(a) => json!({ "content": [match a["image"].as_str() { Some(d) => json!({ "type": "image", "data": d, "mimeType": "image/png" }), None => json!({ "type": "text", "text": a["text"].as_str().unwrap_or("") }) }], "isError": a["bad"].as_bool().unwrap_or(false) }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
            })
        }
        _ => no(-32601, "There is no such method"),
    })
}
fn talk(input: impl BufRead, mut output: impl Write, ask: &dyn Fn(&str, &Value) -> R<Value>) {
    for l in input.lines() {
        let Ok(l) = l else { break };
        if l.trim().is_empty() { continue }
        let a = match serde_json::from_str::<Value>(&l) {
            Ok(m) => reply(&m, ask),
            Err(_) => Some(json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "This is not JSON" } })),
        };
        if let Some(a) = a { if writeln!(output, "{a}").and_then(|()| output.flush()).is_err() { break } }
    }
}
/// `MyDraftCAD --mcp`: no window, only the conversation.
pub fn stdio() { talk(std::io::stdin().lock(), std::io::stdout(), &ask_window) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_that_speaks_the_protocol_is_answered() {
        let q = [json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } }), json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }), json!({ "jsonrpc": "2.0", "id": "b", "method": "tools/list" }),
            json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "draw", "arguments": { "lines": ["circle; 0,0; 5"] } } }), json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": { "name": "picture" } }), json!({ "jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": { "name": "save" } }), json!({ "jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": { "name": "format_disk" } }), json!({ "jsonrpc": "2.0", "id": 7, "method": "fly" })];
        let text = q.iter().map(|m| m.to_string()).collect::<Vec<_>>().join("\n") + "\nnonsense\n";
        let mut out = vec![];
        talk(text.as_bytes(), &mut out, &|t, a| match t { "draw" => Ok(json!({ "text": a["lines"][0] })), "picture" => Ok(json!({ "image": "AAAA" })), _ => Err("no file".into()) });
        let a: Vec<Value> = String::from_utf8(out).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(a.len(), 8, "a notification gets no answer");
        assert_eq!((&a[0]["result"]["protocolVersion"], &a[1]["id"]), (&json!("2025-03-26"), &json!("b")));
        assert!(a[1]["result"]["tools"].as_array().unwrap().iter().all(|t| t["inputSchema"]["type"] == "object" && t["description"].is_string()));
        assert_eq!(a[2]["result"]["content"][0], json!({ "type": "text", "text": "circle; 0,0; 5" }));
        assert_eq!(a[3]["result"]["content"][0]["type"], "image");
        assert_eq!(a[4]["result"]["isError"], true);
        assert_eq!((&a[5]["error"]["code"], &a[6]["error"]["code"], &a[7]["error"]["code"]), (&json!(-32602), &json!(-32601), &json!(-32700)));
    }
    #[test]
    fn only_who_knows_the_word_is_heard() {
        let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || for c in l.incoming().take(3) { answer(c.unwrap(), "right", &|t, _| Ok(json!(t))) });
        let send = |t: &str| { let mut c = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap(); writeln!(c, "{t}").unwrap(); let mut s = String::new(); let _ = c.read_to_string(&mut s); s };
        assert_eq!(send(r#"{"word":"wrong","tool":"look","args":{}}"#), "");
        // What a page of the web could send.
        assert_eq!(send("POST / HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n{}"), "");
        assert_eq!(send(r#"{"word":"right","tool":"look","args":{}}"#).trim(), r#"{"ok":"look"}"#);
    }
    #[test]
    fn a_list_keeps_everything_else() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("a").join("mcp.json");
        enter(&f, Some("C:\\x.exe")).unwrap();
        assert_eq!(read_list(&f).unwrap()["mcpServers"][NAME]["args"], json!(["--mcp"]));
        let own = "\u{feff}{\"zeta\": 1, \"mcpServers\": {\"other\": {\"command\": \"o\"}}, \"alpha\": [true]}";
        std::fs::write(&f, own).unwrap();
        enter(&f, Some("p")).unwrap();
        let l = read_list(&f).unwrap();
        assert_eq!(l.keys().collect::<Vec<_>>(), ["zeta", "mcpServers", "alpha"]);
        assert!(l["mcpServers"]["other"]["command"] == "o" && l["mcpServers"][NAME]["command"] == "p");
        assert_eq!(std::fs::read_to_string(f.with_extension("json.bak")).unwrap(), own);
        enter(&f, None).unwrap();
        assert!(read_list(&f).unwrap()["mcpServers"].get(NAME).is_none());
        std::fs::write(&f, "{ broken").unwrap();
        assert!(enter(&f, Some("p")).is_err() && std::fs::read_to_string(&f).unwrap() == "{ broken");
    }
}
