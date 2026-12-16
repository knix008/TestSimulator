//! Documents several people write at once. A document is a run of text with attributes (bold, a
//! heading, a list …); a change is a list of steps over it: keep so many characters (perhaps with
//! other attributes), insert some, delete some. The server puts the changes in one order: a change
//! made against an older revision is first carried over what came in between (`transform`), so
//! everyone ends with the same text whoever was faster. Lengths are UTF-16 units, as in a browser.
//!
//! docs.json lists the documents; the text is in docs/<id>.json, its kept versions in docs/<id>.v.json.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};

pub const PER_PERSON: usize = 500;
/// The longest document (UTF-16 units).
pub const MAX_LEN: usize = 1_000_000;
pub const MAX_VERSIONS: usize = 50;
/// Changes remembered for windows that were away for a moment.
const LOG: usize = 2000;

pub type Attrs = BTreeMap<String, Value>;

#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    Keep(usize, Attrs),
    Insert(Vec<u16>, Attrs),
    Delete(usize),
}

impl Step {
    fn len(&self) -> usize {
        match self {
            Step::Keep(n, _) | Step::Delete(n) => *n,
            Step::Insert(t, _) => t.len(),
        }
    }

    /// The first `n` units of it, and what is left.
    fn split(self, n: usize) -> (Step, Option<Step>) {
        if n >= self.len() {
            return (self, None);
        }
        match self {
            Step::Keep(l, a) => (Step::Keep(n, a.clone()), Some(Step::Keep(l - n, a))),
            Step::Delete(l) => (Step::Delete(n), Some(Step::Delete(l - n))),
            Step::Insert(mut t, a) => {
                let rest = t.split_off(n);
                (Step::Insert(t, a.clone()), Some(Step::Insert(rest, a)))
            }
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Delta(pub Vec<Step>);

/// Takes a delta's steps in pieces of any length.
struct Steps {
    list: VecDeque<Step>,
}

impl Steps {
    fn new(d: &Delta) -> Steps {
        Steps { list: d.0.iter().cloned().collect() }
    }
    fn peek(&self) -> Option<&Step> {
        self.list.front()
    }
    fn take(&mut self, n: usize) -> Option<Step> {
        let (first, rest) = self.list.pop_front()?.split(n);
        if let Some(r) = rest {
            self.list.push_front(r);
        }
        Some(first)
    }
}

/// Whether an attribute may be on text, with this value (null takes it away).
fn attr_ok(k: &str, v: &Value) -> bool {
    let colour = |v: &Value| v.as_str().is_some_and(|c| c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit()));
    match k {
        "b" | "i" | "u" | "s" | "c" | "quote" | "pre" => v == true,
        "link" => v.as_str().is_some_and(|l| l.len() <= 2000 && !l.chars().any(char::is_control) && ["http://", "https://", "mailto:"].iter().any(|p| l.starts_with(p))),
        "fg" | "bg" => colour(v),
        "h" => v.as_u64().is_some_and(|n| (1..=3).contains(&n)),
        "list" => v.as_str().is_some_and(|x| ["bullet", "number", "check", "checked"].contains(&x)),
        "align" => v.as_str().is_some_and(|x| ["center", "right"].contains(&x)),
        "indent" => v.as_u64().is_some_and(|n| (1..=6).contains(&n)),
        _ => false,
    }
}

impl Delta {
    /// From a window: [{"i": text, "a": attributes} | {"k": n, "a": …} | {"d": n}]; None: not one.
    pub fn parse(v: &Value) -> Option<Delta> {
        let list = v.as_array().filter(|l| l.len() <= 20_000)?;
        let mut out = Delta::default();
        for x in list {
            let attrs: Attrs = match x.get("a") {
                None | Some(Value::Null) => Attrs::new(),
                Some(a) => a.as_object()?.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
            };
            if let Some(t) = x.get("i").and_then(|t| t.as_str()) {
                if attrs.iter().any(|(k, v)| !attr_ok(k, v)) || t.chars().any(|c| c.is_control() && c != '\n' && c != '\t') {
                    return None;
                }
                out.push(Step::Insert(t.encode_utf16().collect(), attrs));
            } else if let Some(n) = x.get("k").and_then(|n| n.as_u64()).filter(|n| *n <= MAX_LEN as u64) {
                if attrs.iter().any(|(k, v)| !((v.is_null() && attr_ok_name(k)) || attr_ok(k, v))) {
                    return None;
                }
                out.push(Step::Keep(n as usize, attrs));
            } else {
                let n = x.get("d").and_then(|n| n.as_u64()).filter(|n| *n <= MAX_LEN as u64)?;
                out.push(Step::Delete(n as usize));
            }
        }
        Some(out)
    }

    pub fn json(&self) -> Value {
        Value::Array(
            self.0
                .iter()
                .map(|s| {
                    let (mut v, a) = match s {
                        Step::Insert(t, a) => (json!({ "i": String::from_utf16_lossy(t) }), Some(a)),
                        Step::Keep(n, a) => (json!({ "k": n }), Some(a)),
                        Step::Delete(n) => (json!({ "d": n }), None),
                    };
                    if let Some(a) = a.filter(|a| !a.is_empty()) {
                        v["a"] = json!(a);
                    }
                    v
                })
                .collect(),
        )
    }

    /// Adds a step, joined to the last one where they are alike (an insert goes before a delete at
    /// the same place, so equal changes look the same).
    pub fn push(&mut self, s: Step) {
        if s.len() == 0 {
            return;
        }
        match (self.0.last_mut(), &s) {
            (Some(Step::Delete(n)), Step::Delete(m)) => *n += m,
            (Some(Step::Keep(n, a)), Step::Keep(m, b)) if a == b => *n += m,
            (Some(Step::Insert(t, a)), Step::Insert(u, b)) if a == b => t.extend_from_slice(u),
            (Some(Step::Delete(_)), Step::Insert(..)) => {
                let Some(d) = self.0.pop() else { return };
                self.push(s);
                self.0.push(d);
            }
            _ => self.0.push(s),
        }
    }

    /// Steps that keep the rest as it is say nothing.
    fn trim(mut self) -> Delta {
        while matches!(self.0.last(), Some(Step::Keep(_, a)) if a.is_empty()) {
            self.0.pop();
        }
        self
    }

    /// The text's length, for a document (inserts only).
    pub fn len(&self) -> usize {
        self.0.iter().map(|s| if let Step::Insert(t, _) = s { t.len() } else { 0 }).sum()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn text(&self) -> String {
        let all: Vec<u16> = self.0.iter().flat_map(|s| if let Step::Insert(t, _) = s { t.clone() } else { Vec::new() }).collect();
        String::from_utf16_lossy(&all)
    }

    /// This document after a change. Err: the change does not fit it (too long, no last line end,
    /// half a character).
    pub fn apply(&self, change: &Delta) -> Result<Delta, &'static str> {
        let mut doc = Steps::new(self);
        let mut out = Delta::default();
        for step in &change.0 {
            match step {
                Step::Insert(..) => out.push(step.clone()),
                Step::Keep(n, _) | Step::Delete(n) => {
                    let mut left = *n;
                    while left > 0 {
                        let Some(Step::Insert(t, mut a)) = doc.take(left) else { return Err("doc.badEdit") };
                        left -= t.len();
                        if let Step::Keep(_, set) = step {
                            for (k, v) in set {
                                if v.is_null() {
                                    a.remove(k);
                                } else {
                                    a.insert(k.clone(), v.clone());
                                }
                            }
                            out.push(Step::Insert(t, a));
                        }
                    }
                }
            }
        }
        for rest in doc.list {
            out.push(rest);
        }
        if out.len() > MAX_LEN {
            return Err("doc.tooBig");
        }
        let whole = |t: &[u16]| char::decode_utf16(t.iter().copied()).all(|c| c.is_ok());
        let ends = matches!(out.0.last(), Some(Step::Insert(t, _)) if t.last() == Some(&10));
        if !ends || !out.0.iter().all(|s| matches!(s, Step::Insert(t, _) if whole(t))) {
            return Err("doc.badEdit");
        }
        Ok(out)
    }

    /// `other`, made against the same text as `self`, as it is after `self` was applied. `first`:
    /// of two inserts at the same place (or two values of an attribute) self's counts as the earlier.
    pub fn transform(&self, other: &Delta, first: bool) -> Delta {
        let (mut a, mut b) = (Steps::new(self), Steps::new(other));
        let mut out = Delta::default();
        while let Some(next) = b.peek() {
            let b_inserts = matches!(next, Step::Insert(..));
            match a.peek() {
                Some(Step::Insert(t, _)) if first || !b_inserts => {
                    let n = t.len();
                    a.take(n);
                    out.push(Step::Keep(n, Attrs::new()));
                }
                _ if b_inserts => {
                    if let Some(s) = b.take(usize::MAX) {
                        out.push(s);
                    }
                }
                None => {
                    if let Some(s) = b.take(usize::MAX) {
                        out.push(s);
                    }
                }
                Some(x) => {
                    let n = x.len().min(next.len());
                    let (Some(x), Some(y)) = (a.take(n), b.take(n)) else { break };
                    match (x, y) {
                        (Step::Delete(_), _) => {}
                        (_, Step::Delete(n)) => out.push(Step::Delete(n)),
                        (Step::Keep(_, mine), Step::Keep(n, theirs)) => {
                            let left = theirs.into_iter().filter(|(k, _)| !(first && mine.contains_key(k))).collect();
                            out.push(Step::Keep(n, left));
                        }
                        _ => {}
                    }
                }
            }
        }
        out.trim()
    }

    /// The change that makes `to` out of this document: what is alike at both ends stays.
    pub fn diff(&self, to: &Delta) -> Delta {
        let units = |d: &Delta| -> Vec<(u16, usize)> {
            d.0.iter().enumerate().flat_map(|(i, s)| if let Step::Insert(t, _) = s { t.iter().map(|u| (*u, i)).collect::<Vec<_>>() } else { Vec::new() }).collect()
        };
        let attrs = |d: &Delta, i: usize| if let Step::Insert(_, a) = &d.0[i] { a.clone() } else { Attrs::new() };
        let (x, y) = (units(self), units(to));
        let same = |i: usize, j: usize| x[i].0 == y[j].0 && attrs(self, x[i].1) == attrs(to, y[j].1);
        let most = x.len().min(y.len());
        let surrogate = |u: u16, low: bool| (if low { 0xDC00..=0xDFFF } else { 0xD800..=0xDBFF }).contains(&u);
        let mut head = 0;
        while head < most && same(head, head) {
            head += 1;
        }
        if head > 0 && surrogate(x[head - 1].0, false) {
            head -= 1;
        }
        let mut tail = 0;
        while tail < most - head && same(x.len() - 1 - tail, y.len() - 1 - tail) {
            tail += 1;
        }
        if tail > 0 && surrogate(x[x.len() - tail].0, true) {
            tail -= 1;
        }
        let mut out = Delta::default();
        out.push(Step::Keep(head, Attrs::new()));
        for (u, i) in &y[head..y.len() - tail] {
            out.push(Step::Insert(vec![*u], attrs(to, *i)));
        }
        out.push(Step::Delete(x.len() - tail - head));
        out.trim()
    }
}

/// The attributes there are (to take one away no value is needed).
fn attr_ok_name(k: &str) -> bool {
    ["b", "i", "u", "s", "c", "quote", "pre", "link", "fg", "bg", "h", "list", "align", "indent"].contains(&k)
}

// ───────── the documents

/// A document in the list (docs.json).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Doc {
    pub id: String,
    pub title: String,
    /// Who made it (a person of team chat, teamchat.rs).
    pub owner: String,
    pub owner_name: String,
    pub created_at: u64,
    pub at: u64,
    /// Who changed it last.
    pub by: String,
    pub chars: usize,
    /// What everyone on the server may do: "" (nothing), "view", "edit".
    pub everyone: String,
    /// What single people may do: person → "view" or "edit".
    pub members: BTreeMap<String, String>,
}

pub fn level_of(x: &str) -> u8 {
    match x {
        "edit" => 2,
        "view" => 1,
        _ => 0,
    }
}

impl Doc {
    /// 3: its owner, 2: may write, 1: may read, 0: does not see it.
    pub fn level(&self, who: &str) -> u8 {
        if self.owner == who {
            return 3;
        }
        level_of(&self.everyone).max(self.members.get(who).map_or(0, |x| level_of(x)))
    }

