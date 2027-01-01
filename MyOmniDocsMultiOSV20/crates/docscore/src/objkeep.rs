//! What other formats have no words for, kept beside what they do have: the frame round an object and its
//! caption (the object and the caption's paragraphs stand on their own there) and the objects in a shape's
//! text (their pictures and words stand there). Read back, they are put together again, unless another
//! program has changed the words since.
use crate::drawx;
use crate::export::hwp_object::unwrap;
use crate::model::*;

fn letters(text: &str) -> String {
    text.chars().filter(|c| !c.is_whitespace()).collect()
}
fn fx_of(one: &mut Inline) -> Option<&mut crate::objx::ImageX> {
    match one {
        Inline::Image(i) => Some(&mut i.fx),
        Inline::Shape(s) => Some(&mut s.fx),
        _ => None,
    }
}
fn spot(one: &Inline) -> (f32, f32) {
    match one {
        Inline::Image(i) => (i.x, i.y),
        Inline::Shape(s) => (s.place.x, s.place.y),
        _ => (0.0, 0.0),
    }
}

/// A caption's frame to go along with the object it holds: the object in it without its contents.
pub fn frame(shape: &Shape) -> String {
    let mut kept = shape.clone();
    for_each_inline_mut(&mut kept.blocks, &mut |one| match one {
        Inline::Image(i) => {
            (i.src, i.graphic) = (String::new(), None);
            if let Some(o) = i.fx.obj.as_deref_mut() {
                (o.file, o.ole) = (String::new(), String::new());
            }
        }
        Inline::Shape(s) => {
            (s.parts, s.blocks, s.text) = (Vec::new(), Vec::new(), String::new());
            if let Some(f) = s.fx.obj.as_deref_mut().and_then(|o| o.fill.as_mut()) {
                f.src.clear();
            }
        }
        _ => {}
    });
    serde_json::to_string(&kept).unwrap_or_default()
}

/// Puts the frames back round the objects that have one with them.
pub fn reframe(blocks: &mut Vec<Block>) {
    let mut i = 0;
    while i < blocks.len() {
        match &mut blocks[i] {
            Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| reframe(&mut c.blocks)),
            Block::Paragraph(p) => {
                let found = p.inlines.iter_mut().enumerate().find_map(|(k, one)| Some((k, std::mem::take(&mut fx_of(one)?.obj.as_deref_mut()?.framed))).filter(|f| !f.1.is_empty()));
                if let Some((k, frame)) = found.and_then(|(k, json)| Some((k, serde_json::from_str::<Shape>(&json).ok()?))) {
                    if let Some((frame, from, count)) = wrapped(blocks, i, k, frame) {
                        if let Block::Paragraph(p) = &mut blocks[i] {
                            p.inlines[k] = Inline::Shape(frame);
                        }
                        blocks.drain(from..from + count);
                        if from < i {
                            i -= count;
                        }
                    }
                }
            }
            _ => {}
        }
        i += 1;
    }
}

