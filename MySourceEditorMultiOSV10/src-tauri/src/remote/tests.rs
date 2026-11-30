//! Remote files and the console against the test servers (remote/testsrv.rs) on 127.0.0.1 — no real server is used.
use super::*;
use std::time::Instant;

use super::testsrv;

fn args(protocol: &str, port: u16, known: &std::path::Path) -> ConnectArgs {
    ConnectArgs { protocol: protocol.into(), host: "127.0.0.1".into(), port: Some(port), user: "test".into(), password: Some("test".into()), data_dir: Some(known.to_string_lossy().to_string()), timeout_ms: Some(8000), ..Default::default() }
}

fn names(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|e| format!("{}{}", e["name"].as_str().unwrap(), if e["dir"].as_bool().unwrap() { "/" } else { "" })).collect()
}

fn folder() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("hello.c"), "int main() { return 0; }\n").unwrap();
    // EUC-KR bytes: the remote file is moved as bytes, the page decodes them
    std::fs::write(dir.path().join("korean.txt"), [0xc7, 0xd1, 0xb1, 0xdb, b'\n']).unwrap();
    std::fs::create_dir(dir.path().join("src")).unwrap();
    std::fs::write(dir.path().join("src").join("util.h"), "#define X 1\n").unwrap();
    dir
}