    pub fn view(&self, who: &str) -> Value {
        let level = self.level(who);
        let mut v = json!({
            "id": self.id, "title": self.title, "by": self.owner_name, "mine": level == 3, "can": if level >= 2 { "edit" } else { "view" },
            "createdAt": self.created_at, "at": self.at, "changedBy": self.by, "chars": self.chars, "everyone": self.everyone, "shared": !self.everyone.is_empty() || !self.members.is_empty(),
        });
        if level == 3 {
            v["members"] = json!(self.members);
        }
        v
    }
}

/// A document's text as kept (docs/<id>.json).
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Kept {
    pub rev: u64,
    pub text: Value,
}

/// A version kept on the way (docs/<id>.v.json).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Version {
    pub id: u64,
    pub at: u64,
    pub by: String,
    /// The name someone gave it ("": kept by itself).
    pub name: String,
    pub chars: usize,
    pub text: Value,
}

/// A change as everyone got it.
#[derive(Clone, Debug)]
pub struct Done {
    pub rev: u64,
    pub cid: String,
    pub seq: u64,
    pub delta: Delta,
    pub by: u64,
}

impl Done {
    pub fn json(&self) -> Value {
        json!({ "rev": self.rev, "cid": self.cid, "seq": self.seq, "delta": self.delta.json(), "by": self.by })
    }
}

