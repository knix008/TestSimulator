//! Form controls as the format's own controls: a host shape and an OBJ record that says what the control is, its
//! linked cell, its list, its numbers and its macro.

use super::shapes::Cx;
use super::w16;
use crate::io::xls_draw::{obj_formula, txo, Area, Object, Place, Props, OBJ_END};
use crate::misc::Control;
use crate::value::Value;
use std::collections::HashMap;

/// The object types of the kinds.
pub(crate) const KINDS: [(u16, &str); 9] = [
    (0x07, "button"),
    (0x0B, "checkbox"),
    (0x0C, "option"),
    (0x0E, "label"),
    (0x10, "spin"),
    (0x11, "scroll"),
    (0x12, "listbox"),
    (0x13, "group"),
    (0x14, "dropdown"),
];

fn part(d: &mut Vec<u8>, kind: u16, values: &[u16]) {
    w16(d, kind);
    w16(d, values.len() as u16 * 2);
    values.iter().for_each(|v| w16(d, *v));
}

/// What a control shows now, and its place among the option buttons of its group.
struct State {
    number: f64,
    next: u16,
    first: bool,
}

impl Cx<'_> {
    pub fn controls(&mut self, si: usize) -> Vec<Object> {
        let wb = self.wb;
        let list = &wb.doc.sheets[si].misc.controls;
        let ids: Vec<u16> = list.iter().map(|_| self.id()).collect();
        // Option buttons of a group form a ring; its first one is marked.
        let mut rings: HashMap<&str, Vec<usize>> = HashMap::new();
        for (i, c) in list.iter().enumerate().filter(|(_, c)| c.kind == "option") {
            rings.entry(c.group.as_deref().unwrap_or("")).or_default().push(i);
        }
        let mut out = Vec::new();
        for (i, c) in list.iter().enumerate() {
            let ring = rings.get(c.group.as_deref().unwrap_or("")).map_or(&[][..], |r| r);
            let at = ring.iter().position(|k| *k == i).unwrap_or(0);
            let next = ring.get(at + 1).or(ring.first()).map_or(0, |k| ids[*k]);
            let state = State { number: self.number(si, c, at), next, first: at == 0 };
            out.extend(self.control(si, c, ids[i], state));
        }
        out
    }

    /// The control's number: from its linked cell, or its own. `at` is the place of an option button in its group.
    fn number(&self, si: usize, c: &Control, at: usize) -> f64 {
        let own = c.value.unwrap_or(0.0);
        let Some((s, r)) = c.link.as_deref().and_then(|l| crate::pivot::resolve(&self.wb.doc, si, l.trim_start_matches('='))) else { return own };
        match self.wb.doc.sheets[s].value(r.r1, r.c1) {
            Value::Num(n) if c.kind == "option" => (*n == at as f64 + 1.0) as u8 as f64,
            Value::Num(n) => *n,
            Value::Bool(b) => *b as u8 as f64,
            Value::Err(_) if c.kind == "checkbox" => 2.0,
            _ => own,
        }
    }

    fn control(&mut self, si: usize, c: &Control, id: u16, state: State) -> Option<Object> {
        let ot = KINDS.iter().find(|k| k.1 == c.kind)?.0;
        let mut o = Object::new(201, ot, id, Place::Cells(Area { x: c.x, y: c.y, w: c.w.max(8.0), h: c.h.max(8.0) }, 2));
        o.grbit = 0x0011;
        o.props = Props::of(&[(0x007F, 0x0100_0100), (0x01BF, 0x0010_0000), (0x01FF, 0x0008_0000), (0x03BF, 0x0008_0000)]);
        o.props.text(0x0381, c.alt.as_deref().unwrap_or(""));
        let int = |v: f64| v.round().clamp(-32768.0, 32767.0) as i16 as u16;
        let (marked, list, scrolls) = (matches!(ot, 0x0B | 0x0C), matches!(ot, 0x12 | 0x14), matches!(ot, 0x10 | 0x11));
        let mut d = Vec::new();
        if marked {
            part(&mut d, 0x0A, &[0, 0, 0, 0, 0, 3]);
        }
        if ot == 0x0C {
            part(&mut d, 0x0B, &[0, 0, 0]);
        }
        if scrolls || list {
            let (min, max) = if list { (0.0, 100.0) } else { (c.min.unwrap_or(0.0), c.max.unwrap_or(100.0)) };
            let (min, max) = (min.min(max), min.max(max));
            let value = if list { 0.0 } else { state.number.clamp(min, max) };
            let wide = c.horizontal == Some(true) && ot == 0x11;
            part(&mut d, 0x0C, &[0, 0, int(value), int(min), int(max), int(c.step.unwrap_or(1.0).max(0.0)), int(c.page.unwrap_or(10.0).max(0.0)), wide as u16, 16, 1]);
        }
        if let Some(t) = c.link.as_deref().filter(|_| marked || scrolls || list).and_then(|l| self.reference(l)) {
            w16(&mut d, if marked { 0x14 } else { 0x0E });
            d.extend_from_slice(&obj_formula(&t));
        }
        if marked {
            part(&mut d, 0x12, &[int(state.number.clamp(0.0, if ot == 0x0B { 2.0 } else { 1.0 })), 0, 0, 3]);
        }
        if ot == 0x0C {
            part(&mut d, 0x11, &[state.next, state.first as u16]);
        }
        if list {
            let source = c.range.as_deref().and_then(|r| self.reference(r));
            let cells = c.range.as_deref().filter(|_| source.is_some()).and_then(|r| crate::pivot::resolve(&self.wb.doc, si, r.trim_start_matches('=')));
            let items = cells.map_or(0, |(_, r)| r.area().min(0x7FFF)) as u16;
            w16(&mut d, 0x13);
            w16(&mut d, 0x1FEE); // all of it is in this record
            match &source {
                Some(t) => d.extend_from_slice(&obj_formula(t)),
                None => w16(&mut d, 0),
            }
            w16(&mut d, items);
            w16(&mut d, int(state.number.max(0.0)).min(items));
            w16(&mut d, 0x0008); // one choice, flat
            w16(&mut d, 0);
            if ot == 0x14 {
                w16(&mut d, 0);
                w16(&mut d, c.lines.unwrap_or(8).min(1000) as u16);
                d.extend_from_slice(&[0; 6]); // no least width, no text
            }
        } else {
            if ot == 0x13 {
                part(&mut d, 0x0F, &[0, 0, 1]);
            }
            d.extend_from_slice(&OBJ_END);
        }
        o.data = d;
        o.action = self.ext.action(c.macro_name.as_deref().unwrap_or(""));
        if marked || matches!(ot, 0x07 | 0x0E | 0x13) {
            // Left and top; in the middle for a button, at half the height for a box with a mark.
            let look = match ot {
                0x07 => 2 << 1 | 2 << 4,
                0x0B | 0x0C => 1 << 1 | 2 << 4,
                _ => 1 << 1 | 1 << 4,
            };
            o.text = Some(txo(&c.caption, &[(0, 0)], look | 0x0200, 0, 0, None));
        }
        Some(o)
    }
}