async fn exercise(state: &RemoteState, id: u32, root: &std::path::Path, home: &str) {
    let base = if home.ends_with('/') { home.to_string() } else { format!("{home}/") };
    let listing = list(state, id, home.to_string()).await.unwrap();
    assert_eq!(names(&listing), vec!["src/", "hello.c", "korean.txt"], "folders first, then by name");
    let sub = list(state, id, format!("{base}src")).await.unwrap();
    assert_eq!(names(&sub), vec!["util.h"]);
    let read_back = read(state, id, format!("{base}korean.txt")).await.unwrap();
    assert_eq!(B64.decode(read_back["data"].as_str().unwrap()).unwrap(), vec![0xc7, 0xd1, 0xb1, 0xdb, b'\n']);
    // save over the file and as a new one
    write(state, id, format!("{base}hello.c"), B64.encode("int main() { return 1; }\r\n")).await.unwrap();
    assert_eq!(std::fs::read_to_string(root.join("hello.c")).unwrap(), "int main() { return 1; }\r\n");
    write(state, id, format!("{base}new.txt"), B64.encode("new")).await.unwrap();
    assert_eq!(std::fs::read_to_string(root.join("new.txt")).unwrap(), "new");
    assert!(!root.join("new.txt.mysrc-upload").exists(), "no temporary file left");
    let st = stat(state, id, format!("{base}new.txt")).await.unwrap();
    assert_eq!(st["exists"], json!(true));
    assert_eq!(st["size"].as_u64(), Some(3));
    let missing = stat(state, id, format!("{base}nothing.txt")).await.unwrap();
    assert_eq!(missing["exists"], json!(false));
    // folders and names
    file_op(state, id, "mkdir".into(), format!("{base}made"), None).await.unwrap();
    assert!(root.join("made").is_dir());
    file_op(state, id, "rename".into(), format!("{base}new.txt"), Some(format!("{base}made/renamed.txt"))).await.unwrap();
    assert!(root.join("made").join("renamed.txt").is_file());
    file_op(state, id, "delete".into(), format!("{base}made/renamed.txt"), None).await.unwrap();
    file_op(state, id, "rmdir".into(), format!("{base}made"), None).await.unwrap();
    assert!(!root.join("made").exists());
    assert!(read(state, id, format!("{base}nothing.txt")).await.is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn sftp_host_key_trust_and_files() {
    let dir = folder();
    let known = tempfile::tempdir().unwrap();
    let port = testsrv::start_ssh(dir.path().to_path_buf(), 0).await;
    let state = RemoteState::default();
    // an unknown host key: the page is asked to trust it
    let err = connect(&state, None, args("sftp", port, known.path())).await.err().expect("asks for the host key");
    let parts: Vec<&str> = err.split('|').collect();
    assert_eq!(&parts[..2], &["HOSTKEY", "new"], "{err}");
    assert!(parts[2].starts_with("SHA256:"), "{err}");
    let mut trusted = args("sftp", port, known.path());
    trusted.host_key = Some(parts[2].to_string());
    let c = connect(&state, None, trusted).await.unwrap();
    // remembered: the next connection does not ask
    let again = connect(&state, None, args("sftp", port, known.path())).await.unwrap();
    disconnect(&state, again["id"].as_u64().unwrap() as u32).await.unwrap();
    // a changed key is refused
    let file = known.path().join("known_hosts.json");
    std::fs::write(&file, std::fs::read_to_string(&file).unwrap().replace("SHA256:", "SHA256:x")).unwrap();
    let changed = connect(&state, None, args("sftp", port, known.path())).await.err().unwrap();
    assert!(changed.starts_with("HOSTKEY|changed|"), "{changed}");

    let id = c["id"].as_u64().unwrap() as u32;
    exercise(&state, id, dir.path(), c["home"].as_str().unwrap()).await;
    disconnect(&state, id).await.unwrap();
    assert!(list(&state, id, "/".into()).await.is_err(), "closed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn sftp_private_key_and_wrong_password() {
    let dir = folder();
    let known = tempfile::tempdir().unwrap();
    std::fs::write(known.path().join("known_hosts.json"), "{}").unwrap();
    let port = testsrv::start_ssh(dir.path().to_path_buf(), 0).await;
    let state = RemoteState::default();
    let ask = connect(&state, None, args("sftp", port, known.path())).await.err().unwrap();
    let fp = ask.rsplit('|').next().unwrap().to_string();
    // an encrypted ed25519 key with its passphrase, no password
    let key = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/remote/testkeys/user_ed25519");
    let mut a = args("sftp", port, known.path());
    a.password = None;
    a.key_file = Some(key.to_string_lossy().to_string());
    a.passphrase = Some("secret".into());
    a.host_key = Some(fp.clone());
    let c = connect(&state, None, a.clone()).await.unwrap();
    assert_eq!(names(&list(&state, c["id"].as_u64().unwrap() as u32, c["home"].as_str().unwrap().into()).await.unwrap())[0], "src/");
    // wrong passphrase, wrong password
    a.passphrase = Some("nope".into());
    assert!(connect(&state, None, a).await.is_err());
    let mut bad = args("sftp", port, known.path());
    bad.password = Some("wrong".into());
    let e = connect(&state, None, bad).await.err().unwrap();
    assert!(e.contains("로그인") || e.contains("Login"), "{e}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ftp_files_and_login() {
    let dir = folder();
    let known = tempfile::tempdir().unwrap();
    let port = testsrv::start_ftp(dir.path().to_path_buf(), 0);
    let state = RemoteState::default();
    let c = connect(&state, None, args("ftp", port, known.path())).await.unwrap();
    assert_eq!(c["home"], json!("/"));
    let id = c["id"].as_u64().unwrap() as u32;
    exercise(&state, id, dir.path(), "/").await;
    disconnect(&state, id).await.unwrap();
    let mut bad = args("ftp", port, known.path());
    bad.password = Some("wrong".into());
    assert!(connect(&state, None, bad).await.is_err());
    // the server has no TLS: FTPS says so instead of hanging
    let e = connect(&state, None, args("ftps", port, known.path())).await.err().unwrap();
    assert!(e.contains("TLS"), "{e}");
}

async fn wait_for(rx: &mut mpsc::UnboundedReceiver<Option<String>>, seen: &mut String, needle: &str) -> bool {
    let until = Instant::now() + Duration::from_secs(8);
    while !seen.contains(needle) {
        let left = until.saturating_duration_since(Instant::now());
        match tokio::time::timeout(left, rx.recv()).await {
            Ok(Some(Some(s))) => seen.push_str(&s),
            Ok(Some(None)) => {
                seen.push_str("\u{0}EXIT");
                return needle == "\u{0}EXIT";
            }
            _ => return false,
        }
    }
    true
}

fn sink() -> (Sink, mpsc::UnboundedReceiver<Option<String>>) {
    let (tx, rx) = mpsc::unbounded_channel();
    (Arc::new(move |_id, data| { let _ = tx.send(data); }), rx)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ssh_console_runs_a_shell() {
    let dir = folder();
    let known = tempfile::tempdir().unwrap();
    let port = testsrv::start_ssh(dir.path().to_path_buf(), 0).await;
    let state = RemoteState::default();
    let ask = connect(&state, None, args("sftp", port, known.path())).await.err().unwrap();
    let mut a = args("ssh", port, known.path());
    a.host_key = Some(ask.rsplit('|').next().unwrap().to_string());
    let (out, mut rx) = sink();
    let t = term_open(&state, None, a, out).await.unwrap();
    let id = t["id"].as_u64().unwrap() as u32;
    let mut seen = String::new();
    assert!(wait_for(&mut rx, &mut seen, "test$ ").await, "{seen:?}");
    assert!(seen.contains("한글"), "UTF-8 output: {seen:?}");
    term_send(&state, id, TermCmd::Resize(100, 40)).unwrap();
    term_send(&state, id, TermCmd::Write(b"echo hello there\r".to_vec())).unwrap();
    assert!(wait_for(&mut rx, &mut seen, "hello there\r\ntest$ ").await, "{seen:?}");
    term_send(&state, id, TermCmd::Write(b"exit\r".to_vec())).unwrap();
    assert!(wait_for(&mut rx, &mut seen, "\u{0}EXIT").await, "the console ends: {seen:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn telnet_console_negotiates_and_echoes() {
    let port = testsrv::start_telnet(0);
    let known = tempfile::tempdir().unwrap();
    let state = RemoteState::default();
    let (out, mut rx) = sink();
    let t = term_open(&state, None, args("telnet", port, known.path()), out).await.unwrap();
    let id = t["id"].as_u64().unwrap() as u32;
    let mut seen = String::new();
    assert!(wait_for(&mut rx, &mut seen, "> ").await, "{seen:?}");
    assert!(seen.contains("Telnet test 한글") && !seen.contains('\u{fffd}'), "commands stripped: {seen:?}");
    term_send(&state, id, TermCmd::Write("abc 가\r\n".as_bytes().to_vec())).unwrap();
    assert!(wait_for(&mut rx, &mut seen, "you said: abc 가").await, "{seen:?}");
    term_send(&state, id, TermCmd::Close).unwrap();
}

#[test]
fn utf8_carry_keeps_split_characters() {
    let mut c = Utf8Carry::default();
    let bytes = "가나".as_bytes();
    assert_eq!(c.push(&bytes[..2]), "");
    assert_eq!(c.push(&bytes[2..4]), "가");
    assert_eq!(c.push(&bytes[4..]), "나");
    assert_eq!(c.push(&[b'a', 0xff, b'b']), "a\u{fffd}b");
}

#[test]
fn telnet_parser_answers_and_strips() {
    let mut t = Telnet { cols: 80, rows: 24, ..Default::default() };
    // WILL ECHO, DO NAWS, DO TTYPE, a sub-negotiation, an escaped 255, text
    let (data, reply) = t.feed(&[IAC, WILL, 1, IAC, DO, NAWS, IAC, DO, 24, IAC, SB, 24, 1, IAC, SE, b'h', IAC, IAC, b'i']);
    assert_eq!(data, vec![b'h', 255, b'i']);
    let mut want = vec![IAC, DO, 1, IAC, WILL, NAWS];
    want.extend(t.naws());
    want.extend([IAC, WONT, 24]);
    assert_eq!(reply, want);
    assert_eq!(t.naws(), vec![IAC, SB, NAWS, 0, 80, 0, 24, IAC, SE]);
    assert_eq!(escape_iac(&[1, 255, 2]), vec![1, 255, 255, 2]);
}