/// A document someone has open.
pub struct Open {
    pub text: Delta,
    pub rev: u64,
    /// Another one each time the text is read from disk: an older window's revisions mean nothing then.
    pub epoch: String,
    pub log: VecDeque<Done>,
    /// The windows that have it open → where their cursor is (from, to).
    pub viewers: HashMap<u64, (usize, usize)>,
    /// Changed since it was written to disk.
    pub dirty: bool,
    /// Changed since the last version was kept, and when that was.
    pub unversioned: bool,
    pub version_at: u64,
}

impl Open {
    pub fn new(kept: &Kept, now: u64) -> Open {
        let blank = || Delta(vec![Step::Insert(vec![10], Attrs::new())]);
        let text = Delta::parse(&kept.text).filter(|d| d.0.iter().all(|s| matches!(s, Step::Insert(..))) && !d.is_empty()).unwrap_or_else(blank);
        Open { text, rev: kept.rev, epoch: crate::media::new_id(), log: VecDeque::new(), viewers: HashMap::new(), dirty: false, unversioned: false, version_at: now }
    }

    pub fn kept(&self) -> Kept {
        Kept { rev: self.rev, text: self.text.json() }
    }

    /// The changes after a revision; None: too long ago (the window reads the whole text again).
    pub fn since(&self, rev: u64) -> Option<Vec<&Done>> {
        let missing = self.rev.checked_sub(rev)? as usize;
        (missing <= self.log.len()).then(|| self.log.iter().skip(self.log.len() - missing).collect())
    }