/// The frame with the object in paragraph `i` in it, and which paragraphs are its caption.
fn wrapped(blocks: &[Block], i: usize, k: usize, mut frame: Shape) -> Option<(Shape, usize, usize)> {
    let (stood, caption) = unwrap(&frame)?;
    let Block::Paragraph(p) = &blocks[i] else { return None };
    let inner = p.inlines.get(k)?.clone();
    let words = |list: &[Block]| letters(&drawx::plain(list));
    let count = caption.len();
    let wanted = words(&caption);
    let from = [i + 1, i.wrapping_sub(count)].into_iter().find(|f| f.checked_add(count).and_then(|end| blocks.get(*f..end)).is_some_and(|b| words(b) == wanted))?;
    // (Moved by another program: the frame goes along.)
    let (now, was) = (spot(&inner), spot(&stood));
    if !frame.place.is_inline() {
        (frame.place.x, frame.place.y) = (crate::util::round2(frame.place.x + now.0 - was.0), crate::util::round2(frame.place.y + now.1 - was.1));
    }
    let mut put = false;
    for b in &mut frame.blocks {
        let Block::Paragraph(p) = b else { continue };
        let Some(hole) = p.inlines.iter_mut().find(|one| matches!(one, Inline::Image(_) | Inline::Shape(_))).filter(|_| !put && p.style != "caption") else { continue };
        let mut one = inner.clone();
        match (&mut one, &*hole) {
            (Inline::Image(a), Inline::Image(b)) => {
                let (wrap, align) = b.placement();
                let (wrap, align) = (wrap.to_string(), align.to_string());
                a.set_placement(&wrap, &align);
                (a.x, a.y, a.dist) = (b.x, b.y, b.dist);
                same_place(&mut a.fx, &b.fx);
            }
            (Inline::Shape(a), Inline::Shape(b)) => {
                a.place = b.place.clone();
                same_place(&mut a.fx, &b.fx);
            }
            _ => return None,
        }
        *hole = one;
        put = true;
    }
    put.then_some((frame, from, count))
}

fn same_place(to: &mut crate::objx::ImageX, from: &crate::objx::ImageX) {
    (to.rel_h, to.rel_v, to.rel_x, to.rel_y, to.order) = (from.rel_h.clone(), from.rel_v.clone(), from.rel_x, from.rel_y, from.order);
    (to.align_h, to.align_v) = (from.align_h.clone(), from.align_v.clone());
    let usual = drawx::ObjX::default();
    let f = from.obj.as_deref().unwrap_or(&usual);
    let o = to.more();
    (o.contour, o.side, o.margins, o.at) = (f.contour.clone(), f.side.clone(), f.margins.clone(), f.at.clone());
    (o.by_para, o.by_column, o.overlap, o.loose) = (f.by_para, f.by_column, f.overlap, f.loose);
    if to.obj.as_ref().is_some_and(|o| o.is_empty()) {
        to.obj = None;
    }
}

/// Every address of a file in an object.
fn files(one: &mut Inline, each: &mut dyn FnMut(&mut String)) {
    if let Inline::Image(i) = one {
        each(&mut i.src);
    }
    let Some(fx) = fx_of(one) else { return };
    each(&mut fx.original);
    if let Some(o) = fx.obj.as_deref_mut() {
        each(&mut o.file);
        each(&mut o.ole);
        if let Some(f) = &mut o.fill {
            each(&mut f.src);
        }
    }
}

const PART: &str = "part:";

/// The text of a shape with the objects in it, when there are some (`name`: a file's name in the package).
pub fn text(blocks: &[Block], name: &mut dyn FnMut(&str) -> Option<String>) -> Option<String> {
    let mut kept = blocks.to_vec();
    let mut objects = false;
    for_each_inline_mut(&mut kept, &mut |one| {
        objects |= matches!(one, Inline::Shape(_)) || matches!(one, Inline::Image(i) if i.graphic.is_some());
        files(one, &mut |url| {
            if let Some(file) = Some(&*url).filter(|u| u.starts_with("data:")).and_then(|u| name(u)) {
                *url = format!("{PART}{file}");
            }
        });
    });
    if objects { serde_json::to_string(&kept).ok() } else { None }
}

/// That text again, when its words are still those that stand there now (`shown`).
pub fn text_back(json: &[u8], shown: &[Block], read: &mut dyn FnMut(&str) -> Option<String>) -> Option<Vec<Block>> {
    let mut kept: Vec<Block> = serde_json::from_slice(json).ok()?;
    if letters(&drawx::plain(&crate::export::docx::without_shapes(&kept))) != letters(&drawx::plain(shown)) {
        return None;
    }
    for_each_inline_mut(&mut kept, &mut |one| {
        files(one, &mut |url| {
            if let Some(file) = url.strip_prefix(PART).map(String::from) {
                *url = read(&file).unwrap_or_default();
            }
        })
    });
    Some(kept)
}
