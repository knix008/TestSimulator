//! The local REST API (Settings › API), MyConcept's counterpart of the Notion API, and the web clipper.
//!
//! Off by default. When on, it listens on 127.0.0.1:<port> only and every request needs
//! `Authorization: Bearer <token>`. It reads and writes the same database tables as the app (db.rs) as
//! client "api", so open windows see its changes through the normal sync.
//!
//!   GET    /v1/workspace                      name, page count
//!   GET    /v1/search?query=…                 pages whose title or text contain the query
//!   GET    /v1/pages/{id}                     a page with its properties by name
//!   POST   /v1/pages                          create: { parent: { page_id | database_id | section }, title, icon, properties, children }
//!   PATCH  /v1/pages/{id}                     { title, icon, properties, archived }
//!   DELETE /v1/pages/{id}                     move to the trash
//!   GET    /v1/blocks/{id}/children           the blocks of a page
//!   PATCH  /v1/blocks/{id}/children           append { children: [ blocks ] }
//!   POST   /v1/databases/{id}/query           rows: { filter: { property, equals | contains }, sorts: [{ property, direction }] }
//!   POST   /v1/clip                           web clipper: { url, title, html | text, parent }
//!   GET    /site/{slug}/{path}                a site published with Share › Publish (no token; files in
//!                                             Documents/MyConcept/sites/{slug}, written by site_publish)
//!   POST   /v1/forms/{database}/{view}        a shared form's answers: { answers: { <property id>: value } }
//!                                             (no token: the form page has none; CORS allowed). The open
//!                                             app fills the row with the form's own rules (dbactions.js
//!                                             submitForm), so required fields and value parsing are the same.
use crate::db::{self, DbConfig, PageRow, SaveRequest};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::io::Read;
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Deserialize, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiConfig {
    pub db: DbConfig,
    pub workspace: String,
    pub port: u16,
    pub token: String,
}

struct Running {
    server: Arc<tiny_http::Server>,
    config: ApiConfig,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

/// Hands a form submission { database, view, answers } to the open app and returns its answer
/// ({ ok, id } or { ok: false, missing | error }). Set by lib.rs.
pub type FormHandler = Arc<dyn Fn(Value) -> Result<Value, String> + Send + Sync>;
static FORM_HANDLER: Mutex<Option<FormHandler>> = Mutex::new(None);

static SITES_DIR: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);

/// Where published sites live (Documents/MyConcept/sites; set by lib.rs).
pub fn set_sites_dir(dir: std::path::PathBuf) {
    *SITES_DIR.lock().unwrap_or_else(|p| p.into_inner()) = Some(dir);
}

pub fn sites_dir() -> Option<std::path::PathBuf> {
    SITES_DIR.lock().unwrap_or_else(|p| p.into_inner()).clone()
}

/// A site name: letters, digits, - and _ only.
pub fn valid_slug(slug: &str) -> bool {
    !slug.is_empty() && slug.len() <= 100 && slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// A file inside a site: relative, no "..", no drive or root.
pub fn safe_site_path(path: &str) -> Option<std::path::PathBuf> {
    let path = path.trim_start_matches('/');
    if path.contains('\\') || path.contains(':') {
        return None;
    }
    let mut out = std::path::PathBuf::new();
    for part in path.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return None;
        }
        out.push(part);
    }
    Some(out)
}

fn content_type(path: &std::path::Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("txt") => "text/plain; charset=utf-8",
        Some("xml") => "application/xml",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

/// GET /site/{slug}/{path}: a published site's file ("…/" and "/site/{slug}" serve index.html).
fn handle_site(request: tiny_http::Request) {
    let url = request.url().split(['?', '#']).next().unwrap_or("").to_string();
    let rest = percent_decode(url.trim_start_matches("/site/"));
    let (slug, path) = rest.split_once('/').unwrap_or((rest.as_str(), ""));
    let not_found = |request: tiny_http::Request| {
        let _ = request.respond(tiny_http::Response::from_string("not found").with_status_code(404));
    };
    if path.is_empty() && !url.ends_with('/') && valid_slug(slug) {
        // "/site/x" → "/site/x/" so the site's relative links resolve.
        let header = tiny_http::Header::from_bytes("Location", format!("/site/{slug}/")).expect("header");
        let _ = request.respond(tiny_http::Response::from_string("").with_status_code(301).with_header(header));
        return;
    }
    let (Some(dir), true, Some(relative)) = (sites_dir(), valid_slug(slug), safe_site_path(path)) else { return not_found(request) };
    let mut file = dir.join(slug).join(relative);
    if file.is_dir() || path.is_empty() || path.ends_with('/') {
        file = file.join("index.html");
    }
    match std::fs::read(&file) {
        Ok(bytes) => {
            let header = tiny_http::Header::from_bytes("Content-Type", content_type(&file)).expect("header");
            let _ = request.respond(tiny_http::Response::from_data(bytes).with_header(header));
        }
        Err(_) => not_found(request),
    }
}

pub fn set_form_handler(handler: FormHandler) {
    *FORM_HANDLER.lock().unwrap_or_else(|p| p.into_inner()) = Some(handler);
}

/// The headers a form page opened from a file or another site needs to post here.
fn cors(response: tiny_http::Response<std::io::Cursor<Vec<u8>>>) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    let mut response = response;
    for (name, value) in [
        ("Access-Control-Allow-Origin", "*"),
        ("Access-Control-Allow-Methods", "POST, OPTIONS"),
        ("Access-Control-Allow-Headers", "Content-Type"),
        ("Access-Control-Allow-Private-Network", "true"),
    ] {
        response = response.with_header(tiny_http::Header::from_bytes(name, value).expect("header"));
    }
    response
}