    /// Takes a change made against revision `rev`: carries it over what came since and applies it.
    pub fn edit(&mut self, rev: u64, cid: &str, seq: u64, change: Delta, by: u64) -> Result<Option<Done>, &'static str> {
        // Sent again after a lost connection: it is in already.
        if !cid.is_empty() && self.log.iter().any(|d| d.cid == cid && d.seq == seq) {
            return Ok(None);
        }
        let mut change = change;
        for d in self.since(rev).ok_or("doc.tooOld")? {
            change = d.delta.transform(&change, true);
        }
        self.text = self.text.apply(&change)?;
        self.rev += 1;
        (self.dirty, self.unversioned) = (true, true);
        // Cursors of those who do not say anew where they are move with the text.
        for at in self.viewers.values_mut() {
            *at = (moved(&change, at.0), moved(&change, at.1));
        }
        let done = Done { rev: self.rev, cid: cid.to_string(), seq, delta: change, by };
        self.log.push_back(done.clone());
        if self.log.len() > LOG {
            self.log.pop_front();
        }
        Ok(Some(done))
    }
}

/// Where a place in the text is after a change.
pub fn moved(change: &Delta, at: usize) -> usize {
    let (mut old, mut new) = (0usize, 0usize);
    for s in &change.0 {
        if old > at {
            break;
        }
        match s {
            Step::Keep(n, _) => {
                if old + n > at {
                    return new + (at - old);
                }
                old += n;
                new += n;
            }
            Step::Insert(t, _) => new += t.len(),
            Step::Delete(n) => {
                if old + n > at {
                    return new;
                }
                old += n;
            }
        }
    }
    new + at.saturating_sub(old)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: Value) -> Delta {
        Delta::parse(&v).unwrap()
    }

    #[test]
    fn a_change_is_checked_and_applied() {
        let doc = d(json!([{ "i": "Hello world\n" }]));
        let x = doc.apply(&d(json!([{ "k": 6 }, { "i": "big ", "a": { "b": true } }, { "k": 5, "a": { "i": true } }]))).unwrap();
        assert_eq!(x.text(), "Hello big world\n");
        assert_eq!(x.json(), json!([{ "i": "Hello " }, { "i": "big ", "a": { "b": true } }, { "i": "world", "a": { "i": true } }, { "i": "\n" }]));
        let y = x.apply(&d(json!([{ "k": 6 }, { "k": 4, "a": { "b": null } }]))).unwrap();
        assert_eq!(y.json()[0], json!({ "i": "Hello big " }));
        assert_eq!(doc.apply(&d(json!([{ "k": 99 }]))), Err("doc.badEdit"));
        assert_eq!(doc.apply(&d(json!([{ "d": 12 }]))), Err("doc.badEdit"), "the last line end stays");
        let smile = d(json!([{ "i": "😀\n" }]));
        assert_eq!(smile.apply(&d(json!([{ "d": 1 }]))), Err("doc.badEdit"), "half a character");
        for bad in [json!([{ "i": "x", "a": { "onclick": "1" } }]), json!([{ "i": "x", "a": { "link": "javascript:alert(1)" } }]), json!([{ "i": "x", "a": { "fg": "red" } }]), json!([{ "z": 1 }]), json!("x")] {
            assert!(Delta::parse(&bad).is_none(), "{bad}");
        }
    }

    /// A small generator (the same numbers each time).
    struct Dice(u64);
    impl Dice {
        fn n(&mut self, max: usize) -> usize {
            self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            ((self.0 >> 33) as usize) % max.max(1)
        }
    }

    fn any_change(r: &mut Dice, len: usize) -> Delta {
        // Never over the last line end, as an editor does not.
        let mut left = len - 1;
        let mut out = Delta::default();
        while left > 0 {
            let n = 1 + r.n(left.min(6));
            match r.n(4) {
                0 => {
                    out.push(Step::Delete(n));
                    left -= n;
                }
                1 => out.push(Step::Insert("가b\n"[..[3, 4, 5][r.n(3)]].encode_utf16().collect(), Attrs::new())),
                2 => {
                    let value = [Value::Bool(true), Value::Null][r.n(2)].clone();
                    out.push(Step::Keep(n, [(["b", "i"][r.n(2)].to_string(), value)].into()));
                    left -= n;
                }
                _ => {
                    out.push(Step::Keep(n, Attrs::new()));
                    left -= n;
                }
            }
        }
        out
    }

    #[test]
    fn two_changes_at_once_end_in_the_same_text() {
        let mut r = Dice(7);
        for round in 0..3000 {
            let doc = d(json!([{ "i": "The quick " }, { "i": "brown", "a": { "b": true } }, { "i": " fox\njumps\n" }]));
            let (a, b) = (any_change(&mut r, doc.len()), any_change(&mut r, doc.len()));
            let one = doc.apply(&a).unwrap().apply(&a.transform(&b, true)).unwrap();
            let two = doc.apply(&b).unwrap().apply(&b.transform(&a, false)).unwrap();
            assert_eq!(one, two, "round {round}: {:?} and {:?}", a.json(), b.json());
        }
    }

    #[test]
    fn late_and_repeated_changes() {
        let mut o = Open::new(&Kept { rev: 4, text: json!([{ "i": "abc\n" }]) }, 0);
        o.viewers.insert(9, (3, 3));
        assert!(o.edit(4, "x", 1, d(json!([{ "i": "1" }])), 1).unwrap().is_some());
        // Against the text before that one.
        let late = o.edit(4, "y", 1, d(json!([{ "k": 3 }, { "i": "2" }])), 2).unwrap().unwrap();
        assert_eq!((o.text.text().as_str(), late.rev), ("1abc2\n", 6));
        assert_eq!(o.viewers[&9].0, 5, "the cursor went along");
        assert!(o.edit(4, "y", 1, d(json!([{ "k": 3 }, { "i": "2" }])), 2).unwrap().is_none(), "sent again: not applied twice");
        assert_eq!(o.edit(2, "z", 1, Delta::default(), 3).err(), Some("doc.tooOld"));
        assert_eq!(o.since(5).unwrap().len(), 1);
        assert!(o.since(7).is_none());
    }

    #[test]
    fn the_difference_of_two_texts() {
        let mut r = Dice(3);
        for _ in 0..500 {
            let doc = d(json!([{ "i": "One 😀 two\nthree\n" }]));
            let a = doc.apply(&any_change_safe(&mut r, &doc)).unwrap();
            assert_eq!(doc.apply(&doc.diff(&a)).unwrap(), a);
        }
        let (x, y) = (d(json!([{ "i": "😀\n" }])), d(json!([{ "i": "😁\n" }])));
        assert_eq!(x.apply(&x.diff(&y)).unwrap(), y, "pairs are not cut");
    }

    /// A change that does not cut the picture in "One 😀 two" in half.
    fn any_change_safe(r: &mut Dice, doc: &Delta) -> Delta {
        loop {
            let c = any_change(r, doc.len());
            if doc.apply(&c).is_ok() {
                return c;
            }
        }
    }
}
