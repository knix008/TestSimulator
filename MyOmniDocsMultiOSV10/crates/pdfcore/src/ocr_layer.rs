//! The invisible text layer that makes a scanned page searchable (from recognised words).

use crate::content::n;
use crate::edit::{cm, overlay, usize_arg};
use crate::geom::View;
use crate::obj::Model;
use serde_json::Value;

/// `textLayer { page, words: [{ text, x, y, w, h, baseline, size }] }` (view space, points): each word is
/// drawn invisibly over its picture, stretched to the word's width, so it can be found and selected.
pub fn text_layer(m: &mut Model, v: &Value) -> Result<(), String> {
    let pi = usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let words = v.get("words").and_then(|w| w.as_array()).ok_or("textLayer.words missing")?;
    if words.is_empty() {
        return Ok(());
    }
    let view = View::of(m, page);
    let (_, vh) = view.size();
    let mut fw = crate::fonts::Writer::new(false);
    let mut c = format!("q {} BT 3 Tr\n", cm(view.up_matrix()));
    for w in words {
        let t = w.get("text").and_then(|x| x.as_str()).unwrap_or("").trim();
        if t.is_empty() {
            continue;
        }
        let g = |k: &str| w.get(k).and_then(|x| x.as_f64()).unwrap_or(0.0);
        let (x, y, ww, h) = (g("x"), g("y"), g("w"), g("h"));
        let size = if g("size") > 0.5 { g("size") } else { h.max(1.0) };
        let base = if g("baseline") > 0.0 { g("baseline") } else { y + h * 0.78 };
        let s = fw.shape(m, t);
        let f = crate::fonts::page_font(m, page, s.font);
        let natural = s.width(size);
        let tz = if natural > 0.0 { (ww / natural * 100.0).clamp(10.0, 1000.0) } else { 100.0 };
        c += &format!("/{f} {} Tf {} Tz 1 0 0 1 {} {} Tm {} Tj\n", n(size), n(tz), n(x), n(vh - base), s.show());
    }
    c += "ET Q\n";
    overlay(m, page, &c);
    Ok(())
}
