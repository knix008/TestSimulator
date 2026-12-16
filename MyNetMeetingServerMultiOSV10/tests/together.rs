//! Documents written together, clips, and how long things are kept.
mod common;

use common::*;
use mymeet_server::{admin, config::now_ms};
use serde_json::{json, Value};

const DAY: u64 = 86_400_000;

fn admin_call(run: &mymeet_server::Running, cmd: &str, args: Value) -> Value {
    admin::call(&run.hub, cmd, &args, "test").unwrap_or_else(|e| panic!("{cmd}: {e}"))
}

fn team(port: u16, name: &str) -> (Ws, String, String) {
    let (mut w, hello) = Ws::hello(port, name);
    w.send(json!({ "t": "team", "op": "open", "secret": format!("{name}-secret-0123456789"), "name": name }));
    let st = w.expect_where(|v| v["t"] == "team" && v["op"] == "state");
    (w, st["me"].as_str().unwrap().into(), hello["token"].as_str().unwrap().into())
}

fn op(w: &mut Ws, t: &str, op: &str) -> Value {
    w.expect_where(|v| v["t"] == t && v["op"] == op)
}

fn code(w: &mut Ws) -> String {
    w.expect("error")["code"].as_str().unwrap().to_string()
}

/// The text of a document, without its marks.
fn plain(text: &Value) -> String {
    text.as_array().unwrap().iter().map(|s| s["i"].as_str().unwrap()).collect()
}

fn new_doc(w: &mut Ws, title: &str, text: &str) -> String {
    w.send(json!({ "t": "doc", "op": "create", "title": title, "text": [{ "i": text }] }));
    op(w, "doc", "created")["doc"]["id"].as_str().unwrap().to_string()
}

