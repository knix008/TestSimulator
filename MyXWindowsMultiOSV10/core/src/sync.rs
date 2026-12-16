//! The SYNC extension: counters, alarms on them, fences, and waiting for them.
use crate::event::Ev;
use crate::ext::*;
use crate::server::*;
use crate::wire::*;

/// The counters of the server itself: its time, and how long nobody touched anything.
const TIME: u32 = 0x50;
const IDLE: u32 = 0x51;

pub struct Counter(pub i64);

#[derive(Clone)]
struct Trigger {
    counter: u32,
    relative: bool,
    /// As it was given, for telling it again.
    given: i64,
    at: i64,
    test: u32,
}

pub struct Alarm {
    t: Trigger,
    delta: i64,
    events: bool,
    /// 0 active, 1 inactive, 2 destroyed.
    state: u8,
    /// The value of the counter when it was last looked at.
    seen: i64,
}

pub enum Wait {
    Counter { counter: u32, at: i64, test: u32, threshold: i64, seen: i64 },
    Fence(u32),
}

fn long(r: &mut Rd) -> XResult<i64> {
    Ok(((r.u32()? as u64) << 32 | r.u32()? as u64) as i64)
}
fn put(r: &mut Reply, v: i64) {
    r.u32((v >> 32) as u32).u32(v as u32);
}
fn hit(test: u32, old: i64, new: i64, at: i64) -> bool {
    match test {
        0 => old < at && new >= at,
        1 => old > at && new <= at,
        2 => new >= at,
        _ => new <= at,
    }
}

impl Server {
    fn counter(&self, id: u32) -> Option<i64> {
        match id {
            TIME => Some(self.now() as i64),
            IDLE => Some(self.now().wrapping_sub(self.input.last_used) as i64),
            id => self.ext.counters.get(&id).map(|c| c.0),
        }
    }

    /// Time passes: alarms and waits on the server's own counters.
    pub fn sync_tick(&mut self) {
        if self.sync_needs_time() {
            self.check_alarms();
            self.check_waits();
        }
    }
    pub fn sync_needs_time(&self) -> bool {
        let own = |c: u32| c == TIME || c == IDLE;
        self.ext.alarms.values().any(|a| own(a.t.counter) && a.state == 0) || self.ext.waiting.values().flatten().any(|w| matches!(w, Wait::Counter { counter, .. } if own(*counter)))
    }

    fn set_counter(&mut self, id: u32, v: i64) -> XResult {
        self.ext.counters.get_mut(&id).ok_or(XErr(ERR_SYNC, id))?.0 = v;
        self.check_alarms();
        self.check_waits();
        Ok(())
    }

    fn check_alarms(&mut self) {
        let now = self.now();
        for id in self.ext.alarms.keys().copied().collect::<Vec<_>>() {
            let a = &self.ext.alarms[&id];
            if a.state != 0 {
                continue;
            }
            let Some(v) = self.counter(a.t.counter) else { continue };
            let a = self.ext.alarms.get_mut(&id).unwrap();
            let old = std::mem::replace(&mut a.seen, v);
            if !hit(a.t.test, old, v, a.t.at) {
                continue;
            }
            let (at, events) = (a.t.at, a.events);
            // The alarm moves on until it would not go off again.
            if a.delta == 0 {
                if a.t.test >= 2 {
                    a.state = 1;
                }
            } else {
                let rising = a.t.test % 2 == 0;
                let d = if rising { a.delta.abs() } else { -a.delta.abs() };
                let steps = ((v - at) / d).max(0) + 1;
                a.t.at = at.saturating_add(d.saturating_mul(steps));
            }
            let (next, state) = (a.t.at, a.state);
            let _ = next;
            if events {
                let e = Ev::new(EV_SYNC + 1, 1).u32(id).u32((v >> 32) as u32).u32(v as u32).u32((at >> 32) as u32).u32(at as u32).u32(now).u8(state);
                self.send(Self::owner_of(id), &e);
            }
        }
    }

    fn check_waits(&mut self) {
        let ready: Vec<u32> = self
            .ext
            .waiting
            .iter()
            .filter(|(_, w)| {
                w.is_empty()
                    || w.iter().any(|w| match w {
                        Wait::Counter { counter, at, test, seen, .. } => self.counter(*counter).is_none_or(|v| hit(*test, *seen, v, *at)),
                        Wait::Fence(f) => self.ext.fences.get(f).copied().unwrap_or(true),
                    })
            })
            .map(|w| *w.0)
            .collect();
        let now = self.now();
        for c in ready {
            for w in self.ext.waiting.remove(&c).unwrap_or_default() {
                let Wait::Counter { counter, at, threshold, test, .. } = w else { continue };
                let gone = self.counter(counter).is_none();
                let v = self.counter(counter).unwrap_or(0);
                let d = v.saturating_sub(at);
                if gone || (test % 2 == 0 && d >= threshold) || (test % 2 == 1 && d <= threshold) {
                    let e = Ev::new(EV_SYNC, 0).u32(counter).u32((at >> 32) as u32).u32(at as u32).u32((v >> 32) as u32).u32(v as u32).u32(now).d16(0).u8(gone as u8);
                    self.send(c, &e);
                }
            }
            self.resume(c);
        }
    }

