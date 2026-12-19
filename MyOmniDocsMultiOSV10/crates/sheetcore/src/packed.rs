//! The plain cells of a sheet in one text, for the page: a sheet of 100,000 rows is half a million cells,
//! and half a million JSON objects take seconds to make, to send and to read. The page asks for it with
//! `"packed": true` and turns the text back into the same cells (src/platform/packedcells.js).
//!
//! `packed` has a line for each cell, in the order of the cells: the rows after the line before, the column, what
//! follows (bits: 1 the input, 2 no input, 4 a text, 8 the value, 16 nothing in it), the style, the shown
//! text, then the input and the value where they are not the shown text. `*` stands for the next cell of `cells`:
//! those with more to say (notes, links, conditional formats, several lines …) stay there as objects.
use crate::model::{Cell, Sheet, Styles};
use crate::numfmt;
use crate::value::{num_json, Value};
use std::cell::Cell as Flag;
use std::fmt::Write;

thread_local! {
    static WANTED: Flag<bool> = const { Flag::new(false) };
}

/// Whether the request being answered asked for it.
pub fn wanted() -> bool {
    WANTED.with(Flag::get)
}

/// Answers one request, with packed cells or without.
pub fn answering<T>(packed: bool, f: impl FnOnce() -> T) -> T {
    struct Back(bool);
    impl Drop for Back {
        fn drop(&mut self) {
            WANTED.with(|w| w.set(self.0));
        }
    }
    let _back = Back(WANTED.with(|w| w.replace(packed)));
    f()
}

const INPUT: u8 = 1;
const NO_INPUT: u8 = 2;
const TEXT: u8 = 4;
const VALUE: u8 = 8;
const EMPTY: u8 = 16;

fn plain(text: &str) -> bool {
    !text.contains(['\t', '\n', '\r'])
}

/// One cell's line. → false when it has to go as an object
fn line(out: &mut String, styles: &Styles, rows: u32, c: u32, cell: &Cell) -> bool {
    if cell.spill_from.is_some() || (cell.rich.is_some() && cell.formula.is_none()) || cell.note.is_some() || cell.link.is_some() || !plain(&cell.input) {
        return false;
    }
    let shown = match &cell.value {
        Value::Empty | Value::Num(_) => numfmt::format(&cell.value, styles.num_fmt(cell.style)),
        Value::Str(s) if plain(s) && crate::value::image_parts(s).is_none() => numfmt::format(&cell.value, styles.num_fmt(cell.style)),
        _ => return false,
    };
    if shown.color.is_some() || shown.fill.is_some() || !plain(&shown.text) {
        return false;
    }
    let mut flags = match cell.input.as_str() {
        "" => NO_INPUT,
        i if i == shown.text => 0,
        _ => INPUT,
    };
    let mut value = None;
    match &cell.value {
        Value::Empty => flags |= EMPTY,
        Value::Str(s) => {
            flags |= TEXT;
            if *s != shown.text {
                value = Some(s.clone());
            }
        }
        Value::Num(n) => {
            let n = num_json(*n);
            if n.is_null() {
                return false;
            }
            let n = n.to_string();
            if n != shown.text {
                value = Some(n);
            }
        }
        _ => {}
    }
    if value.is_some() {
        flags |= VALUE;
    }
    let _ = write!(out, "{rows}\t{c}\t{flags}\t{}\t{}", cell.style, shown.text);
    if flags & INPUT != 0 {
        let _ = write!(out, "\t{}", cell.input);
    }
    if let Some(v) = value {
        let _ = write!(out, "\t{v}");
    }
    true
}

/// The cells of a sheet: the text, and which are to go as objects (by place).
pub fn pack(sheet: &Sheet, styles: &Styles, special: impl Fn(u32, u32) -> bool) -> (String, Vec<(u32, u32)>) {
    let mut out = String::with_capacity(sheet.cells.len() * 24);
    let mut rest = Vec::new();
    let mut row = 0;
    for (&(r, c), cell) in &sheet.cells {
        if !out.is_empty() {
            out.push('\n');
        }
        if !special(r, c) && line(&mut out, styles, r - row, c, cell) {
            row = r;
        } else {
            out.push('*');
            rest.push((r, c));
        }
    }
    (out, rest)
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value as Json};

    /// The page's side (src/platform/packedcells.js), to see that nothing is lost.
    fn unpack(sheet: &Json) -> Vec<Json> {
        let mut rest = sheet["cells"].as_array().unwrap().iter().cloned();
        let Some(packed) = sheet["packed"].as_str() else { return rest.collect() };
        let mut out = Vec::new();
        let mut r = 0;
        for line in packed.split('\n').filter(|l| !l.is_empty()) {
            if line == "*" {
                out.push(rest.next().unwrap());
                continue;
            }
            let f: Vec<&str> = line.split('\t').collect();
            r += f[0].parse::<u32>().unwrap();
            let flags: u8 = f[2].parse().unwrap();
            let mut at = 5;
            let input = if flags & super::INPUT != 0 { at += 1; f[at - 1] } else { f[4] };
            let value = if flags & super::VALUE != 0 { f[at] } else { f[4] };
            let mut m = json!({ "r": r, "c": f[1].parse::<u32>().unwrap(), "d": f[4] });
            if flags & super::NO_INPUT == 0 {
                m["i"] = json!(input);
            }
            if f[3] != "0" {
                m["s"] = json!(f[3].parse::<u32>().unwrap());
            }
            let (v, k) = if flags & super::EMPTY != 0 { (Json::Null, "z") } else if flags & super::TEXT != 0 { (json!(value), "s") } else { (serde_json::from_str(value).unwrap(), "n") };
            m["v"] = v;
            m["k"] = json!(k);
            out.push(m);
        }
        out.extend(rest);
        out
    }

    #[test]
    fn packed_cells_say_what_the_objects_say() {
        let call = |m: &str, a: Json| crate::api::call(m, &a).unwrap();
        let b = call("sheet.new", json!({}));
        let id = b["id"].clone();
        call("sheet.apply", json!({ "id": id, "ops": [
            { "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["1", "2.50", "text", "=A1+1", "a\tb", "two\nlines"], ["", "", "", "", "", ""], ["2026-01-02", "10%", "TRUE", "=1/0", "'007", "=\"x\"&A1"], ["가나다", "=SEQUENCE(3)", "", "1e300", "-0.1", "0.1"]] },
            { "op": "style", "sheet": 0, "ranges": ["A2:C2"], "patch": { "bold": true } },
            { "op": "comment", "sheet": 0, "r": 0, "c": 2, "note": { "author": "a", "text": "n" } },
        ] }));
        let full = call("sheet.snapshot", json!({ "id": id }));
        let small = call("sheet.snapshot", json!({ "id": id, "packed": true }));
        let want = full["sheets"][0]["cells"].as_array().unwrap().clone();
        assert!(small["sheets"][0]["cells"].as_array().unwrap().len() < want.len() / 2, "{small}");
        assert_eq!(unpack(&small["sheets"][0]), want);
        assert!(full["sheets"][0].get("packed").is_none());
    }
}
