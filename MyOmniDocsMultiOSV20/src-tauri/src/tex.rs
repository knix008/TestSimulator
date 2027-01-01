//! Projects and typesetting (crates/texbuild) for the page. A question and its answer are both
//! `[length: u32][JSON][bytes]`, the same as with the page's own engine (crates/latexcore-wasm); how far long work is goes to the page
//! as the event "tex-progress".
use crate::blocking;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, Once};
use tauri::{AppHandle, Emitter, Manager, State};
use texbuild::desk::Desk;

/// Where the engine keeps its packages and results, and new documents live until they are saved.
/// (Tests have a folder of their own.)
fn home(app: &AppHandle) -> PathBuf {
    std::env::var_os("MYOMNIDOCS_CONFIG_DIR").filter(|v| !v.is_empty()).map(PathBuf::from).or_else(|| app.path().app_local_data_dir().ok()).unwrap_or_else(|| std::env::temp_dir().join("myomnidocs")).join("latex")
}

pub struct Tex { desk: Arc<Desk>, seed: Option<PathBuf>, ready: Arc<Once> }
impl Tex {
    pub fn new(app: &AppHandle) -> Tex {
        let home = home(app);
        let with = |name: &str| app.path().resource_dir().ok().map(|d| d.join(name)).filter(|p| p.exists());
        let mut desk = Desk::new(&home, false);
        desk.with.extend(with("fonts"));
        Tex { desk: Arc::new(desk), seed: with("tex-cache.zip"), ready: Arc::new(Once::new()) }
    }
}

/// The question, and what comes after it.
fn parts(b: &[u8]) -> Option<(Value, usize)> {
    let n = u32::from_le_bytes(b.get(..4)?.try_into().ok()?) as usize;
    Some((serde_json::from_slice(b.get(4..4usize.checked_add(n)?)?).ok()?, 4 + n))
}
fn framed(v: &Value, bytes: &[u8]) -> Vec<u8> {
    let t = v.to_string().into_bytes(); let mut o = Vec::with_capacity(4 + t.len() + bytes.len());
    o.extend((t.len() as u32).to_le_bytes()); o.extend(t); o.extend(bytes); o
}

#[tauri::command]
pub async fn tex(app: AppHandle, state: State<'_, Tex>, request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else { return Err("no bytes".into()) };
    let (body, desk, seed, ready) = (body.clone(), state.desk.clone(), state.seed.clone(), state.ready.clone());
    blocking(move || {
        let (q, at) = parts(&body).ok_or("not a question")?;
        let method = q["m"].as_str().unwrap_or("").to_string();
        // The engine's files come packed with the program: the first typesetting unpacks them.
        if matches!(method.as_str(), "build" | "typeset" | "cache" | "package_install" | "package_again" | "package_try" | "package_add") {
            ready.call_once(|| if let Some(z) = &seed { if let Err(e) = desk.seed(z) { eprintln!("the engine's files could not be unpacked: {e}") } });
        }
        let tell = |op: &str, text: &str| { let _ = app.emit("tex-progress", json!({ "op": op, "text": text })); };
        Ok(match desk.call(&method, &q["v"], &body[at..], &tell) { Ok((v, b)) => framed(&json!({ "ok": v }), &b), Err(e) => framed(&json!({ "error": e }), &[]) })
    })
    .await
    .map(tauri::ipc::Response::new)
}

/// A new document that was never saved has its files in a folder of its own here: a fresh one for `id`,
/// or the one it had when the session was closed. Folders nobody touched for 60 days are cleared away.
#[tauri::command]
pub async fn latex_drafts(app: AppHandle, id: String) -> Result<PathBuf, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') { return Err("bad name".into()) }
    let all = home(&app).join("drafts");
    blocking(move || {
        clear_old(&all, std::time::Duration::from_secs(60 * 86400));
        let to = all.join(id);
        std::fs::create_dir_all(&to).map_err(|e| e.to_string())?;
        Ok(to)
    }).await
}
fn clear_old(all: &std::path::Path, age: std::time::Duration) {
    for e in std::fs::read_dir(all).into_iter().flatten().flatten() {
        let old = |p: &std::path::Path| p.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|t| t > age);
        let dir = e.path();
        if old(&dir) && std::fs::read_dir(&dir).into_iter().flatten().flatten().all(|f| old(&f.path())) { let _ = std::fs::remove_dir_all(dir); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_question_is_taken_apart_and_an_answer_put_together() {
        let q = framed(&json!({ "m": "write", "v": { "path": "가.tex" } }), b"abc");
        let (v, at) = parts(&q).unwrap();
        assert_eq!((v["v"]["path"].as_str(), &q[at..]), (Some("가.tex"), &b"abc"[..]));
        assert!(parts(b"").is_none() && parts(&[255, 255, 255, 255, 1]).is_none() && parts(&[2, 0, 0, 0, b'{']).is_none());
    }
    #[test]
    fn only_old_drafts_are_cleared() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("a")).unwrap(); std::fs::write(d.path().join("a/main.tex"), "x").unwrap();
        clear_old(d.path(), std::time::Duration::from_secs(3600));
        assert!(d.path().join("a/main.tex").is_file());
        std::thread::sleep(std::time::Duration::from_millis(30));
        clear_old(d.path(), std::time::Duration::from_millis(1));
        assert!(!d.path().join("a").exists());
    }
}
