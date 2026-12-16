//! The hub's side of documents written together (docs.rs) and of clips (clips.rs): who may do what,
//! and who hears of it.

use crate::clips::{Clip, Comment};
use crate::config::{now_ms, Config};
use crate::docs::{Delta, Doc, Kept, Open, Version};
use crate::hub::{b, clean, n, s, Hub, State};
use serde_json::{json, Value};
use std::path::PathBuf;

/// A version is kept by itself when a document was changed for this long.
const VERSION_MS: u64 = 10 * 60_000;

impl Hub {
    fn to_all_teams(st: &State, v: &Value) {
        for c in st.clients.values().filter(|c| c.team_key.is_some()) {
            Self::send(st, c.id, v);
        }
    }

    fn name_of(st: &State, id: u64) -> String {
        let c = &st.clients[&id];
        c.team_key.as_ref().and_then(|k| st.team.users.get(k)).map(|u| u.name.clone()).filter(|x| !x.is_empty()).unwrap_or_else(|| c.name.clone())
    }

    /// The people a list names, as far as the server knows them, without the owner.
    fn known_people<'a>(st: &State, owner: &str, keys: impl Iterator<Item = &'a String>) -> Vec<String> {
        keys.filter(|k| *k != owner && st.team.users.contains_key(*k)).take(500).cloned().collect()
    }

    // ───────── documents

    pub(crate) fn save_docs(&self, st: &State) {
        let _ = crate::store::write(&self.data_dir.join("docs.json"), &serde_json::to_string(&st.docs).unwrap_or_default());
    }

    fn doc_path(&self, id: &str) -> PathBuf {
        self.data_dir.join("docs").join(format!("{id}.json"))
    }

    fn versions_path(&self, id: &str) -> PathBuf {
        self.data_dir.join("docs").join(format!("{id}.v.json"))
    }

    /// Every file of the documents, written again (into a database just chosen).
    pub(crate) fn move_docs(&self, st: &State) {
        for d in &st.docs {
            for path in [self.doc_path(&d.id), self.versions_path(&d.id)] {
                if let Some(text) = crate::store::read(&path) {
                    let _ = crate::store::write(&path, &text);
                }
            }
        }
    }

    /// Writes what was changed since the last time, keeps a version now and then, and lets go of
    /// documents nobody has open. Once a second.
    pub(crate) fn flush_docs(&self, st: &mut State) {
        if st.open_docs.is_empty() {
            return;
        }
        let now = now_ms();
        let mut listed = false;
        let mut open = std::mem::take(&mut st.open_docs);
        open.retain(|id, o| {
            if o.dirty {
                if crate::store::write(&self.doc_path(id), &serde_json::to_string(&o.kept()).unwrap_or_default()).is_err() {
                    self.log.warn(format!("The document {id} could not be written"));
                    return true;
                }
                o.dirty = false;
                listed = true;
            }
            if o.unversioned && (o.viewers.is_empty() || o.version_at + VERSION_MS <= now) {
                let by = st.docs.iter().find(|d| d.id == *id).map(|d| d.by.clone()).unwrap_or_default();
                self.keep_version(st, id, o, &by, "");
            }
            !o.viewers.is_empty()
        });
        st.open_docs = open;
        if listed {
            self.save_docs(st);
        }
    }

    fn versions(&self, id: &str) -> Vec<Version> {
        crate::store::load(&self.versions_path(id))
    }

    fn keep_version(&self, st: &State, id: &str, o: &mut Open, by: &str, name: &str) {
        let mut all = self.versions(id);
        let next = all.iter().map(|v| v.id).max().unwrap_or(0) + 1;
        all.push(Version { id: next, at: now_ms(), by: by.into(), name: name.into(), chars: o.text.len(), text: o.text.json() });
        // The oldest without a name goes first. (A held document keeps them all.)
        let held = st.docs.iter().any(|d| d.id == id && st.holds.doc(d));
        while all.len() > crate::docs::MAX_VERSIONS && !held {
            let i = all.iter().position(|v| v.name.is_empty()).unwrap_or(0);
            all.remove(i);
        }
        let _ = crate::store::write(&self.versions_path(id), &serde_json::to_string(&all).unwrap_or_default());
        (o.unversioned, o.version_at) = (false, now_ms());
    }

    fn doc_people(st: &State, o: &Open) -> Value {
        Value::Array(o.viewers.iter().filter(|(id, _)| st.clients.contains_key(id)).map(|(id, at)| json!({ "id": id, "name": Self::name_of(st, *id), "at": [at.0, at.1] })).collect())
    }

    fn to_doc(st: &State, id: &str, v: &Value, but: u64) {
        let Some(o) = st.open_docs.get(id) else { return };
        for c in o.viewers.keys().filter(|c| **c != but) {
            Self::send(st, *c, v);
        }
    }

    fn doc_people_changed(st: &State, id: &str) {
        if let Some(o) = st.open_docs.get(id) {
            Self::to_doc(st, id, &json!({ "t": "doc", "op": "people", "id": id, "people": Self::doc_people(st, o) }), 0);
        }
    }

    /// A window closed a document (or is gone; "": all of them).
    pub(crate) fn doc_leave(st: &mut State, id: u64, doc: &str) {
        let left: Vec<String> = st.open_docs.iter_mut().filter(|(d, _)| doc.is_empty() || *d == doc).filter_map(|(d, o)| o.viewers.remove(&id).map(|_| d.clone())).collect();
        for d in left {
            Self::doc_people_changed(st, &d);
        }
    }

    fn doc_open(&self, st: &mut State, id: u64, did: &str) {
        if !st.open_docs.contains_key(did) {
            let kept: Kept = crate::store::load(&self.doc_path(did));
            st.open_docs.insert(did.to_string(), Open::new(&kept, now_ms()));
        }
        if let Some(o) = st.open_docs.get_mut(did) {
            o.viewers.entry(id).or_insert((0, 0));
        }
    }

    /// The whole text (or, for a window that was here a moment ago, only what came since).
    fn doc_opened(st: &State, id: u64, me: &str, did: &str, v: &Value) {
        let (Some(o), Some(d)) = (st.open_docs.get(did), st.docs.iter().find(|d| d.id == did)) else { return };
        let since = if s(v, "epoch") == o.epoch { o.since(n(v, "rev")) } else { None };
        let mut out = json!({ "t": "doc", "op": "opened", "id": did, "doc": d.view(me), "rev": o.rev, "epoch": o.epoch, "people": Self::doc_people(st, o) });
        match since {
            Some(list) => out["edits"] = json!(list.iter().map(|d| d.json()).collect::<Vec<_>>()),
            None => out["text"] = o.text.json(),
        }
        Self::send(st, id, &out);
    }

    /// A change goes out to everyone who has the document open.
    fn doc_change(&self, st: &mut State, did: &str, done: crate::docs::Done, by: &str) {
        let chars = st.open_docs.get(did).map_or(0, |o| o.text.len().saturating_sub(1));
        if let Some(d) = st.docs.iter_mut().find(|d| d.id == did) {
            (d.at, d.by, d.chars) = (now_ms(), by.to_string(), chars);
        }
        let mut msg = done.json();
        msg["t"] = json!("doc");
        msg["op"] = json!("edit");
        msg["id"] = json!(did);
        Self::to_doc(st, did, &msg, 0);
    }

    /// doc {op: list | create | open | close | edit | cursor | rename | share | meeting | delete |
    /// versions | version | keep | restore}
    pub(crate) fn doc_msg(&self, st: &mut State, cfg: &Config, id: u64, v: &Value) {
        let Some(me) = st.clients[&id].team_key.clone() else { return Self::error(st, id, "team.notOpen") };
        if !cfg.docs || !Self::policy_for(st, id).docs {
            return Self::error(st, id, "doc.off");
        }
        let op = s(v, "op");
        let did = s(v, "id");
        if op == "list" {
            let list: Vec<Value> = st.docs.iter().filter(|d| d.level(&me) > 0).map(|d| d.view(&me)).collect();
            return Self::send(st, id, &json!({ "t": "doc", "op": "list", "docs": list }));
        }
        let name = Self::name_of(st, id);
        if op == "create" {
            return self.doc_create(st, id, &me, &name, v);
        }
        let Some(i) = st.docs.iter().position(|d| d.id == did && d.level(&me) > 0) else { return Self::error(st, id, "doc.notFound") };
        let level = st.docs[i].level(&me);
        let least = match op.as_str() {
            "open" | "close" | "cursor" | "versions" | "version" => 1,
            "edit" | "rename" | "keep" | "restore" => 2,
            _ => 3,
        };
        if level < least {
            return Self::error(st, id, if least == 2 { "doc.readOnly" } else { "doc.notYours" });
        }
        match op.as_str() {
            "open" => {
                self.doc_open(st, id, &did);
                Self::doc_opened(st, id, &me, &did, v);
                Self::doc_people_changed(st, &did);
            }
            "close" => Self::doc_leave(st, id, &did),
            "edit" => {
                let cid = clean(&s(v, "cid"), 40);
                let (rev, seq) = (n(v, "rev"), n(v, "seq"));
                let Some(o) = st.open_docs.get_mut(&did).filter(|o| o.viewers.contains_key(&id)) else { return Self::error(st, id, "doc.notOpen") };
                let change = v.get("delta").and_then(Delta::parse).ok_or("doc.badEdit");
                match change.and_then(|c| o.edit(rev, &cid, seq, c, id)) {
                    Ok(Some(done)) => self.doc_change(st, &did, done, &name),
                    Ok(None) => {}
                    Err(e) => {
                        // The window's text is not the server's any more: it reads it again.
                        let msg = json!({ "t": "doc", "op": "rejected", "id": did, "error": e, "text": o.text.json(), "rev": o.rev, "epoch": o.epoch });
                        Self::send(st, id, &msg);
                    }
                }
            }
            "cursor" => {
                let Some(o) = st.open_docs.get_mut(&did) else { return };
                let (mut from, mut to) = (n(v, "from") as usize, n(v, "to") as usize);
                // Said against an older text: carried over what came since.
                for d in o.since(n(v, "rev")).unwrap_or_default() {
                    (from, to) = (crate::docs::moved(&d.delta, from), crate::docs::moved(&d.delta, to));
                }
                let most = o.text.len();
                (from, to) = (from.min(most), to.min(most));
                let rev = o.rev;
                let Some(at) = o.viewers.get_mut(&id) else { return };
                *at = (from, to);
                Self::to_doc(st, &did, &json!({ "t": "doc", "op": "cursor", "id": did, "who": id, "name": name, "at": [from, to], "rev": rev }), id);
            }
            "rename" => {
                st.docs[i].title = clean(&s(v, "title"), 120);
                self.save_docs(st);
                let title = st.docs[i].title.clone();
                let msg = json!({ "t": "doc", "op": "renamed", "id": did, "title": title });
                Self::to_doc(st, &did, &msg, id);
                Self::send(st, id, &msg);
                Self::to_all_teams(st, &json!({ "t": "doc", "op": "changed" }));
            }
            "share" | "meeting" => self.doc_share(st, id, i, &me, &name, v),
            "delete" => {
                if st.holds.doc(&st.docs[i]) {
                    return Self::error(st, id, "hold.kept");
                }
                self.doc_remove(st, &did);
                Self::send(st, id, &json!({ "t": "doc", "op": "deleted", "id": did }));
            }
            "versions" => {
                let list: Vec<Value> = self.versions(&did).iter().rev().map(|x| json!({ "id": x.id, "at": x.at, "by": x.by, "name": x.name, "chars": x.chars.saturating_sub(1) })).collect();
                Self::send(st, id, &json!({ "t": "doc", "op": "versions", "id": did, "versions": list }));
            }
            "version" => match self.versions(&did).into_iter().find(|x| x.id == n(v, "version")) {
                Some(x) => Self::send(st, id, &json!({ "t": "doc", "op": "version", "id": did, "version": x.id, "text": x.text, "at": x.at, "by": x.by })),
                None => Self::error(st, id, "doc.noVersion"),
            },
            "keep" => {
                let Some(mut o) = st.open_docs.remove(&did) else { return Self::error(st, id, "doc.notOpen") };
                self.keep_version(st, &did, &mut o, &name, &clean(&s(v, "name"), 80));
                st.open_docs.insert(did.clone(), o);
                Self::send(st, id, &json!({ "t": "doc", "op": "versionKept", "id": did }));
            }
            "restore" => self.doc_restore(st, id, &did, &name, n(v, "version")),
            _ => Self::error(st, id, "bad"),
        }
    }

    fn doc_create(&self, st: &mut State, id: u64, me: &str, name: &str, v: &Value) {
        if st.docs.iter().filter(|d| d.owner == me).count() >= crate::docs::PER_PERSON {
            return Self::error(st, id, "doc.tooMany");
        }
        let now = now_ms();
        let given = v.get("text").and_then(Delta::parse).unwrap_or_default();
        let text = if given.is_empty() { Delta(vec![crate::docs::Step::Insert(vec![10], Default::default())]) } else { given };
        let text = match Delta::default().apply(&text) {
            Ok(t) => t,
            Err(e) => return Self::error(st, id, e),
        };
        let doc = Doc { id: crate::media::new_id(), title: clean(&s(v, "title"), 120), owner: me.into(), owner_name: name.into(), created_at: now, at: now, by: name.into(), chars: text.len().saturating_sub(1), ..Default::default() };
        if crate::store::write(&self.doc_path(&doc.id), &json!({ "rev": 0, "text": text.json() }).to_string()).is_err() {
            return Self::error(st, id, "files.disk");
        }
        let view = doc.view(me);
        self.log.info(format!("{name} made the document \"{}\"", doc.title));
        st.docs.push(doc);
        self.save_docs(st);
        Self::send(st, id, &json!({ "t": "doc", "op": "created", "doc": view }));
        Self::to_all_teams(st, &json!({ "t": "doc", "op": "changed" }));
    }

    /// share {everyone, members: {key: view | edit}}; meeting {level}: everyone in the sender's
    /// meeting may open it now, and hears of it.
    fn doc_share(&self, st: &mut State, id: u64, i: usize, me: &str, name: &str, v: &Value) {
        let did = st.docs[i].id.clone();
        if s(v, "op") == "share" {
            let level = |x: &str| if matches!(x, "view" | "edit") { x.to_string() } else { String::new() };
            let given: std::collections::BTreeMap<String, String> = v.get("members").and_then(|m| serde_json::from_value(m.clone()).ok()).unwrap_or_default();
            let keep = Self::known_people(st, me, given.keys());
            st.docs[i].everyone = level(&s(v, "everyone"));
            st.docs[i].members = given.into_iter().filter(|(k, l)| keep.contains(k) && !level(l).is_empty()).collect();
        } else {
            let Some(m) = st.clients[&id].meeting.as_ref().and_then(|c| st.meetings.get(c)) else { return Self::error(st, id, "meeting.notIn") };
            let there: Vec<u64> = m.people.values().filter(|p| !p.waiting && p.id != id).map(|p| p.id).collect();
            let may = if s(v, "level") == "view" { "view" } else { "edit" };
            let title = st.docs[i].title.clone();
            for p in &there {
                let Some(k) = st.clients.get(p).and_then(|c| c.team_key.clone()) else { continue };
                if st.docs[i].level(&k) < crate::docs::level_of(may) {
                    st.docs[i].members.insert(k, may.into());
                }
                Self::send(st, *p, &json!({ "t": "doc", "op": "invited", "id": did, "title": title, "by": name }));
            }
        }
        self.save_docs(st);
        // Whoever may not read it any more is shown out; the others learn what they may do.
        let open: Vec<u64> = st.open_docs.get(&did).map(|o| o.viewers.keys().copied().collect()).unwrap_or_default();
        for c in open {
            let Some(k) = st.clients.get(&c).and_then(|c| c.team_key.clone()) else { continue };
            if st.docs[i].level(&k) == 0 {
                Self::doc_leave(st, c, &did);
                Self::send(st, c, &json!({ "t": "doc", "op": "closed", "id": did, "reason": "doc.notShared" }));
            } else {
                Self::send(st, c, &json!({ "t": "doc", "op": "access", "id": did, "doc": st.docs[i].view(&k) }));
            }
        }
        Self::send(st, id, &json!({ "t": "doc", "op": "shared", "doc": st.docs[i].view(me) }));
        Self::to_all_teams(st, &json!({ "t": "doc", "op": "changed" }));
    }

    fn doc_restore(&self, st: &mut State, id: u64, did: &str, name: &str, version: u64) {
        let Some(old) = self.versions(did).into_iter().find(|x| x.id == version).and_then(|x| Delta::parse(&x.text)) else { return Self::error(st, id, "doc.noVersion") };
        let Some(mut o) = st.open_docs.remove(did) else { return Self::error(st, id, "doc.notOpen") };
        // The text as it is now can be had back too.
        if o.unversioned {
            self.keep_version(st, did, &mut o, name, "");
        }
        let change = o.text.diff(&old);
        let rev = o.rev;
        let done = if change.is_empty() { Ok(None) } else { o.edit(rev, "", 0, change, id) };
        st.open_docs.insert(did.to_string(), o);
        match done {
            Ok(Some(d)) => self.doc_change(st, did, d, name),
            Ok(None) => {}
            Err(e) => return Self::error(st, id, e),
        }
        Self::send(st, id, &json!({ "t": "doc", "op": "restored", "id": did }));
    }

    /// A document goes, with its versions; whoever has it open is told.
    pub(crate) fn doc_remove(&self, st: &mut State, did: &str) {
        Self::to_doc(st, did, &json!({ "t": "doc", "op": "closed", "id": did, "reason": "doc.deleted" }), 0);
        st.open_docs.remove(did);
        if let Some(i) = st.docs.iter().position(|d| d.id == did) {
            let d = st.docs.remove(i);
            self.log.info(format!("The document \"{}\" was deleted", d.title));
        }
        crate::store::remove(&self.doc_path(did));
        crate::store::remove(&self.versions_path(did));
        self.save_docs(st);
        Self::to_all_teams(st, &json!({ "t": "doc", "op": "changed" }));
    }

    // ───────── clips

    pub(crate) fn save_clips(&self, st: &State) {
        let _ = crate::store::write(&self.data_dir.join("clips.json"), &serde_json::to_string(&st.clips).unwrap_or_default());
    }

    pub(crate) fn clip_file(&self, id: &str, ending: &str) -> PathBuf {
        self.data_dir.join("clips").join(format!("{id}.{ending}"))
    }

    pub(crate) fn clip_bytes(st: &State) -> u64 {
        st.clips.iter().map(|c| c.bytes).sum()
    }

    /// Whether this window may put a clip of so many bytes on the server; who it is then.
    pub(crate) fn clip_may(&self, token: &str, len: u64) -> Result<String, &'static str> {
        let cfg = self.cfg();
        let st = self.state.lock().unwrap();
        let c = st.clients.values().find(|c| crate::config::same(&c.token, token)).ok_or("files.forbidden")?;
        let key = c.team_key.clone().ok_or("team.notOpen")?;
        if !cfg.clips || !Self::policy_for(&st, c.id).clips {
            return Err("clip.off");
        }
        if len > cfg.max_clip_mb * 1_048_576 {
            return Err("clip.tooLarge");
        }
        if Self::clip_bytes(&st) + len > cfg.max_clips_gb * 1_073_741_824 {
            return Err("clip.noSpace");
        }
        if st.clips.iter().filter(|x| x.owner == key).count() >= crate::clips::PER_PERSON {
            return Err("clip.tooMany");
        }
        Ok(key)
    }

    /// The video is there: the clip is listed, and its maker sees it.
    pub(crate) fn clip_add(&self, owner: &str, cid: &str, title: &str, bytes: u64, ms: u64) -> Value {
        let mut st = self.state.lock().unwrap();
        let name = st.team.users.get(owner).map(|u| u.name.clone()).unwrap_or_default();
        let title = match clean(title, 120) {
            x if x.is_empty() => format!("{name} · {}", crate::model::iso(now_ms()).get(..10).unwrap_or("")),
            x => x,
        };
        let c = Clip { id: cid.into(), title, owner: owner.into(), owner_name: name, at: now_ms(), bytes, ms, key: crate::config::new_salt(), ..Default::default() };
        self.log.info(format!("{} put the clip \"{}\" on the server ({} KB)", c.owner_name, c.title, bytes / 1024));
        let view = c.view(owner);
        st.clips.push(c);
        self.save_clips(&st);
        Self::to_all_teams(&st, &json!({ "t": "clip", "op": "changed" }));
        view
    }

    /// A clip this request may have: by its window's token, or by the link's key while the link is on.
    pub(crate) fn clip_for(&self, cid: &str, token: &str, key: &str) -> Option<Clip> {
        let st = self.state.lock().unwrap();
        let c = st.clips.iter().find(|c| c.id == cid)?;
        let by_link = c.link && !key.is_empty() && crate::config::same(&c.key, key);
        let by_window = || !token.is_empty() && st.clients.values().find(|x| crate::config::same(&x.token, token)).and_then(|x| x.team_key.as_deref()).is_some_and(|k| c.opens(k));
        (self.cfg().clips && (by_link || by_window())).then(|| c.clone())
    }

    /// Someone opened the clip's page (by its link).
    pub(crate) fn clip_seen(&self, cid: &str) {
        let mut st = self.state.lock().unwrap();
        if let Some(c) = st.clips.iter_mut().find(|c| c.id == cid) {
            c.views += 1;
            self.save_clips(&st);
        }
    }

    pub(crate) fn clip_remove(&self, st: &mut State, cid: &str) {
        if let Some(i) = st.clips.iter().position(|c| c.id == cid) {
            let c = st.clips.remove(i);
            self.log.info(format!("The clip \"{}\" was deleted", c.title));
            for ending in ["webm", "jpg"] {
                let _ = std::fs::remove_file(self.clip_file(cid, ending));
            }
            self.save_clips(st);
            Self::to_all_teams(st, &json!({ "t": "clip", "op": "changed" }));
        }
    }

    /// clip {op: list | watch | rename | poster | share | comment | commentDelete | delete}
    pub(crate) fn clip_msg(&self, st: &mut State, cfg: &Config, id: u64, v: &Value) {
        let Some(me) = st.clients[&id].team_key.clone() else { return Self::error(st, id, "team.notOpen") };
        if !cfg.clips {
            return Self::error(st, id, "clip.off");
        }
        let op = s(v, "op");
        if op == "list" {
            let list: Vec<Value> = st.clips.iter().rev().filter(|c| c.opens(&me)).map(|c| c.view(&me)).collect();
            return Self::send(st, id, &json!({ "t": "clip", "op": "list", "clips": list }));
        }
        let cid = s(v, "id");
        let Some(i) = st.clips.iter().position(|c| c.id == cid && c.opens(&me)) else { return Self::error(st, id, "clip.notFound") };
        let mine = st.clips[i].owner == me;
        if !mine && !matches!(op.as_str(), "watch" | "comment" | "commentDelete") {
            return Self::error(st, id, "clip.notYours");
        }
        match op.as_str() {
            "watch" => {
                if !mine {
                    st.clips[i].views += 1;
                }
            }
            "rename" => {
                let title = clean(&s(v, "title"), 120);
                if !title.is_empty() {
                    st.clips[i].title = title;
                }
            }
            "poster" => {
                use base64::Engine;
                let data = base64::engine::general_purpose::STANDARD.decode(s(v, "data")).unwrap_or_default();
                if !data.starts_with(&[0xFF, 0xD8, 0xFF]) || data.len() > 400_000 {
                    return Self::error(st, id, "bad");
                }
                if std::fs::write(self.clip_file(&cid, "jpg"), data).is_err() {
                    return Self::error(st, id, "files.disk");
                }
                st.clips[i].poster = true;
            }
            "share" => {
                let given: Vec<String> = v.get("members").and_then(|m| serde_json::from_value(m.clone()).ok()).unwrap_or_default();
                let members = Self::known_people(st, &me, given.iter()).into_iter().collect();
                let c = &mut st.clips[i];
                // The link turned off and on again is another one: the old one stays dead.
                if c.link && !b(v, "link") {
                    c.key = crate::config::new_salt();
                }
                (c.everyone, c.link, c.members) = (b(v, "everyone"), b(v, "link"), members);
            }
            "comment" => {
                let text = clean(&s(v, "text"), 1000);
                if text.is_empty() {
                    return Self::error(st, id, "bad");
                }
                let name = Self::name_of(st, id);
                let c = &mut st.clips[i];
                if c.comments.len() >= crate::clips::MAX_COMMENTS {
                    return Self::error(st, id, "clip.tooManyComments");
                }
                c.next += 1;
                c.comments.push(Comment { id: c.next, from: me.clone(), name, text, at: now_ms(), ms: n(v, "ms").min(c.ms) });
            }
            "commentDelete" => {
                if st.holds.clip(&st.clips[i]) {
                    return Self::error(st, id, "hold.kept");
                }
                let k = n(v, "comment");
                st.clips[i].comments.retain(|x| x.id != k || !(mine || x.from == me));
            }
            "delete" => {
                if st.holds.clip(&st.clips[i]) {
                    return Self::error(st, id, "hold.kept");
                }
                self.clip_remove(st, &cid);
                return Self::send(st, id, &json!({ "t": "clip", "op": "deleted", "id": cid }));
            }
            _ => return Self::error(st, id, "bad"),
        }
        self.save_clips(st);
        Self::send(st, id, &json!({ "t": "clip", "op": "clip", "clip": st.clips[i].view(&me) }));
        Self::to_all_teams(st, &json!({ "t": "clip", "op": "changed" }));
    }
}