    fn set_alarm(&mut self, a: &mut Alarm, mask: u32, r: &mut Rd) -> XResult {
        for bit in (0..6).filter(|b| mask >> b & 1 == 1) {
            match bit {
                0 => a.t.counter = r.u32()?,
                1 => a.t.relative = r.u32()? == 1,
                2 => a.t.given = long(r)?,
                3 => a.t.test = r.u32()?.min(3),
                4 => a.delta = long(r)?,
                _ => a.events = r.u32()? != 0,
            }
        }
        if a.t.counter != 0 {
            let v = self.counter(a.t.counter).ok_or(XErr(ERR_SYNC, a.t.counter))?;
            a.seen = v;
            if mask & 7 != 0 {
                a.t.at = if a.t.relative { v.saturating_add(a.t.given) } else { a.t.given };
            }
        }
        a.state = (a.t.counter == 0) as u8;
        Ok(())
    }

    pub fn sync_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u8(3).u8(1);
            }),
            1 => self.reply(c, 0, |r| {
                r.u32(2).zero(20);
                for (id, name) in [(TIME, "SERVERTIME"), (IDLE, "IDLETIME")] {
                    r.u32(id);
                    put(r, 4);
                    r.u16(name.len() as u16).bytes(name.as_bytes()).pad4();
                }
            }),
            2 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let v = long(r)?;
                self.ext.counters.insert(id, Counter(v));
            }
            3 => {
                let (id, v) = (r.u32()?, long(r)?);
                self.set_counter(id, v)?;
            }
            4 => {
                let (id, v) = (r.u32()?, long(r)?);
                let old = self.ext.counters.get(&id).ok_or(XErr(ERR_SYNC, id))?.0;
                self.set_counter(id, old.saturating_add(v))?;
            }
            5 => {
                let id = r.u32()?;
                let v = self.counter(id).ok_or(XErr(ERR_SYNC, id))?;
                self.reply(c, 0, |r| put(r, v));
            }
            6 => {
                let id = r.u32()?;
                self.ext.counters.remove(&id).ok_or(XErr(ERR_SYNC, id))?;
                self.ext.alarms.values_mut().filter(|a| a.t.counter == id).for_each(|a| a.state = 1);
                self.check_waits();
            }
            7 => {
                let mut waits = vec![];
                while r.left() >= 28 {
                    let (counter, relative, v, test, threshold) = (r.u32()?, r.u32()? == 1, long(r)?, r.u32()?, long(r)?);
                    let seen = self.counter(counter).ok_or(XErr(ERR_SYNC, counter))?;
                    let at = if relative { seen.saturating_add(v) } else { v };
                    waits.push(Wait::Counter { counter, at, test, threshold, seen });
                }
                self.ext.waiting.insert(c, waits);
                self.check_waits();
            }
            8 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let mask = r.u32()?;
                let mut a = Alarm { t: Trigger { counter: 0, relative: false, given: 0, at: 0, test: 2 }, delta: 1, events: true, state: 1, seen: 0 };
                self.set_alarm(&mut a, mask, r)?;
                self.ext.alarms.insert(id, a);
                self.check_alarms();
            }
            9 => {
                let id = r.u32()?;
                let mask = r.u32()?;
                let mut a = self.ext.alarms.remove(&id).ok_or(XErr(ERR_SYNC + 1, id))?;
                let done = self.set_alarm(&mut a, mask, r);
                self.ext.alarms.insert(id, a);
                done?;
                self.check_alarms();
            }
            10 => {
                let id = r.u32()?;
                let a = self.ext.alarms.get(&id).ok_or(XErr(ERR_SYNC + 1, id))?;
                let (t, delta, events, state) = (a.t.clone(), a.delta, a.events, a.state);
                self.reply(c, 0, |r| {
                    r.u32(t.counter).u32(0);
                    put(r, t.at);
                    r.u32(t.test);
                    put(r, delta);
                    r.u8(events as u8).u8(state).u16(0);
                });
            }
            11 => {
                let id = r.u32()?;
                self.ext.alarms.remove(&id).ok_or(XErr(ERR_SYNC + 1, id))?;
            }
            12 => {}
            13 => self.reply(c, 0, |r| {
                r.u32(0);
            }),
            14 => {
                self.drawable_depth(r.u32()?)?;
                let id = r.u32()?;
                self.fresh(c, id)?;
                let on = r.u8()? != 0;
                self.ext.fences.insert(id, on);
            }
            15 | 16 => {
                let id = r.u32()?;
                *self.ext.fences.get_mut(&id).ok_or(XErr(ERR_SYNC + 2, id))? = minor == 15;
                self.check_waits();
            }
            17 => {
                let id = r.u32()?;
                self.ext.fences.remove(&id).ok_or(XErr(ERR_SYNC + 2, id))?;
                self.check_waits();
            }
            18 => {
                let id = r.u32()?;
                let on = *self.ext.fences.get(&id).ok_or(XErr(ERR_SYNC + 2, id))?;
                self.reply(c, 0, |r| {
                    r.u8(on as u8);
                });
            }
            19 => {
                let mut waits = vec![];
                while r.left() >= 4 {
                    waits.push(Wait::Fence(r.u32()?));
                }
                self.ext.waiting.insert(c, waits);
                self.check_waits();
            }
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }
}