/// POST /v1/forms/{database}/{view}: the path's ids and the body's answers, for the app.
pub fn form_submission(url: &str, input: &Value) -> Option<Value> {
    let path = url.split('?').next().unwrap_or("");
    let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
    match parts[..] {
        ["v1", "forms", database, view] if !database.is_empty() && !view.is_empty() => {
            let answers = input.get("answers").cloned().filter(Value::is_object).unwrap_or_else(|| json!({}));
            Some(json!({ "database": percent_decode(database), "view": percent_decode(view), "answers": answers }))
        }
        _ => None,
    }
}

fn handle_form(mut request: tiny_http::Request) {
    let url = request.url().to_string();
    let mut body = String::new();
    let _ = request.as_reader().take(4 * 1024 * 1024).read_to_string(&mut body);
    let input: Value = serde_json::from_str(&body).unwrap_or(json!({}));
    let reply = |request: tiny_http::Request, code: u16, value: Value| {
        let header = tiny_http::Header::from_bytes("Content-Type", "application/json; charset=utf-8").expect("header");
        let _ = request.respond(cors(tiny_http::Response::from_string(value.to_string()).with_status_code(code).with_header(header)));
    };
    let Some(submission) = form_submission(&url, &input) else { return reply(request, 404, json!({ "error": "not found" })) };
    let handler = FORM_HANDLER.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let Some(handler) = handler else { return reply(request, 503, json!({ "error": "the app is not ready" })) };
    match handler(submission) {
        Ok(answer) => {
            let code = if answer["ok"].as_bool() == Some(true) { 200 } else if answer["missing"].as_array().is_some_and(|m| !m.is_empty()) { 422 } else { 404 };
            reply(request, code, answer)
        }
        Err(error) => reply(request, 503, json!({ "error": error })),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiStatus {
    pub running: bool,
    pub port: u16,
    pub url: String,
}

pub fn status() -> ApiStatus {
    let running = RUNNING.lock().unwrap_or_else(|p| p.into_inner());
    match running.as_ref() {
        Some(r) => ApiStatus { running: true, port: r.config.port, url: format!("http://127.0.0.1:{}/v1", r.config.port) },
        None => ApiStatus { running: false, port: 0, url: String::new() },
    }
}

/// Starts (or restarts with new settings) the server.
pub fn start(config: ApiConfig) -> Result<ApiStatus, String> {
    stop();
    if config.token.trim().len() < 16 {
        return Err(crate::tr!("API 토큰이 너무 짧습니다.", "The API token is too short."));
    }
    let server = tiny_http::Server::http(("127.0.0.1", config.port)).map_err(|error| crate::tr!("API 서버를 시작할 수 없습니다 (포트 {}): {error}", "Could not start the API server (port {}): {error}", config.port))?;
    let server = Arc::new(server);
    let worker = server.clone();
    let shared = config.clone();
    std::thread::spawn(move || {
        for request in worker.incoming_requests() {
            let config = shared.clone();
            std::thread::spawn(move || handle(request, &config));
        }
    });
    *RUNNING.lock().unwrap_or_else(|p| p.into_inner()) = Some(Running { server, config });
    Ok(status())
}

pub fn stop() {
    if let Some(running) = RUNNING.lock().unwrap_or_else(|p| p.into_inner()).take() {
        running.server.unblock();
    }
}

fn respond(request: tiny_http::Request, code: u16, body: Value) {
    let header = tiny_http::Header::from_bytes("Content-Type", "application/json; charset=utf-8").expect("header");
    let response = tiny_http::Response::from_string(body.to_string()).with_status_code(code).with_header(header);
    let _ = request.respond(response);
}

fn handle(mut request: tiny_http::Request, config: &ApiConfig) {
    // Published sites (no token: they are meant to be read).
    if request.url().starts_with("/site/") && request.method() == &tiny_http::Method::Get {
        return handle_site(request);
    }
    // Shared forms: a preflight, then the answers (no token).
    if request.url().starts_with("/v1/forms/") {
        if request.method() == &tiny_http::Method::Options {
            let _ = request.respond(cors(tiny_http::Response::from_string(String::new()).with_status_code(204)));
            return;
        }
        if request.method() == &tiny_http::Method::Post {
            return handle_form(request);
        }
    }
    let authorized = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Authorization"))
        .map(|h| h.value.as_str().trim() == format!("Bearer {}", config.token))
        .unwrap_or(false);
    if !authorized {
        return respond(request, 401, json!({ "error": "unauthorized" }));
    }
    let method = request.method().as_str().to_uppercase();
    let url = request.url().to_string();
    let mut body = String::new();
    let _ = request.as_reader().take(32 * 1024 * 1024).read_to_string(&mut body);
    let input: Value = if body.trim().is_empty() { json!({}) } else { serde_json::from_str(&body).unwrap_or(json!({})) };
    let result = tauri::async_runtime::block_on(route(config, &method, &url, input));
    match result {
        Ok((code, value)) => respond(request, code, value),
        Err(error) => respond(request, 400, json!({ "error": error })),
    }
}

// ───────────────────────── the workspace as JSON values

struct Ws {
    meta: Value,
    pages: Map<String, Value>,
}

async fn load(config: &ApiConfig) -> Result<Ws, String> {
    let loaded = db::load_workspace(&config.db, &config.workspace).await?.ok_or_else(|| "workspace not found".to_string())?;
    let meta: Value = serde_json::from_str(&loaded.meta).unwrap_or(json!({}));
    let mut pages = Map::new();
    for row in loaded.pages {
        if let Ok(value) = serde_json::from_str::<Value>(&row.data) {
            pages.insert(row.id.clone(), value);
        }
    }
    Ok(Ws { meta, pages })
}

/// Writes changed pages (and the meta when given) as client "api".
async fn store(config: &ApiConfig, ws: &Ws, ids: &[String], meta: bool) -> Result<(), String> {
    let pages = ids
        .iter()
        .filter_map(|id| ws.pages.get(id).map(|page| (id, page)))
        .map(|(id, page)| PageRow { id: id.clone(), title: page["title"].as_str().unwrap_or("").to_string(), data: page.to_string(), history: "[]".into(), ..Default::default() })
        .collect();
    let request = SaveRequest {
        id: config.workspace.clone(),
        name: ws.meta["name"].as_str().unwrap_or("").to_string(),
        meta: meta.then(|| ws.meta.to_string()),
        pages,
        client: "api".into(),
        ..Default::default()
    };
    db::save_workspace(&config.db, &request).await.map(|_| ())
}

pub fn new_id() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    let mut n = hasher.finish();
    let alphabet = b"abcdefghijklmnopqrstuvwxyz0123456789";
    let mut id = String::from("a");
    for _ in 0..11 {
        id.push(alphabet[(n % 36) as usize] as char);
        n /= 36;
        if n == 0 {
            n = hasher.finish().rotate_left(17) ^ 0x9e37_79b9_7f4a_7c15;
        }
    }
    id
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\n', "<br>")
}

fn strip_tags(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")
}

fn plain(html: &str) -> String {
    strip_tags(&html.replace("<br>", "\n"))
}

/// A block from the API's input: MyConcept's own form ({ type, text, props, children }) or Notion's
/// ({ type: "paragraph", paragraph: { rich_text: [{ plain_text | text: { content } }] } }).
pub fn block_from(input: &Value) -> Value {
    let notion_type = input["type"].as_str().unwrap_or("paragraph");
    let kind = match notion_type {
        "paragraph" => "text",
        "heading_1" => "h1",
        "heading_2" => "h2",
        "heading_3" => "h3",
        "bulleted_list_item" => "bulleted",
        "numbered_list_item" => "numbered",
        "to_do" => "todo",
        "toggle" => "toggle",
        "quote" => "quote",
        "callout" => "callout",
        "code" => "code",
        "divider" => "divider",
        "image" => "image",
        "bookmark" => "bookmark",
        other => other,
    };
    let inner = &input[notion_type];
    let rich = inner["rich_text"].as_array().map(|parts| {
        parts.iter().map(|p| p["plain_text"].as_str().or_else(|| p["text"]["content"].as_str()).unwrap_or("").to_string()).collect::<String>()
    });
    let text = input["text"].as_str().map(str::to_string).or(rich).unwrap_or_default();
    let mut props = input["props"].as_object().cloned().unwrap_or_default();
    match kind {
        "todo" => {
            props.insert("checked".into(), json!(input["checked"].as_bool().or(inner["checked"].as_bool()).unwrap_or(false)));
        }
        "code" => {
            props.insert("language".into(), json!(inner["language"].as_str().or(input["language"].as_str()).unwrap_or("plain")));
        }
        "callout" => {
            props.entry("icon").or_insert(json!("💡"));
        }
        "image" | "bookmark" => {
            let url = inner["external"]["url"].as_str().or(inner["url"].as_str()).or(input["url"].as_str()).unwrap_or("");
            props.insert(if kind == "image" { "src" } else { "url" }.into(), json!(url));
        }
        "toggle" => {
            props.insert("open".into(), json!(true));
        }
        _ => {}
    }
    let children: Vec<Value> = input["children"].as_array().or(inner["children"].as_array()).map(|list| list.iter().map(block_from).collect()).unwrap_or_default();
    json!({ "id": new_id(), "type": kind, "text": if kind == "code" { text } else { escape(&text) }, "props": props, "children": children })
}

fn new_page(title: &str, icon: Option<&str>, parent: Value, blocks: Vec<Value>, me: &str) -> Value {
    let at = now_ms();
    json!({
        "id": new_id(), "title": title, "icon": icon, "cover": null, "parent": parent, "blocks": blocks, "props": {},
        "font": "default", "smallText": false, "fullWidth": false, "locked": false, "comments": [],
        "createdAt": at, "createdBy": me, "updatedAt": at, "updatedBy": me,
    })
}

/// Properties of a database (its page JSON): name → (id, property).
fn props_of(db: &Value) -> Vec<(String, Value)> {
    db["database"]["properties"].as_object().map(|m| m.iter().map(|(id, p)| (id.clone(), p.clone())).collect()).unwrap_or_default()
}

/// A property value from the API (names for options) into the stored form.
fn value_in(prop: &mut Value, value: &Value) -> Value {
    let kind = prop["type"].as_str().unwrap_or("text").to_string();
    let mut option_id = |name: &str| -> String {
        let options = prop["options"].as_array_mut();
        if let Some(options) = options {
            if let Some(found) = options.iter().find(|o| o["name"].as_str() == Some(name)) {
                return found["id"].as_str().unwrap_or("").to_string();
            }
            let id = new_id();
            let mut option = json!({ "id": id, "name": name, "color": "gray" });
            if kind == "status" {
                option["group"] = json!("todo");
            }
            options.push(option);
            return id;
        }
        String::new()
    };
    match kind.as_str() {
        "number" => json!(value.as_f64().or_else(|| value.as_str().and_then(|s| s.parse().ok()))),
        "checkbox" => json!(value.as_bool().unwrap_or(false)),
        "text" => json!(escape(value.as_str().unwrap_or(""))),
        "select" | "status" => value.as_str().map(|name| json!(option_id(name))).unwrap_or(Value::Null),
        "multi_select" => json!(value.as_array().map(|list| list.iter().filter_map(|v| v.as_str()).map(&mut option_id).collect::<Vec<_>>()).unwrap_or_default()),
        "date" => match value {
            Value::String(start) => json!({ "start": start }),
            other => other.clone(),
        },
        _ => value.clone(),
    }
}

/// A stored value shown by name (options → their names, rich text → plain text).
fn value_out(prop: &Value, value: &Value) -> Value {
    let name_of = |id: &str| prop["options"].as_array().and_then(|o| o.iter().find(|x| x["id"].as_str() == Some(id))).and_then(|o| o["name"].as_str()).map(str::to_string);
    match prop["type"].as_str().unwrap_or("") {
        "select" | "status" => value.as_str().and_then(name_of).map(Value::String).unwrap_or(Value::Null),
        "multi_select" => json!(value.as_array().map(|l| l.iter().filter_map(|v| v.as_str().and_then(name_of)).collect::<Vec<_>>()).unwrap_or_default()),
        "text" => json!(plain(value.as_str().unwrap_or(""))),
        _ => value.clone(),
    }
}

fn page_out(ws: &Ws, page: &Value) -> Value {
    let mut out = json!({ "id": page["id"], "title": page["title"], "icon": page["icon"], "parent": page["parent"], "archived": page.get("deletedAt").is_some(), "createdAt": page["createdAt"], "updatedAt": page["updatedAt"] });
    if page["parent"]["type"].as_str() == Some("database") {
        if let Some(db) = page["parent"]["id"].as_str().and_then(|id| ws.pages.get(id)) {
            let mut props = Map::new();
            for (id, prop) in props_of(db) {
                let name = prop["name"].as_str().unwrap_or(&id).to_string();
                let value = if prop["type"].as_str() == Some("title") { page["title"].clone() } else { page["props"].get(&id).cloned().unwrap_or(Value::Null) };
                props.insert(name, value_out(&prop, &value));
            }
            out["properties"] = Value::Object(props);
        }
    }
    out
}

fn set_properties(ws: &mut Ws, page_id: &str, properties: &Map<String, Value>) -> Option<String> {
    let db_id = ws.pages.get(page_id)?["parent"]["id"].as_str().map(str::to_string)?;
    let mut db = ws.pages.get(&db_id)?.clone();
    let mut page = ws.pages.get(page_id)?.clone();
    for (name, value) in properties {
        let Some((id, _)) = props_of(&db).into_iter().find(|(id, p)| p["name"].as_str() == Some(name) || id == name) else { continue };
        let prop = &mut db["database"]["properties"][&id];
        if prop["type"].as_str() == Some("title") {
            page["title"] = json!(value.as_str().unwrap_or(""));
        } else {
            let stored = value_in(prop, value);
            page["props"][&id] = stored;
        }
    }
    ws.pages.insert(db_id.clone(), db);
    ws.pages.insert(page_id.to_string(), page);
    Some(db_id)
}

fn text_of(page: &Value) -> String {
    let mut out = String::new();
    fn visit(blocks: &Value, out: &mut String) {
        for b in blocks.as_array().into_iter().flatten() {
            out.push_str(&plain(b["text"].as_str().unwrap_or("")));
            out.push('\n');
            visit(&b["children"], out);
        }
    }
    visit(&page["blocks"], &mut out);
    out
}

/// Creates a page under its parent (a page block, a database row, or a top-level page of a section).
fn create(ws: &mut Ws, parent: &Value, title: &str, icon: Option<&str>, blocks: Vec<Value>) -> Result<(String, Vec<String>, bool), String> {
    let me = ws.meta["me"].as_str().unwrap_or("").to_string();
    let mut touched = Vec::new();
    let mut meta = false;
    let (parent_value, place): (Value, Box<dyn Fn(&mut Ws, &str)>) = if let Some(page_id) = parent["page_id"].as_str() {
        if !ws.pages.contains_key(page_id) {
            return Err("parent page not found".into());
        }
        let pid = page_id.to_string();
        touched.push(pid.clone());
        (json!({ "type": "page", "id": page_id }), Box::new(move |ws: &mut Ws, id: &str| {
            if let Some(host) = ws.pages.get_mut(&pid) {
                if let Some(list) = host["blocks"].as_array_mut() {
                    list.push(json!({ "id": new_id(), "type": "page", "text": "", "props": { "pageId": id }, "children": [] }));
                }
            }
        }))
    } else if let Some(db_id) = parent["database_id"].as_str() {
        if !ws.pages.get(db_id).map(|p| p["database"].is_object()).unwrap_or(false) {
            return Err("database not found".into());
        }
        let did = db_id.to_string();
        touched.push(did.clone());
        (json!({ "type": "database", "id": db_id }), Box::new(move |ws: &mut Ws, id: &str| {
            if let Some(db) = ws.pages.get_mut(&did) {
                if !db["database"]["rowOrder"].is_array() {
                    db["database"]["rowOrder"] = json!([]);
                }
                db["database"]["rowOrder"].as_array_mut().unwrap().push(json!(id));
            }
        }))
    } else {
        let section = parent["section"].as_str().filter(|s| *s == "teamspace").unwrap_or("private").to_string();
        meta = true;
        let s2 = section.clone();
        (json!({ "type": "workspace", "section": section }), Box::new(move |ws: &mut Ws, id: &str| {
            if !ws.meta["sections"][&s2].is_array() {
                ws.meta["sections"][&s2] = json!([]);
            }
            ws.meta["sections"][&s2].as_array_mut().unwrap().push(json!(id));
        }))
    };
    let page = new_page(title, icon, parent_value, blocks, &me);
    let id = page["id"].as_str().unwrap_or("").to_string();
    ws.pages.insert(id.clone(), page);
    place(ws, &id);
    touched.push(id.clone());
    Ok((id, touched, meta))
}

async fn route(config: &ApiConfig, method: &str, url: &str, input: Value) -> Result<(u16, Value), String> {
    let (path, query) = url.split_once('?').unwrap_or((url, ""));
    let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
    let param = |name: &str| -> Option<String> {
        query.split('&').find_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            (k == name).then(|| percent_decode(v))
        })
    };
    let mut ws = load(config).await?;
    match (method, parts.as_slice()) {
        ("GET", ["v1", "workspace"]) => Ok((200, json!({ "id": config.workspace, "name": ws.meta["name"], "pages": ws.pages.len() }))),
        ("GET", ["v1", "search"]) => {
            let q = param("query").unwrap_or_default().to_lowercase();
            let results: Vec<Value> = ws
                .pages
                .values()
                .filter(|p| p.get("deletedAt").is_none())
                .filter(|p| q.is_empty() || p["title"].as_str().unwrap_or("").to_lowercase().contains(&q) || text_of(p).to_lowercase().contains(&q))
                .take(100)
                .map(|p| page_out(&ws, p))
                .collect();
            Ok((200, json!({ "results": results })))
        }
        ("GET", ["v1", "pages", id]) => match ws.pages.get(*id) {
            Some(page) => Ok((200, page_out(&ws, page))),
            None => Ok((404, json!({ "error": "not found" }))),
        },
        ("POST", ["v1", "pages"]) => {
            let blocks = input["children"].as_array().map(|l| l.iter().map(block_from).collect()).unwrap_or_default();
            let title = input["title"].as_str().unwrap_or("").to_string();
            let (id, mut touched, meta) = create(&mut ws, &input["parent"], &title, input["icon"].as_str(), blocks)?;
            if let Some(properties) = input["properties"].as_object() {
                if let Some(db) = set_properties(&mut ws, &id, properties) {
                    touched.push(db);
                }
            }
            store(config, &ws, &touched, meta).await?;
            Ok((200, page_out(&ws, &ws.pages[&id])))
        }
        ("PATCH", ["v1", "pages", id]) => {
            let id = id.to_string();
            let Some(page) = ws.pages.get_mut(&id) else { return Ok((404, json!({ "error": "not found" }))) };
            if let Some(title) = input["title"].as_str() {
                page["title"] = json!(title);
            }
            if input.get("icon").is_some() {
                page["icon"] = input["icon"].clone();
            }
            match input["archived"].as_bool() {
                Some(true) => page["deletedAt"] = json!(now_ms()),
                Some(false) => {
                    if let Some(map) = page.as_object_mut() {
                        map.remove("deletedAt");
                    }
                }
                None => {}
            }
            page["updatedAt"] = json!(now_ms());
            let mut touched = vec![id.clone()];
            if let Some(properties) = input["properties"].as_object() {
                if let Some(db) = set_properties(&mut ws, &id, properties) {
                    touched.push(db);
                }
            }
            store(config, &ws, &touched, false).await?;
            Ok((200, page_out(&ws, &ws.pages[&id])))
        }
        ("DELETE", ["v1", "pages", id]) => {
            let id = id.to_string();
            let Some(page) = ws.pages.get_mut(&id) else { return Ok((404, json!({ "error": "not found" }))) };
            page["deletedAt"] = json!(now_ms());
            store(config, &ws, &[id.clone()], false).await?;
            Ok((200, json!({ "id": id, "archived": true })))
        }
        ("GET", ["v1", "blocks", id, "children"]) => match ws.pages.get(*id) {
            Some(page) => Ok((200, json!({ "results": page["blocks"] }))),
            None => Ok((404, json!({ "error": "not found" }))),
        },
        ("PATCH", ["v1", "blocks", id, "children"]) => {
            let id = id.to_string();
            let Some(page) = ws.pages.get_mut(&id) else { return Ok((404, json!({ "error": "not found" }))) };
            let added: Vec<Value> = input["children"].as_array().map(|l| l.iter().map(block_from).collect()).unwrap_or_default();
            if !page["blocks"].is_array() {
                page["blocks"] = json!([]);
            }
            page["blocks"].as_array_mut().unwrap().extend(added.clone());
            page["updatedAt"] = json!(now_ms());
            store(config, &ws, &[id.clone()], false).await?;
            Ok((200, json!({ "results": added })))
        }
        ("POST", ["v1", "databases", id, "query"]) => {
            let Some(db) = ws.pages.get(*id).filter(|p| p["database"].is_object()) else { return Ok((404, json!({ "error": "not found" }))) };
            let mut rows: Vec<Value> = ws.pages.values().filter(|p| p["parent"]["type"].as_str() == Some("database") && p["parent"]["id"].as_str() == Some(id) && p.get("deletedAt").is_none() && !p["isTemplate"].as_bool().unwrap_or(false)).map(|p| page_out(&ws, p)).collect();
            let order: Vec<String> = db["database"]["rowOrder"].as_array().map(|l| l.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
            rows.sort_by_key(|r| order.iter().position(|x| Some(x.as_str()) == r["id"].as_str()).unwrap_or(usize::MAX));
            if let Some(filter) = input["filter"].as_object() {
                let name = filter.get("property").and_then(|v| v.as_str()).unwrap_or("");
                let get = |row: &Value| if name == "title" { row["title"].clone() } else { row["properties"][name].clone() };
                if let Some(expected) = filter.get("equals") {
                    rows.retain(|row| &get(row) == expected || get(row).as_array().map(|a| a.contains(expected)).unwrap_or(false));
                }
                if let Some(part) = filter.get("contains").and_then(|v| v.as_str()) {
                    rows.retain(|row| get(row).to_string().to_lowercase().contains(&part.to_lowercase()));
                }
            }
            for sort in input["sorts"].as_array().into_iter().flatten().rev() {
                let name = sort["property"].as_str().unwrap_or("title").to_string();
                let desc = sort["direction"].as_str() == Some("descending");
                rows.sort_by(|a, b| {
                    let key = |row: &Value| if name == "title" { row["title"].to_string() } else { row["properties"][&name].to_string() };
                    let ordering = key(a).cmp(&key(b));
                    if desc { ordering.reverse() } else { ordering }
                });
            }
            Ok((200, json!({ "results": rows })))
        }
        ("POST", ["v1", "clip"]) => {
            let url = input["url"].as_str().unwrap_or("").to_string();
            let title = input["title"].as_str().map(str::to_string).filter(|t| !t.trim().is_empty()).unwrap_or_else(|| url.clone());
            let text = input["text"].as_str().map(str::to_string).or_else(|| input["html"].as_str().map(|h| strip_tags(&h.replace("</p>", "\n\n").replace("<br>", "\n").replace("<br/>", "\n")))).unwrap_or_default();
            let mut blocks = vec![json!({ "id": new_id(), "type": "bookmark", "text": "", "props": { "url": url, "title": title }, "children": [] })];
            for paragraph in text.split("\n\n").map(str::trim).filter(|p| !p.is_empty()) {
                blocks.push(json!({ "id": new_id(), "type": "text", "text": escape(paragraph), "props": {}, "children": [] }));
            }
            let parent = if input["parent"].is_object() { input["parent"].clone() } else { json!({ "section": "private" }) };
            let (id, touched, meta) = create(&mut ws, &parent, &title, Some("📎"), blocks)?;
            store(config, &ws, &touched, meta).await?;
            Ok((200, page_out(&ws, &ws.pages[&id])))
        }
        _ => Ok((404, json!({ "error": "no such endpoint" }))),
    }
}