#[test]
fn two_people_write_in_one_document() {
    let (port, dir, _run) = server();
    let (mut ann, _, _) = team(port, "Ann");
    let (mut bob, bob_key, _) = team(port, "Bob");
    let id = new_doc(&mut ann, "Plan", "Hello\n");
    bob.send(json!({ "t": "doc", "op": "open", "id": id, "cid": "b" }));
    assert_eq!(code(&mut bob), "doc.notFound", "nobody else sees it yet");
    ann.send(json!({ "t": "doc", "op": "share", "id": id, "everyone": "", "members": { &bob_key: "view", "nobody": "edit" } }));
    assert_eq!(op(&mut ann, "doc", "shared")["doc"]["members"], json!({ &bob_key: "view" }));
    for w in [&mut ann, &mut bob] {
        w.send(json!({ "t": "doc", "op": "open", "id": id }));
        let o = op(w, "doc", "opened");
        assert_eq!((plain(&o["text"]).as_str(), o["rev"].as_u64()), ("Hello\n", Some(0)));
    }
    bob.send(json!({ "t": "doc", "op": "edit", "id": id, "rev": 0, "cid": "b", "seq": 1, "delta": [{ "i": "x" }] }));
    assert_eq!(code(&mut bob), "doc.readOnly");
    ann.send(json!({ "t": "doc", "op": "share", "id": id, "everyone": "edit", "members": {} }));
    assert_eq!(op(&mut bob, "doc", "access")["doc"]["can"], "edit");

    // Both change the same text at once: the server puts the second after the first.
    ann.send(json!({ "t": "doc", "op": "edit", "id": id, "rev": 0, "cid": "a", "seq": 1, "delta": [{ "k": 5 }, { "i": " Ann", "a": { "b": true } }] }));
    assert_eq!(op(&mut bob, "doc", "edit")["rev"], 1);
    bob.send(json!({ "t": "doc", "op": "edit", "id": id, "rev": 0, "cid": "b", "seq": 1, "delta": [{ "k": 5 }, { "i": "!" }] }));
    let e = op(&mut bob, "doc", "edit");
    assert_eq!((e["rev"].as_u64(), e["delta"].clone()), (Some(2), json!([{ "k": 9 }, { "i": "!" }])));
    // The same change sent again (its answer was lost) is not made twice.
    bob.send(json!({ "t": "doc", "op": "edit", "id": id, "rev": 0, "cid": "b", "seq": 1, "delta": [{ "k": 5 }, { "i": "!" }] }));
    // A cursor goes to the others, carried to the newest text.
    bob.send(json!({ "t": "doc", "op": "cursor", "id": id, "rev": 1, "from": 10, "to": 10 }));
    let c = op(&mut ann, "doc", "cursor");
    assert_eq!((c["name"].as_str(), c["at"].clone(), c["rev"].as_u64()), (Some("Bob"), json!([11, 11]), Some(2)));
    // A change that does not fit the text is refused, with the text as it is.
    bob.send(json!({ "t": "doc", "op": "edit", "id": id, "rev": 2, "cid": "b", "seq": 2, "delta": [{ "d": 99 }] }));
    let r = op(&mut bob, "doc", "rejected");
    assert_eq!((r["error"].as_str(), plain(&r["text"]).as_str()), (Some("doc.badEdit"), "Hello Ann!\n"));

    // A window that was away reads only what it missed; after a server restart, the whole text.
    let epoch = r["epoch"].clone();
    bob.send(json!({ "t": "doc", "op": "close", "id": id }));
    bob.send(json!({ "t": "doc", "op": "open", "id": id, "rev": 1, "epoch": epoch }));
    let o = op(&mut bob, "doc", "opened");
    assert!(o["text"].is_null() && o["edits"].as_array().unwrap().len() == 1, "{o}");
    bob.send(json!({ "t": "doc", "op": "open", "id": id, "rev": 1, "epoch": "another" }));
    assert_eq!(plain(&op(&mut bob, "doc", "opened")["text"]), "Hello Ann!\n");

    // A version, more text, and back again.
    ann.send(json!({ "t": "doc", "op": "keep", "id": id, "name": "First" }));
    op(&mut ann, "doc", "versionKept");
    ann.send(json!({ "t": "doc", "op": "edit", "id": id, "rev": 2, "cid": "a", "seq": 2, "delta": [{ "d": 6 }] }));
    assert_eq!(op(&mut bob, "doc", "edit")["rev"], 3);
    ann.send(json!({ "t": "doc", "op": "versions", "id": id }));
    let v = op(&mut ann, "doc", "versions")["versions"][0].clone();
    assert_eq!(v["name"], "First");
    ann.send(json!({ "t": "doc", "op": "version", "id": id, "version": v["id"] }));
    assert_eq!(plain(&op(&mut ann, "doc", "version")["text"]), "Hello Ann!\n");
    ann.send(json!({ "t": "doc", "op": "restore", "id": id, "version": v["id"] }));
    op(&mut ann, "doc", "restored");
    assert_eq!(op(&mut bob, "doc", "edit")["rev"], 4);
    ann.send(json!({ "t": "doc", "op": "versions", "id": id }));
    assert_eq!(op(&mut ann, "doc", "versions")["versions"].as_array().unwrap().len(), 2, "the text before it is kept too");

    // Taken back: the other window is shown out.
    ann.send(json!({ "t": "doc", "op": "share", "id": id, "everyone": "", "members": {} }));
    assert_eq!(op(&mut bob, "doc", "closed")["reason"], "doc.notShared");
    bob.send(json!({ "t": "doc", "op": "delete", "id": id }));
    assert_eq!(code(&mut bob), "doc.notFound");
    ann.send(json!({ "t": "doc", "op": "delete", "id": id }));
    assert_eq!(op(&mut ann, "doc", "deleted")["id"], id.as_str());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_document_is_there_after_a_restart() {
    let dir = temp_dir("docs");
    let go = || mymeet_server::start(mymeet_server::Options { data_dir: dir.clone(), web_root: None, port: Some(0), quiet: true, ephemeral: false, sip_port: Some(0), h323_port: Some(0), ai_url: None, listen: true }).unwrap();
    let run = go();
    let (mut ann, _, _) = team(run.port, "Ann");
    let id = new_doc(&mut ann, "Notes", "One\n");
    ann.send(json!({ "t": "doc", "op": "open", "id": id }));
    op(&mut ann, "doc", "opened");
    ann.send(json!({ "t": "doc", "op": "edit", "id": id, "rev": 0, "cid": "a", "seq": 1, "delta": [{ "k": 3 }, { "i": " 둘" }] }));
    op(&mut ann, "doc", "edit");
    std::thread::sleep(std::time::Duration::from_millis(2500));
    drop(ann);
    drop(run);
    let run = go();
    let (mut ann, _, _) = team(run.port, "Ann");
    ann.send(json!({ "t": "doc", "op": "open", "id": id, "rev": 1, "epoch": "old" }));
    let o = op(&mut ann, "doc", "opened");
    assert_eq!((plain(&o["text"]).as_str(), o["rev"].as_u64(), o["doc"]["title"].as_str()), ("One 둘\n", Some(1), Some("Notes")));
    drop(run);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_document_for_the_people_in_a_meeting() {
    let (port, dir, run) = server();
    let (mut ann, _, _) = team(port, "Ann");
    let (mut bob, _, _) = team(port, "Bob");
    let id = new_doc(&mut ann, "Minutes", "Hi\n");
    ann.send(json!({ "t": "doc", "op": "meeting", "id": id, "level": "edit" }));
    assert_eq!(code(&mut ann), "meeting.notIn");
    ann.send(json!({ "t": "create", "title": "Plan" }));
    let c = ann.expect("created")["code"].clone();
    ann.expect("joined");
    bob.send(json!({ "t": "join", "code": c }));
    bob.expect("joined");
    ann.send(json!({ "t": "doc", "op": "meeting", "id": id, "level": "edit" }));
    let i = op(&mut bob, "doc", "invited");
    assert_eq!((i["id"].as_str(), i["title"].as_str(), i["by"].as_str()), (Some(id.as_str()), Some("Minutes"), Some("Ann")));
    bob.send(json!({ "t": "doc", "op": "open", "id": id }));
    assert_eq!(op(&mut bob, "doc", "opened")["doc"]["can"], "edit");
    // Switched off by the administrator.
    admin_call(&run, "setConfig", json!({ "docs": false }));
    bob.send(json!({ "t": "doc", "op": "list" }));
    assert_eq!(code(&mut bob), "doc.off");
    let _ = std::fs::remove_dir_all(dir);
}

/// A short film as a browser's recorder writes it (no length, no index).
fn film() -> Vec<u8> {
    fn el(id: u32, body: &[u8]) -> Vec<u8> {
        let mut v: Vec<u8> = id.to_be_bytes().into_iter().skip_while(|b| *b == 0).collect();
        v.push(0x80 | body.len() as u8);
        v.extend_from_slice(body);
        v
    }
    fn open(id: u32) -> Vec<u8> {
        let mut v = id.to_be_bytes().to_vec();
        v.extend([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);
        v
    }
    let mut v = el(0x1A45_DFA3, &el(0x4282, b"webm"));
    v.extend(open(0x1853_8067));
    v.extend(el(0x1549_A966, &el(0x2AD7B1, &[0x0F, 0x42, 0x40])));
    let track = [el(0xD7, &[1]), el(0x83, &[1]), el(0x86, b"V_VP8"), el(0xE0, &[el(0xB0, &[5, 0]), el(0xBA, &[2, 0xD0])].concat())].concat();
    v.extend(el(0x1654_AE6B, &el(0xAE, &track)));
    for t in [0u16, 1000, 2000] {
        v.extend(open(0x1F43_B675));
        v.extend(el(0xE7, &t.to_be_bytes()));
        v.extend(el(0xA3, &[&[0x81, 0, 0, 0x80], &b"frame"[..]].concat()));
        v.extend(el(0xA3, &[&[0x81, 1, 0xF4, 0], &b"frame"[..]].concat()));
    }
    v
}

fn upload(port: u16, token: &str, title: &str, body: &[u8]) -> (u16, Value) {
    let (s, _, b) = http(port, "POST", &format!("/clips?title={title}"), &format!("X-Meet-Token: {token}\r\n"), body);
    (s, json_of(&b))
}

#[test]
fn a_clip_is_watched_shared_and_commented() {
    let (port, dir, run) = server();
    let (mut ann, _, ann_token) = team(port, "Ann");
    let (mut bob, bob_key, bob_token) = team(port, "Bob");
    assert_eq!(upload(port, "wrong", "x", &film()), (403, json!({ "error": "files.forbidden" })));
    assert_eq!(upload(port, &ann_token, "x", b"not a film").1["error"], "clip.badVideo");
    let (s, clip) = upload(port, &ann_token, "How%20to", &film());
    assert_eq!((s, clip["title"].as_str()), (200, Some("How to")));
    assert!(clip["ms"].as_u64().unwrap() >= 2500, "{clip}");
    let id = clip["id"].as_str().unwrap().to_string();
    let get = |q: &str, head: &str| http(port, "GET", &format!("/clips/{id}{q}"), head, b"");
    let (s, head, all) = get(&format!("?token={ann_token}"), "");
    assert!(s == 200 && head.contains("video/webm") && head.contains("Accept-Ranges: bytes"), "{head}");
    // Parts, for a player that jumps.
    let part = |r: &str| get(&format!("?token={ann_token}"), &format!("Range: bytes={r}\r\n"));
    let (s, head, p) = part("4-9");
    assert!(s == 206 && p == all[4..10] && head.contains(&format!("bytes 4-9/{}", all.len())), "{head}");
    assert_eq!(part("-3").2, all[all.len() - 3..]);
    assert_eq!(part("10-").2, all[10..]);
    assert_eq!(part("999999-").0, 416);
    // Nobody else has it yet.
    assert_eq!(get(&format!("?token={bob_token}"), "").0, 404);
    bob.send(json!({ "t": "clip", "op": "watch", "id": id }));
    assert_eq!(code(&mut bob), "clip.notFound");
    ann.send(json!({ "t": "clip", "op": "share", "id": id, "everyone": false, "link": true, "members": [bob_key] }));
    let c = op(&mut ann, "clip", "clip")["clip"].clone();
    let url = c["url"].as_str().unwrap().to_string();
    assert_eq!(get(&format!("?token={bob_token}"), "").2, all);
    bob.send(json!({ "t": "clip", "op": "watch", "id": id }));
    let seen = op(&mut bob, "clip", "clip")["clip"].clone();
    assert!(seen["views"] == 1 && seen["url"].is_null() && seen["members"].is_null(), "the link is its owner's: {seen}");
    bob.send(json!({ "t": "clip", "op": "comment", "id": id, "text": "Here!", "ms": 1500 }));
    let k = op(&mut bob, "clip", "clip")["clip"]["comments"][0].clone();
    assert_eq!((k["text"].as_str(), k["ms"].as_u64(), k["name"].as_str()), (Some("Here!"), Some(1500), Some("Bob")));
    bob.send(json!({ "t": "clip", "op": "rename", "id": id, "title": "Mine" }));
    assert_eq!(code(&mut bob), "clip.notYours");
    // The page of the link, without signing in; the film by its key.
    let (s, _, page) = http(port, "GET", &url, "", b"");
    let page = String::from_utf8(page).unwrap();
    assert!(s == 200 && page.contains("How to") && !page.contains("{{"), "{page}");
    let key = url.split("k=").nth(1).unwrap();
    assert_eq!(get(&format!("?key={key}"), "").0, 200);
    ann.send(json!({ "t": "clip", "op": "poster", "id": id, "data": "/9j/4AAQ" }));
    assert_eq!(op(&mut ann, "clip", "clip")["clip"]["poster"], true);
    assert_eq!(get(&format!(".jpg?key={key}"), "").2, [0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10]);
    ann.send(json!({ "t": "clip", "op": "share", "id": id, "everyone": false, "link": false, "members": [] }));
    op(&mut ann, "clip", "clip");
    assert_eq!((get(&format!("?key={key}"), "").0, http(port, "GET", &url, "", b"").0), (404, 404), "the link is off");
    // The console lists it, and the limits hold.
    assert_eq!(admin_call(&run, "clips", json!({}))[0]["title"], "How to");
    admin_call(&run, "setConfig", json!({ "clips": false }));
    assert_eq!(upload(port, &ann_token, "x", &film()).1["error"], "clip.off");
    admin_call(&run, "setConfig", json!({ "clips": true }));
    ann.send(json!({ "t": "clip", "op": "delete", "id": id }));
    op(&mut ann, "clip", "deleted");
    assert_eq!(get(&format!("?token={ann_token}"), "").0, 404);
    assert_eq!(std::fs::read_dir(dir.join("clips")).unwrap().count(), 0, "its files are gone");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn old_things_go_but_held_ones_stay() {
    let (port, dir, run) = server();
    let (mut ann, ann_key, ann_token) = team(port, "Ann");
    let (mut bob, _, bob_token) = team(port, "Bob");
    ann.send(json!({ "t": "team", "op": "create", "name": "Plans", "public": true }));
    let ch = op(&mut ann, "team", "channel")["channel"]["id"].as_u64().unwrap();
    bob.send(json!({ "t": "team", "op": "join", "channel": ch }));
    for (w, text) in [(&mut ann, "from Ann"), (&mut bob, "from Bob")] {
        w.send(json!({ "t": "team", "op": "send", "channel": ch, "text": text }));
        w.expect_where(|v| v["op"] == "msg" && v["msg"]["text"] == text);
    }
    let (a, b) = (upload(port, &ann_token, "a", &film()).1, upload(port, &bob_token, "b", &film()).1);
    // All of it ten days old.
    {
        let mut st = run.hub.state.lock().unwrap();
        let old = now_ms() - 10 * DAY;
        st.clips.iter_mut().for_each(|c| c.at = old);
        st.team.channels.iter_mut().for_each(|c| c.messages.iter_mut().for_each(|m| m.at = old));
    }
    let due = |days: u64| admin_call(&run, "retention", json!({ "keepTeamChatDays": days, "keepClipsDays": days }))["due"].clone();
    assert_eq!((due(0)["clips"].as_u64(), due(30)["clips"].as_u64(), due(5)["clips"].as_u64(), due(5)["messages"].as_u64()), (Some(0), Some(0), Some(2), Some(2)));
    // Ann is held: what she made stays, whatever the rules or she herself want.
    assert_eq!(admin::call(&run.hub, "addHold", &json!({ "kind": "person", "target": "nobody" }), "test"), Err("hold.noTarget".into()));
    let h = admin_call(&run, "addHold", json!({ "kind": "person", "target": ann_key, "reason": "Case 12" }));
    assert_eq!(admin::call(&run.hub, "addHold", &json!({ "kind": "person", "target": ann_key }), "test"), Err("hold.exists".into()));
    assert_eq!((due(5)["clips"].as_u64(), due(5)["messages"].as_u64()), (Some(1), Some(1)));
    ann.send(json!({ "t": "clip", "op": "delete", "id": a["id"] }));
    assert_eq!(code(&mut ann), "hold.kept");
    assert_eq!(admin::call(&run.hub, "deleteClip", &json!({ "id": a["id"] }), "test"), Err("hold.kept".into()));
    admin_call(&run, "setConfig", json!({ "keepTeamChatDays": 5, "keepClipsDays": 5 }));
    let gone = |v: &Value| v["t"] == "team" && v["op"] == "expired";
    let end = std::time::Instant::now() + std::time::Duration::from_secs(75);
    loop {
        let all = bob.drain();
        if all.iter().any(gone) {
            break;
        }
        assert!(std::time::Instant::now() < end, "the rules did not run");
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let left: Vec<Value> = admin_call(&run, "clips", json!({})).as_array().unwrap().clone();
    assert!(left.len() == 1 && left[0]["id"] == a["id"] && left[0]["held"] == true && left[0]["id"] != b["id"], "{left:?}");
    {
        let st = run.hub.state.lock().unwrap();
        let texts: Vec<&str> = st.team.channels.iter().flat_map(|c| &c.messages).map(|m| m.text.as_str()).collect();
        assert_eq!(texts, ["from Ann"]);
    }
    // Lifted: the owner may delete again; all of it is in the record.
    admin_call(&run, "liftHold", json!({ "id": h["id"] }));
    ann.send(json!({ "t": "clip", "op": "delete", "id": a["id"] }));
    op(&mut ann, "clip", "deleted");
    let view = admin_call(&run, "retention", json!({}));
    let what: Vec<&str> = view["log"].as_array().unwrap().iter().map(|e| e["what"].as_str().unwrap()).collect();
    assert!(view["holds"].as_array().unwrap().is_empty() && what == ["holdLifted", "clips", "messages", "holdAdded"], "{what:?}");
    let _ = std::fs::remove_dir_all(dir);
}
