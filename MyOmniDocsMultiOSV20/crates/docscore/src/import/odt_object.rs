//! Drawn shapes and groups of an OpenDocument text (export/odt_object.rs writes them).

use super::{fill_and_line, graphic, picture, place_of, read_blocks, Ctx};
use crate::model::*;
use crate::util::{self, attr, child, round2, Node};
use crate::{drawx, odfx};

fn pair(node: Node, name: &str) -> Option<(f32, f32)> {
    let text = odfx::own(node, name)?;
    let (a, b) = text.split_once(' ')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}
fn length(node: Node, name: &str) -> Option<f32> {
    attr(node, name).and_then(util::parse_length).map(round2)
}
/// Where it is said to be (a turned one: by its transformation; a line: its upper left).
fn corner(node: Node) -> Option<(f32, f32)> {
    if let (Some(x1), Some(x2), Some(y1), Some(y2)) = (length(node, "x1"), length(node, "x2"), length(node, "y1"), length(node, "y2")) {
        return Some((x1.min(x2), y1.min(y2)));
    }
    Some((length(node, "x")?, length(node, "y")?))
}
fn size(node: Node) -> (f32, f32) {
    pair(node, "size").unwrap_or_else(|| {
        let far = |a: &str, b: &str| length(node, a).zip(length(node, b)).map_or(0.0, |(a, b)| (a - b).abs());
        (length(node, "width").unwrap_or_else(|| far("x1", "x2")), length(node, "height").unwrap_or_else(|| far("y1", "y2")))
    })
}

/// Is it one our writer drew?
pub(super) fn ours(node: Node) -> bool {
    odfx::own(node, "kind").is_some()
}

/// A shape our writer drew, or one of another program's group.
fn shape(ctx: &mut Ctx, node: Node) -> Shape {
    let frame = node.tag_name().name() == "frame";
    let mut s = match super::drawn_shape(ctx, node) {
        Inline::Shape(s) => s,
        _ => Shape::default(),
    };
    if frame {
        (s.fill, s.stroke, s.stroke_width) = fill_and_line(ctx, node, true);
        s.kind = "textbox".into();
    }
    (s.width, s.height) = size(node);
    if let Some(inside) = child(node, "text-box") {
        s.name = attr(node, "name").unwrap_or("").to_string();
        s.next = attr(inside, "chain-next-name").unwrap_or("").to_string();
    }
    s.blocks = match child(node, "text-box") {
        Some(inside) => read_blocks(ctx, inside, None),
        None => read_blocks(ctx, node, None),
    };
    s.text = drawx::plain(&s.blocks);
    if s.text.trim().is_empty() && s.blocks.iter().all(|b| matches!(b, Block::Paragraph(p) if p.inlines.is_empty())) {
        s.blocks.clear();
    }
    if let Some(kind) = odfx::own(node, "kind") {
        s.kind = kind;
        let kept = odfx::own(node, "fill").unwrap_or_default();
        let style = attr(node, "style-name").unwrap_or("").to_string();
        match graphic(ctx, &style, "fill").as_deref() {
            // (A fill another program has made plain since is as it says.)
            Some("solid") if s.fx.obj.as_ref().is_some_and(|o| o.fill.as_ref().is_some_and(|f| f.colors.len() > 1 || !f.src.is_empty())) => {
                if let Some(o) = s.fx.obj.as_mut() {
                    o.fill = None;
                }
            }
            Some("solid") => {}
            Some("none") if drawx::outline(&s.kind, s.fx.obj.as_ref().and_then(|o| o.geo.as_ref()), s.width.into(), s.height.into()).ends_with('Z') => {}
            _ => s.fill = kept,
        }
    }
    s
}

fn group(ctx: &mut Ctx, node: Node) -> Shape {
    let mut g = Shape { kind: "group".into(), fx: odfx::ridden(node).unwrap_or_default(), ..Default::default() };
    let mut spots: Vec<(f32, f32, f32, f32)> = Vec::new();
    for n in node.children().filter(|n| n.is_element()) {
        let one = match n.tag_name().name() {
            "g" => Inline::Shape(group(ctx, n)),
            "frame" if child(n, "image").is_some() => match child(n, "image").and_then(|i| picture(ctx, n, i)) {
                Some(Inline::Image(mut i)) => {
                    (i.width, i.height) = size(n);
                    Inline::Image(i)
                }
                _ => continue,
            },
            "frame" | "custom-shape" | "rect" | "ellipse" | "line" => Inline::Shape(shape(ctx, n)),
            _ => continue,
        };
        let (w, h) = match &one {
            Inline::Image(i) => (i.width, i.height),
            Inline::Shape(s) => (s.width, s.height),
            _ => (0.0, 0.0),
        };
        // (A group's own corner is that of what it holds.)
        let at = pair(n, "at").or_else(|| corner(n)).or(match &one {
            Inline::Shape(s) if s.kind == "group" => Some((s.place.x, s.place.y)),
            _ => None,
        });
        let (x, y) = at.unwrap_or_default();
        spots.push((x, y, w, h));
        g.parts.push(one);
    }
    let known = pair(node, "size");
    let base = if known.is_some() { (0.0, 0.0) } else { (spots.iter().map(|s| s.0).fold(f32::MAX, f32::min), spots.iter().map(|s| s.1).fold(f32::MAX, f32::min)) };
    for (one, (x, y, ..)) in g.parts.iter_mut().zip(&spots) {
        let (x, y) = (round2(x - base.0), round2(y - base.1));
        match one {
            Inline::Image(i) => {
                i.set_placement("front", "");
                (i.x, i.y, i.dist) = (x, y, 0.0);
            }
            Inline::Shape(s) => s.place = Place::new("front", "", x, y, 0.0),
            _ => {}
        }
    }
    (g.width, g.height) = known.unwrap_or_else(|| (spots.iter().map(|s| s.0 + s.2).fold(0.0, f32::max) - base.0, spots.iter().map(|s| s.1 + s.3).fold(0.0, f32::max) - base.1));
    // (For what holds it: where it stands; `drawn` gives the outer one its own place.)
    g.place = Place::new("front", "", if base.0 == f32::MAX { 0.0 } else { base.0 }, if base.1 == f32::MAX { 0.0 } else { base.1 }, 0.0);
    g
}

/// A drawn shape or group as it stands in the text.
pub(super) fn drawn(ctx: &mut Ctx, node: Node) -> Shape {
    let group_of = node.tag_name().name() == "g";
    let mut s = if group_of { group(ctx, node) } else { shape(ctx, node) };
    let own = s.place.clone();
    s.place = place_of(ctx, node);
    if group_of && !s.place.is_inline() {
        // A group's parts say where it is: the first part's place less its place in the group.
        let first = node.descendants().skip(1).find(|n| matches!(n.tag_name().name(), "frame" | "custom-shape" | "rect" | "ellipse" | "line"));
        if pair(node, "size").is_none() {
            (s.place.x, s.place.y) = (own.x, own.y);
        } else if let Some(n) = first {
            let mut at = (0.0, 0.0);
            let mut up = Some(n);
            while let Some(u) = up.filter(|u| *u != node) {
                let (x, y) = pair(u, "at").unwrap_or_default();
                at = (at.0 + x, at.1 + y);
                up = u.parent();
            }
            if let Some((x, y)) = corner(n) {
                (s.place.x, s.place.y) = (round2(x - at.0), round2(y - at.1));
            }
        }
    }
    s
}