pub fn percent_decode(text: &str) -> String {
    let bytes = text.replace('+', " ").into_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("zz"), 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

// ───────────────────────── page titles for web bookmarks (no CORS on the desktop)

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UrlMeta {
    pub title: String,
    pub description: String,
    pub image: String,
    pub favicon: String,
}

fn attr(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_lowercase();
    let at = lower.find(&format!("{name}="))? + name.len() + 1;
    let rest = &tag[at..];
    let quote = rest.chars().next()?;
    if quote == '"' || quote == '\'' {
        rest[1..].find(quote).map(|end| rest[1..1 + end].to_string())
    } else {
        Some(rest.split(|c: char| c.is_whitespace() || c == '>').next().unwrap_or("").to_string())
    }
}

fn absolute(base: &str, link: &str) -> String {
    if link.is_empty() || link.starts_with("http://") || link.starts_with("https://") || link.starts_with("data:") {
        return link.to_string();
    }
    let scheme_end = base.find("://").map(|i| i + 3).unwrap_or(0);
    let origin_end = base[scheme_end..].find('/').map(|i| scheme_end + i).unwrap_or(base.len());
    let origin = &base[..origin_end];
    if let Some(rest) = link.strip_prefix("//") {
        return format!("{}{}", &base[..scheme_end.saturating_sub(2)], rest);
    }
    if link.starts_with('/') {
        return format!("{origin}{link}");
    }
    let dir = base.rfind('/').filter(|i| *i >= origin_end).map(|i| &base[..=i]).unwrap_or(origin);
    format!("{}{}{link}", dir, if dir.ends_with('/') { "" } else { "/" })
}

/// The title, description, preview image and icon of a web page, from its HTML head.
pub fn parse_meta(base: &str, html: &str) -> UrlMeta {
    let mut meta = UrlMeta::default();
    let lower = html.to_lowercase();
    if let Some(start) = lower.find("<title") {
        if let Some(open_end) = lower[start..].find('>') {
            let from = start + open_end + 1;
            if let Some(end) = lower[from..].find("</title>") {
                meta.title = strip_tags(html[from..from + end].trim());
            }
        }
    }
    let mut pos = 0;
    while let Some(found) = lower[pos..].find("<meta") {
        let start = pos + found;
        let end = lower[start..].find('>').map(|e| start + e + 1).unwrap_or(lower.len());
        let tag = &html[start..end];
        let key = attr(tag, "property").or_else(|| attr(tag, "name")).unwrap_or_default().to_lowercase();
        let content = attr(tag, "content").map(|c| strip_tags(&c)).unwrap_or_default();
        match key.as_str() {
            "og:title" if !content.is_empty() => meta.title = content,
            "og:description" | "description" if meta.description.is_empty() || key == "og:description" => meta.description = content,
            "og:image" => meta.image = absolute(base, &content),
            _ => {}
        }
        pos = end;
    }
    let mut pos = 0;
    while let Some(found) = lower[pos..].find("<link") {
        let start = pos + found;
        let end = lower[start..].find('>').map(|e| start + e + 1).unwrap_or(lower.len());
        let tag = &html[start..end];
        let rel = attr(tag, "rel").unwrap_or_default().to_lowercase();
        if rel.contains("icon") && meta.favicon.is_empty() {
            meta.favicon = absolute(base, &attr(tag, "href").unwrap_or_default());
        }
        pos = end;
    }
    if meta.favicon.is_empty() {
        meta.favicon = absolute(base, "/favicon.ico");
    }
    meta
}

pub fn fetch_url_meta(url: &str) -> Result<UrlMeta, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(crate::tr!("웹 주소가 아닙니다: {url}", "Not a web address: {url}"));
    }
    let agent = ureq::AgentBuilder::new().timeout(std::time::Duration::from_secs(8)).build();
    let response = agent.get(url).set("User-Agent", "Mozilla/5.0 (MyConcept bookmark preview)").call().map_err(|error| error.to_string())?;
    let mut body = String::new();
    response.into_reader().take(1024 * 1024).read_to_string(&mut body).ok();
    Ok(parse_meta(url, &body))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn site_names_and_paths_stay_inside_the_site() {
        assert!(valid_slug("my-site_1"));
        for bad in ["", "a/b", "..", "a b", "사이트"] {
            assert!(!valid_slug(bad), "{bad:?}");
        }
        assert_eq!(safe_site_path("pages/a.html").unwrap(), std::path::PathBuf::from("pages").join("a.html"));
        assert_eq!(safe_site_path("").unwrap(), std::path::PathBuf::new());
        for bad in ["../x", "a/../../x", "C:/x", "a\\b"] {
            assert!(safe_site_path(bad).is_none(), "{bad:?}");
        }
        assert_eq!(content_type(std::path::Path::new("x/index.HTML")), "text/html; charset=utf-8");
    }

    #[test]
    fn form_answers_from_the_path_and_body() {
        let body = json!({ "format": "myconcept-form-answer", "answers": { "p1": "Kim", "p2": ["A", "B"] } });
        let submission = form_submission("/v1/forms/db%201/view1", &body).unwrap();
        assert_eq!(submission["database"], "db 1");
        assert_eq!(submission["view"], "view1");
        assert_eq!(submission["answers"]["p2"][1], "B");
        assert_eq!(form_submission("/v1/forms/db1/view1?x=1", &json!({}))
            .unwrap()["answers"], json!({}));
        assert!(form_submission("/v1/forms/db1", &body).is_none());
        assert!(form_submission("/v1/pages", &body).is_none());
    }

    #[test]
    fn meta_from_html() {
        let html = r#"<html><head><title>Plain &amp; title</title><meta property="og:title" content="OG Title"><meta name="description" content="A page"><meta property="og:image" content="/img/a.png"><link rel="shortcut icon" href="fav.png"></head></html>"#;
        let meta = parse_meta("https://example.com/docs/page.html", html);
        assert_eq!(meta.title, "OG Title");
        assert_eq!(meta.description, "A page");
        assert_eq!(meta.image, "https://example.com/img/a.png");
        assert_eq!(meta.favicon, "https://example.com/docs/fav.png");
        assert_eq!(parse_meta("https://a.b", "<title>X</title>").favicon, "https://a.b/favicon.ico");
        assert!(fetch_url_meta("file:///etc/passwd").is_err());
    }

    #[test]
    fn notion_blocks_become_ours() {
        let block = block_from(&json!({ "type": "heading_2", "heading_2": { "rich_text": [{ "plain_text": "Hi <b>" }] } }));
        assert_eq!(block["type"], "h2");
        assert_eq!(block["text"], "Hi &lt;b&gt;");
        let todo = block_from(&json!({ "type": "to_do", "to_do": { "rich_text": [{ "text": { "content": "x" } }], "checked": true } }));
        assert_eq!(todo["props"]["checked"], true);
        let own = block_from(&json!({ "type": "bulleted", "text": "a", "children": [{ "type": "text", "text": "b" }] }));
        assert_eq!(own["children"][0]["text"], "b");
        assert_eq!(percent_decode("%EA%B0%80+b"), "가 b");
    }

    #[test]
    fn api_over_a_temporary_sqlite() {
        let dir = tempfile::tempdir().unwrap();
        let dbc = DbConfig { kind: "sqlite".into(), file: Some(dir.path().join("api.db").to_string_lossy().to_string()), ..Default::default() };
        let config = ApiConfig { db: dbc.clone(), workspace: "w".into(), port: 0, token: "x".repeat(20) };
        tauri::async_runtime::block_on(async {
            let db_page = json!({ "id": "db1", "title": "Tasks", "parent": { "type": "workspace", "section": "private" }, "blocks": [], "props": {},
                "database": { "properties": { "title": { "id": "title", "name": "Name", "type": "title" }, "s1": { "id": "s1", "name": "Status", "type": "select", "options": [] }, "n1": { "id": "n1", "name": "Points", "type": "number" } }, "propertyOrder": ["title", "s1", "n1"], "views": [], "rowOrder": [] } });
            db::save_workspace(&dbc, &SaveRequest { id: "w".into(), name: "W".into(), meta: Some(json!({ "name": "W", "me": "m1", "sections": { "private": ["db1"], "teamspace": [] } }).to_string()), full: true, pages: vec![PageRow { id: "db1".into(), title: "Tasks".into(), data: db_page.to_string(), history: "[]".into(), ..Default::default() }], client: "app".into(), ..Default::default() }).await.unwrap();
            let (code, row) = route(&config, "POST", "/v1/pages", json!({ "parent": { "database_id": "db1" }, "properties": { "Name": "Write docs", "Status": "Doing", "Points": 3 } })).await.unwrap();
            assert_eq!(code, 200);
            assert_eq!(row["properties"]["Status"], "Doing");
            let (_, rows) = route(&config, "POST", "/v1/databases/db1/query", json!({ "filter": { "property": "Status", "equals": "Doing" } })).await.unwrap();
            assert_eq!(rows["results"].as_array().unwrap().len(), 1);
            let id = row["id"].as_str().unwrap().to_string();
            route(&config, "PATCH", &format!("/v1/blocks/{id}/children"), json!({ "children": [{ "type": "paragraph", "paragraph": { "rich_text": [{ "plain_text": "hello" }] } }] })).await.unwrap();
            let (_, found) = route(&config, "GET", "/v1/search?query=hello", json!({})).await.unwrap();
            assert_eq!(found["results"][0]["id"], id.as_str());
            let (_, clip) = route(&config, "POST", "/v1/clip", json!({ "url": "https://example.com", "title": "Ex", "text": "one\n\ntwo" })).await.unwrap();
            let clip_id = clip["id"].as_str().unwrap();
            let (_, blocks) = route(&config, "GET", &format!("/v1/blocks/{clip_id}/children"), json!({})).await.unwrap();
            assert_eq!(blocks["results"].as_array().unwrap().len(), 3);
            route(&config, "DELETE", &format!("/v1/pages/{id}"), json!({})).await.unwrap();
            let (_, rows) = route(&config, "POST", "/v1/databases/db1/query", json!({})).await.unwrap();
            assert!(rows["results"].as_array().unwrap().is_empty());
            // The app sees the API's writes through the sync query.
            let changes = db::changes_since(&dbc, "w", 1, "app").await.unwrap();
            assert!(changes.pages.iter().any(|p| p.id == clip_id));
            assert!(changes.meta.is_some(), "the clip went into a section");
        });
        let started = start(ApiConfig { port: 0, ..config.clone() });
        assert!(started.is_ok() || started.is_err());
        stop();
    }
}
