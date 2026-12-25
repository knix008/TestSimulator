//! How the defects of a project went, worked out from the stored results and from what people said about
//! them. A result says which defects are there; one that is no longer found is gone only when its rule was
//! looked at again. Everything here is plain arithmetic: no database, no clock.
use crate::store::score;
use chrono::{Datelike, Days, Local, Months, NaiveDate, TimeZone};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

/// One defect in one result; `n`: how often it is there.
#[derive(Debug, Clone)]
pub struct Hit {
    pub mark: Arc<str>,
    pub rule: Arc<str>,
    pub severity: u8,
    pub n: u32,
    pub num: i64,
}
#[derive(Debug, Clone)]
pub struct Outcome {
    pub uid: Arc<str>,
    pub target: Arc<str>,
    /// Results of another tool are a line of their own: that they do not name a defect of ours says nothing.
    pub origin: Arc<str>,
    pub at: i64,
    /// Rules looked at; empty: not known.
    pub looked: Arc<HashSet<String>>,
    pub hits: Arc<Vec<Hit>>,
}
#[derive(Debug, Clone)]
pub struct Word {
    pub target: Arc<str>,
    pub mark: Arc<str>,
    pub status: Arc<str>,
    pub note: String,
    pub at: i64,
}
#[derive(Clone)]
pub enum Event<'a> { Result(&'a Outcome), Word(&'a Word) }
impl Event<'_> {
    pub fn at(&self) -> i64 { match self { Event::Result(r) => r.at, Event::Word(w) => w.at } }
}
/// Both in the order of time.
pub fn events<'a>(results: &'a [Outcome], words: &'a [Word]) -> Vec<Event<'a>> {
    let mut l: Vec<Event> = results.iter().map(Event::Result).chain(words.iter().map(Event::Word)).collect();
    l.sort_by_key(Event::at);
    l
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Here { Found, Gone, Unchecked }
#[derive(Debug, Clone)]
pub struct Defect {
    pub target: Arc<str>,
    pub mark: Arc<str>,
    pub rule: Arc<str>,
    pub severity: u8,
    pub n: u32,
    /// The result that found it last, and its number there.
    pub uid: Arc<str>,
    pub num: i64,
    pub first: i64,
    pub last: i64,
    pub times: u32,
    pub here: Here,
    pub ended: i64,
    /// How often it came back after it was fixed.
    pub again: u32,
    known: bool,
}
type Line = (Arc<str>, Arc<str>);
#[derive(Default, Clone)]
pub struct Walk {
    pub defects: HashMap<(Line, Arc<str>), Defect>,
    lines: HashMap<Arc<str>, Vec<Line>>,
    said: HashMap<(Arc<str>, Arc<str>), (Arc<str>, String, i64)>,
}
/// What happened within one point of the chart.
#[derive(Default, Clone, Debug, PartialEq)]
pub struct Moves { pub added: u32, pub fixed: u32, pub settled: u32, pub again: u32, pub results: u32 }

impl Walk {
    /// What was said about it last. "Fixed" does not hold when a later check finds it again.
    pub fn status(&self, d: &Defect) -> &str {
        match self.said.get(&(d.target.clone(), d.mark.clone())) {
            Some((s, _, at)) if &**s != "fixed" || *at >= d.last => s,
            _ => "open",
        }
    }
    pub fn note(&self, d: &Defect) -> &str {
        self.said.get(&(d.target.clone(), d.mark.clone())).map_or("", |s| &s.1)
    }
    pub fn open(&self, d: &Defect) -> bool {
        d.here == Here::Found && matches!(self.status(d), "open" | "confirmed")
    }
    /// One word for where it stands.
    pub fn state(&self, d: &Defect) -> &str {
        match d.here { Here::Gone => "gone", Here::Unchecked => "unchecked", Here::Found => self.status(d) }
    }
    pub fn take(&mut self, e: &Event, m: &mut Moves) {
        match e { Event::Result(r) => self.result(r, m), Event::Word(w) => self.word(w, m) }
    }
    fn result(&mut self, r: &Outcome, m: &mut Moves) {
        m.results += 1;
        let line: Line = (r.target.clone(), r.origin.clone());
        let lines = self.lines.entry(r.target.clone()).or_default();
        // The first result shows what was there all along: nothing of it is new.
        let first = !lines.contains(&line);
        if first { lines.push(line.clone()) }
        let looked = |rule: &str| r.looked.is_empty() || r.looked.contains(rule);
        let mut there = HashSet::new();
        for h in r.hits.iter() {
            there.insert(h.mark.clone());
            let key = (line.clone(), h.mark.clone());
            let before = self.defects.get(&key).map(|d| (self.open(d), d.here, self.status(d) == "fixed"));
            let d = self.defects.entry(key.clone()).or_insert_with(|| Defect { target: r.target.clone(), mark: h.mark.clone(), rule: h.rule.clone(), severity: h.severity, n: h.n, uid: r.uid.clone(), num: h.num, first: r.at, last: r.at, times: 0, here: Here::Found, ended: 0, again: 0, known: false });
            let back = before.is_some_and(|b| b.1 == Here::Gone || (b.1 == Here::Found && b.2));
            (d.severity, d.n, d.uid, d.num, d.last, d.here, d.known) = (h.severity, h.n, r.uid.clone(), h.num, r.at, Here::Found, looked(&h.rule));
            d.times += 1;
            if back { d.again += 1; d.ended = 0 }
            let now = self.open(&self.defects[&key]);
            if now && !first {
                if back { m.again += h.n }
                // One that was only not looked at for a while is no news.
                if before.is_none() || back { m.added += h.n }
            }
        }
        let missing: Vec<_> = self.defects.iter().filter(|(k, d)| k.0 == line && d.here != Here::Gone && !there.contains(&k.1)).map(|(k, d)| (k.clone(), matches!(self.status(d), "open" | "confirmed"), self.status(d) == "fixed")).collect();
        for (k, open, said) in missing {
            let when = self.said.get(&(k.0.0.clone(), k.1.clone())).map_or(r.at, |s| s.2);
            let d = self.defects.get_mut(&k).expect("it was just there");
            // Where the check that found it did not list its rule either, nothing better is known.
            if looked(&d.rule) || !d.known {
                d.here = Here::Gone;
                d.ended = if said { when } else { r.at };
                if open { m.fixed += d.n }
            } else { d.here = Here::Unchecked }
        }
    }
    fn word(&mut self, w: &Word, m: &mut Moves) {
        let of: Vec<_> = self.lines.get(&w.target).into_iter().flatten().map(|l| (l.clone(), w.mark.clone())).filter(|k| self.defects.contains_key(k)).collect();
        let before: Vec<(bool, String)> = of.iter().map(|k| { let d = &self.defects[k]; (self.open(d), self.status(d).to_string()) }).collect();
        self.said.insert((w.target.clone(), w.mark.clone()), (w.status.clone(), w.note.clone(), w.at));
        for (k, (was, status)) in of.iter().zip(before) {
            let d = &self.defects[k];
            let n = d.n;
            let is = self.open(d);
            if was && !is { if &*w.status == "fixed" { m.fixed += n } else { m.settled += n } }
            if !was && is {
                // Taken back: it never happened, if it happened within the same point.
                let back = if status == "fixed" { &mut m.fixed } else { &mut m.settled };
                if *back >= n { *back -= n } else { m.added += n }
            }
        }
    }
    pub fn counts(&self) -> [i64; 5] {
        let mut c = [0; 5];
        for d in self.defects.values().filter(|d| self.open(d)) { c[d.severity.min(4) as usize] += i64::from(d.n) }
        c
    }
    fn many(&self, f: impl Fn(&Defect) -> bool) -> i64 {
        self.defects.values().filter(|d| f(d)).map(|d| i64::from(d.n)).sum()
    }
}

pub fn named(c: &[i64; 5]) -> Value {
    json!({ "critical": c[4], "high": c[3], "medium": c[2], "low": c[1], "info": c[0] })
}
/// What counts as a defect: everything but remarks.
pub fn sum(c: &[i64; 5]) -> i64 {
    c[1..].iter().sum()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unit { Check, Day, Week, Month }
impl Unit {
    pub fn read(t: &str) -> Unit {
        match t { "day" => Unit::Day, "week" => Unit::Week, "month" => Unit::Month, _ => Unit::Check }
    }
    /// The first day of the part of the calendar a moment lies in.
    fn begin(self, at: i64) -> NaiveDate {
        let d = day(at);
        match self { Unit::Week => d - Days::new(d.weekday().num_days_from_monday().into()), Unit::Month => d.with_day(1).unwrap_or(d), _ => d }
    }
    fn next(self, d: NaiveDate) -> NaiveDate {
        match self { Unit::Week => d + Days::new(7), Unit::Month => d + Months::new(1), _ => d + Days::new(1) }
    }
}
/// The day of a moment, by this computer's clock.
pub fn day(at: i64) -> NaiveDate {
    Local.timestamp_millis_opt(at).single().map(|t| t.date_naive()).unwrap_or_default()
}
/// The first moment of a day.
pub fn start_of(d: NaiveDate) -> i64 {
    // Where clocks are put forward at midnight the day begins an hour later.
    (0..3).find_map(|h| Local.from_local_datetime(&d.and_hms_opt(h, 0, 0)?).earliest()).map(|t| t.timestamp_millis()).unwrap_or(0)
}

/// More quiet parts of the calendar than this between two results are left out.
const QUIET: usize = 130;

/// The points of the chart between two moments, and where things stand at the later one.
pub fn points(list: &[Event], unit: Unit, from: i64, to: i64) -> (Vec<Value>, Walk) {
    let mut w = Walk::default();
    let mut out: Vec<Value> = Vec::new();
    let point = |w: &Walk, m: &Moves, at: i64, label: String| {
        let c = w.counts();
        json!({ "at": at, "day": label, "counts": named(&c), "open": sum(&c), "score": score(&c), "accepted": w.many(|d| d.here == Here::Found && w.status(d) == "accepted"), "unchecked": w.many(|d| d.here == Here::Unchecked), "added": m.added, "fixed": m.fixed, "settled": m.settled, "again": m.again, "results": m.results })
    };
    let mut m = Moves::default();
    let mut n = list.iter().take_while(|e| e.at() <= to).peekable();
    if unit == Unit::Check {
        let mut last: Option<i64> = None;
        while let Some(e) = n.next() {
            if let Event::Result(r) = e { m = Moves::default(); last = Some(r.at) }
            w.take(e, &mut m);
            // What people say after a check belongs to it, until the next.
            if n.peek().is_none_or(|e| matches!(e, Event::Result(_))) {
                if let Some(at) = last.filter(|at| *at >= from) { out.push(point(&w, &m, at, day(at).to_string())) }
            }
        }
        return (out, w);
    }
    let mut part: Option<NaiveDate> = None;
    let close = |w: &Walk, m: &mut Moves, part: NaiveDate, until: NaiveDate, out: &mut Vec<Value>| {
        let put = |m: &Moves, d: NaiveDate, out: &mut Vec<Value>| { let at = start_of(d); if start_of(unit.next(d)) > from { out.push(point(w, m, at, d.to_string())) } };
        put(m, part, out);
        *m = Moves::default();
        let mut quiet = vec![];
        let mut d = unit.next(part);
        while d < until && quiet.len() <= QUIET { quiet.push(d); d = unit.next(d) }
        if quiet.len() <= QUIET { for d in quiet { put(m, d, out) } }
    };
    for e in n {
        let now = unit.begin(e.at());
        if let Some(p) = part.filter(|p| *p != now) { close(&w, &mut m, p, now, &mut out) }
        part = Some(now);
        w.take(e, &mut m);
    }
    if let Some(p) = part { close(&w, &mut m, p, unit.next(unit.begin(to)), &mut out) }
    (out, w)
}

/// How things stood at a moment.
pub fn until(list: &[Event], at: i64) -> Walk {
    let (mut w, mut m) = (Walk::default(), Moves::default());
    list.iter().take_while(|e| e.at() <= at).for_each(|e| w.take(e, &mut m));
    w
}

/// Two moments beside each other: what is new, fixed, judged, not looked at any more, and the same.
pub fn between<'a>(a: &'a Walk, b: &'a Walk) -> BTreeMap<&'static str, Vec<&'a Defect>> {
    let mut out: BTreeMap<&'static str, Vec<&Defect>> = ["new", "fixed", "settled", "unchecked", "same"].into_iter().map(|k| (k, vec![])).collect();
    for (k, d) in &b.defects {
        let was = a.defects.get(k).is_some_and(|x| a.open(x));
        let group = match (was, b.open(d)) {
            (false, true) => "new",
            (true, true) => "same",
            (true, false) if d.here == Here::Unchecked => "unchecked",
            (true, false) if d.here == Here::Gone || b.status(d) == "fixed" => "fixed",
            (true, false) => "settled",
            _ => continue,
        };
        out.get_mut(group).expect("one of the five").push(d);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 86_400_000;
    /// Noon, some days after a Monday.
    fn noon(n: i64) -> i64 {
        start_of(NaiveDate::from_ymd_opt(2026, 3, 2).unwrap()) + n * DAY + DAY / 2
    }
    fn result(at: i64, hits: &[(&str, u8)], looked: &[&str]) -> Outcome {
        Outcome { uid: format!("u{at}").into(), target: "t".into(), origin: "".into(), at, looked: Arc::new(looked.iter().map(|s| s.to_string()).collect()), hits: Arc::new(hits.iter().enumerate().map(|(i, (m, s))| Hit { mark: (*m).into(), rule: m[..1].into(), severity: *s, n: 1, num: i as i64 }).collect()) }
    }
    fn word(at: i64, mark: &str, status: &str) -> Word {
        Word { target: "t".into(), mark: mark.into(), status: status.into(), note: String::new(), at }
    }
    fn moves(p: &Value) -> [i64; 5] {
        ["open", "added", "fixed", "settled", "again"].map(|k| p[k].as_i64().unwrap())
    }

    #[test]
    fn a_defect_is_followed_from_check_to_check() {
        let r = [result(noon(0), &[("a1", 3), ("b1", 2)], &["a", "b"]), result(noon(1), &[("b1", 2), ("a2", 4)], &["a", "b"]), result(noon(2), &[("a1", 3), ("a2", 4), ("b1", 2)], &["a", "b"])];
        let w = [word(noon(1) + 1, "b1", "accepted")];
        let e = events(&r, &w);
        let (p, end) = points(&e, Unit::Check, 0, i64::MAX);
        // The first check is the base; what is accepted no longer counts; a1 came back.
        assert_eq!(p.iter().map(moves).collect::<Vec<_>>(), [[2, 0, 0, 0, 0], [1, 1, 1, 1, 0], [2, 1, 0, 0, 1]]);
        assert_eq!(end.counts(), [0, 0, 0, 1, 1]);
        let a1 = end.defects.values().find(|d| &*d.mark == "a1").unwrap();
        assert_eq!((a1.first, a1.last, a1.times, a1.again), (noon(0), noon(2), 2, 1));
        assert_eq!(points(&e, Unit::Check, noon(1), noon(1) + 5).0.len(), 1);
    }
    #[test]
    fn a_rule_that_was_not_looked_at_fixes_nothing() {
        let r = [result(noon(0), &[("a1", 3)], &["a", "b"]), result(noon(1), &[], &["b"]), result(noon(2), &[], &["a"])];
        let e = events(&r, &[]);
        let (p, end) = points(&e, Unit::Check, 0, i64::MAX);
        assert_eq!(p.iter().map(moves).collect::<Vec<_>>(), [[1, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 1, 0, 0]]);
        assert_eq!((p[1]["unchecked"].as_i64(), end.defects.values().next().unwrap().ended), (Some(1), noon(2)));
        // Found by a rule its own check does not list: nothing better is known, so it counts as fixed.
        let r = [result(noon(0), &[("a1", 3)], &["b"]), result(noon(1), &[], &["b"])];
        assert_eq!(moves(&points(&events(&r, &[]), Unit::Check, 0, i64::MAX).0[1]), [0, 0, 1, 0, 0]);
    }
    #[test]
    fn fixed_holds_until_a_check_finds_it_again() {
        let r = [result(noon(0), &[("a1", 3)], &["a"]), result(noon(2), &[("a1", 3)], &["a"])];
        let w = [word(noon(1), "a1", "fixed")];
        let e = events(&r, &w);
        let (p, end) = points(&e, Unit::Check, 0, i64::MAX);
        assert_eq!(p.iter().map(moves).collect::<Vec<_>>(), [[0, 0, 1, 0, 0], [1, 1, 0, 0, 1]]);
        assert_eq!(end.state(end.defects.values().next().unwrap()), "open");
        // Said by mistake and taken back.
        let w = [word(noon(0) + 1, "a1", "fixed"), word(noon(0) + 2, "a1", "open")];
        assert_eq!(moves(&points(&events(&r[..1], &w), Unit::Check, 0, i64::MAX).0[0]), [1, 0, 0, 0, 0]);
    }
    #[test]
    fn days_weeks_and_months_show_quiet_times_too() {
        let r = [result(noon(0), &[("a1", 3)], &["a"]), result(noon(0) + 9, &[("a1", 3), ("a2", 1)], &["a"]), result(noon(3), &[], &["a"]), result(noon(40), &[("a3", 2)], &["a"])];
        let e = events(&r, &[]);
        let days = points(&e, Unit::Day, 0, noon(4)).0;
        assert_eq!(days.iter().map(moves).collect::<Vec<_>>(), [[2, 1, 0, 0, 0], [2, 0, 0, 0, 0], [2, 0, 0, 0, 0], [0, 0, 2, 0, 0], [0, 0, 0, 0, 0]]);
        assert_eq!((days[0]["day"].as_str(), days[0]["results"].as_i64()), (Some("2026-03-02"), Some(2)));
        let weeks = points(&e, Unit::Week, 0, noon(41)).0;
        assert_eq!((weeks.len(), weeks[1]["day"].as_str(), moves(&weeks[5])), (6, Some("2026-03-09"), [1, 1, 0, 0, 0]));
        let months = points(&e, Unit::Month, noon(35), noon(41)).0;
        assert_eq!((months.len(), months[0]["day"].as_str()), (1, Some("2026-04-01")));
        // Years of quiet are not drawn.
        assert_eq!(points(&e, Unit::Day, 0, noon(4000)).0.len(), 41);
    }
    #[test]
    fn two_dates_are_compared() {
        let r = [result(noon(0), &[("a1", 3), ("a2", 2), ("b1", 1), ("a4", 1)], &["a", "b"]), result(noon(5), &[("a1", 3), ("a3", 4), ("a4", 1)], &["a"])];
        let w = [word(noon(6), "a4", "false")];
        let e = events(&r, &w);
        let (a, b) = (until(&e, noon(1)), until(&e, noon(9)));
        let c = between(&a, &b);
        let marks = |k: &str| c[k].iter().map(|d| d.mark.to_string()).collect::<Vec<_>>();
        assert_eq!((marks("new"), marks("fixed"), marks("settled"), marks("unchecked"), marks("same")), (vec!["a3".to_string()], vec!["a2".to_string()], vec!["a4".to_string()], vec!["b1".to_string()], vec!["a1".to_string()]));
    }
    #[test]
    fn another_tools_results_leave_ours_alone() {
        let mut other = result(noon(1), &[("x1", 4)], &[]);
        other.origin = "import:x".into();
        let r = [result(noon(0), &[("a1", 3)], &["a"]), other];
        let (p, _) = points(&events(&r, &[]), Unit::Check, 0, i64::MAX);
        assert_eq!(moves(&p[1]), [2, 0, 0, 0, 0]);
    }
}
