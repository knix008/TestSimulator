//! The newer diagram algorithms (bending and alternating flows, funnels, gears, segmented and arc cycles,
//! radial layouts, honeycombs, paired arrows, stacked and nested shapes, table hierarchies, the cycle matrix,
//! segmented and stepped pyramids, accent, chevron and bracket lists, and the picture layouts), and the
//! turning and mirroring that make variants of every layout. A child module of `diagram`.

use super::*;

/// Draws `base` when it is one of the algorithms here (else false: `diagram::draw` has it).
pub(super) fn draw(out: &mut Out, look: &Look, base: &str, id: &str, nodes: &[Node], w: f64, h: f64) -> bool {
    let gap = (w.min(h) * 0.04).clamp(3.0, 18.0);
    match base {
        "bendingProcess" => bending(out, look, nodes, w, h, gap),
        "alternatingFlow" => alternating(out, look, nodes, w, h, gap),
        "continuousArrowProcess" => continuous(out, look, nodes, w, h, gap),
        "circleArrowProcess" => circle_arrows(out, look, nodes, w, h, gap),
        "stepDownProcess" => step_down(out, look, nodes, w, h),
        "upwardArrow" => upward(out, look, nodes, w, h),
        "segmentedCycle" | "blockArcCycle" => segments(out, look, nodes, w, h, base == "blockArcCycle"),
        "divergingRadial" | "convergingRadial" => radial_arrows(out, look, nodes, w, h, base == "divergingRadial"),
        "gear" => gears(out, look, nodes, w, h),
        "tableHierarchy" => table_hierarchy(out, look, nodes, w, h, gap),
        "stackedVenn" => stacked_venn(out, look, nodes, w, h),
        "radialVenn" => radial_venn(out, look, nodes, w, h),
        "nestedTarget" => nested(out, look, nodes, w, h),
        "funnel" => funnel(out, look, nodes, w, h, gap),
        "opposingArrows" | "divergingArrows" | "convergingArrows" => pair_arrows(out, look, nodes, w, h, gap, base),
        "hexagonCluster" | "hexagonPictures" => honeycomb(out, look, nodes, w, h, base == "hexagonPictures"),
        "cycleMatrix" => cycle_matrix(out, look, nodes, w, h, gap),
        "segmentedPyramid" => segmented_pyramid(out, look, nodes, w, h),
        "steppedPyramid" => stepped_pyramid(out, look, nodes, w, h, gap),
        "squareAccentList" => accent_list(out, look, nodes, w, h, gap),
        "verticalChevronList" | "bracketList" => row_list(out, look, nodes, w, h, gap, base == "bracketList"),
        "radialList" => radial_list(out, look, nodes, w, h, gap),
        _ if category(id) == "picture" => pictures(out, look, base, nodes, w, h, gap),
        _ => return false,
    }
    true
}

// ───────────────────────── helpers

/// A box of text without fill or outline, in the dark text colour.
fn label<'a>(out: &'a mut Out, look: &Look, x: f64, y: f64, w: f64, h: f64, t: &Node, align: &str, max: f64) -> &'a mut El {
    let el = out.shape("rect", x, y, w, h, Some(body(&t.text, &flatten(t), w, h, align, max)));
    el.fill = Some(Fill::None);
    el.line = None;
    let dk = look.dark_text();
    if let Some(tb) = &mut el.text {
        tb.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()).for_each(|r| r.color = dk.clone());
    }
    el
}

/// A polygon (points in the layout box) as a free-form shape with its own box.
fn polygon<'a>(out: &'a mut Out, pts: &[(f64, f64)], text: Option<(&Node, f64)>) -> &'a mut El {
    let (x0, y0) = pts.iter().fold((f64::MAX, f64::MAX), |a, p| (a.0.min(p.0), a.1.min(p.1)));
    let (x1, y1) = pts.iter().fold((f64::MIN, f64::MIN), |a, p| (a.0.max(p.0), a.1.max(p.1)));
    let mut path = String::new();
    for (i, p) in pts.iter().enumerate() {
        path.push_str(&format!("{}{} {} ", if i == 0 { "M" } else { "L" }, util::fmt(util::round2(p.0 - x0)), util::fmt(util::round2(p.1 - y0))));
    }
    path.push('Z');
    let (w, h) = ((x1 - x0).max(1.0), (y1 - y0).max(1.0));
    let tb = text.map(|(t, k)| body(&t.text, &flatten(t), w * k, h * k, "center", 24.0));
    out.custom(x0, y0, w, h, path, tb)
}

fn arc(cx: f64, cy: f64, r: f64, a0: f64, a1: f64) -> Vec<(f64, f64)> {
    let steps = (((a1 - a0).abs() / (PI / 24.0)).ceil() as usize).max(2);
    (0..=steps).map(|k| a0 + (a1 - a0) * k as f64 / steps as f64).map(|a| (cx + r * a.cos(), cy + r * a.sin())).collect()
}

fn arrow_look(look: &Look, el: &mut El, i: usize) {
    el.fill = Some(Fill::solid(&util::mix(&look.base(i), "#ffffff", 0.4)));
    el.line = None;
}

/// A node's picture, or a light frame where it goes.
fn picture<'a>(out: &'a mut Out, look: &Look, t: &Node, i: usize, (x, y, w, h): (f64, f64, f64, f64), cut: Option<&str>) -> &'a mut El {
    let el = match &t.pic {
        Some(src) => {
            out.els.push(El::new("image", util::round2(x), util::round2(y), util::round2(w.max(1.0)), util::round2(h.max(1.0))));
            let el = out.els.last_mut().unwrap();
            el.src = Some(src.clone());
            el.shape = cut.map(String::from);
            el
        }
        None => {
            let el = out.shape(cut.unwrap_or("rect"), x, y, w, h, None);
            let base = look.base(i);
            el.fill = Some(Fill::solid(&util::mix(&base, "#ffffff", 0.78)));
            el.line = Some(Line::new(&util::mix(&base, "#ffffff", 0.35), 1.0));
            el
        }
    };
    el.name = format!("node:{}", t.index);
    el
}

// ───────────────────────── process

fn bending(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let n = nodes.len();
    let (cols, rows) = grid(n, w, h, 1.5);
    let aw = (gap * 2.5).max(10.0);
    let bw = (w - aw * (cols as f64 - 1.0)) / cols as f64;
    let bh = ((h - aw * (rows as f64 - 1.0)) / rows as f64).min(bw * 0.7);
    let top = (h - (bh * rows as f64 + aw * (rows as f64 - 1.0))) / 2.0;
    let place = |i: usize| {
        let r = i / cols;
        let c = if r % 2 == 0 { i % cols } else { cols - 1 - i % cols };
        (c as f64 * (bw + aw), top + r as f64 * (bh + aw), r)
    };
    for (i, t) in nodes.iter().enumerate() {
        let (x, y, r) = place(i);
        let el = out.shape("roundRect", x, y, bw, bh, Some(body(&t.text, &flatten(t), bw, bh, "center", 26.0)));
        look.node(el, i, 0);
        if i + 1 < n {
            let (nx, _, nr) = place(i + 1);
            let a = aw * 0.6;
            let el = if nr == r {
                let ax = if nx > x { x + bw + aw * 0.2 } else { x - aw * 0.8 };
                out.shape(if nx > x { "rightArrow" } else { "leftArrow" }, ax, y + bh / 2.0 - a / 2.0, a, a, None)
            } else {
                out.shape("downArrow", x + bw / 2.0 - a / 2.0, y + bh + aw * 0.2, a, a, None)
            };
            arrow_look(look, el, i);
        }
    }
}

fn alternating(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let n = nodes.len();
    let band = out.shape("rightArrow", 0.0, h * 0.42, w, h * 0.16, None);
    look.soft(band, 0);
    band.line = None;
    let cw = w / n as f64;
    for (i, t) in nodes.iter().enumerate() {
        let cx = cw * (i as f64 + 0.5);
        let d = (h * 0.1).min(cw * 0.3);
        let dot = out.shape("ellipse", cx - d / 2.0, h * 0.5 - d / 2.0, d, d, None);
        look.node(dot, i, 0);
        let bw = (cw * 1.6).min(w) - gap;
        let bx = (cx - bw / 2.0).clamp(0.0, w - bw);
        let (by, bh) = if i % 2 == 0 { (0.0, h * 0.38) } else { (h * 0.62, h * 0.38) };
        let el = out.shape("roundRect", bx, by, bw, bh, Some(body(&t.text, &flatten(t), bw, bh, "center", 24.0)));
        look.node(el, i, 0);
    }
}

fn continuous(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let n = nodes.len();
    let arrow = out.shape("rightArrow", 0.0, h * 0.08, w, h * 0.84, None);
    look.soft(arrow, 0);
    arrow.line = None;
    let room = w * 0.84;
    let bw = (room - gap * (n as f64 - 1.0)) / n as f64;
    for (i, t) in nodes.iter().enumerate() {
        let el = out.shape("roundRect", w * 0.03 + i as f64 * (bw + gap), h * 0.3, bw, h * 0.4, Some(body(&t.text, &flatten(t), bw, h * 0.4, "center", 24.0)));
        look.node(el, i, 0);
    }
}

fn circle_arrows(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let n = nodes.len();
    let rh = h / n as f64;
    let d = (rh * 0.78).min(w * 0.3);
    let stroke = Line::new(&util::mix(&look.base(0), "#ffffff", 0.3), 2.0);
    for (i, t) in nodes.iter().enumerate() {
        let cx = if i % 2 == 0 { d / 2.0 } else { d * 1.1 };
        let y = i as f64 * rh + (rh - d) / 2.0;
        if i + 1 < n {
            let nx = if i % 2 == 0 { d * 1.1 } else { d / 2.0 };
            out.line((cx, y + d), (nx, y + rh + (rh - d) / 2.0), &stroke, true);
        }
        let el = out.shape("ellipse", cx - d / 2.0, y, d, d, Some(body(&t.text, &[], d, d, "center", 22.0)));
        look.node(el, i, 0);
        if !t.children.is_empty() {
            let lx = d * 1.6 + gap;
            label(out, look, lx, i as f64 * rh, w - lx, rh, &Node { text: String::new(), ..t.clone() }, "left", 20.0);
        }
    }
}

fn step_down(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64) {
    let n = nodes.len();
    let bh = h / (n as f64 * 0.85 + 0.15);
    let bw = if n > 1 { w * 0.5 } else { w };
    let step = if n > 1 { (w - bw) / (n as f64 - 1.0) } else { 0.0 };
    let stroke = Line::new(&util::mix(&look.base(0), "#ffffff", 0.3), 2.0);
    for i in 0..n.saturating_sub(1) {
        let (x, y) = (i as f64 * step, i as f64 * bh * 0.85);
        let (nx, ny) = (x + step, y + bh * 0.85);
        let lx = x + bw * 0.12;
        out.line((lx, y + bh * 0.7), (lx, ny + bh * 0.4), &stroke, false);
        out.line((lx, ny + bh * 0.4), (nx, ny + bh * 0.4), &stroke, true);
    }
    for (i, t) in nodes.iter().enumerate() {
        let (x, y) = (i as f64 * step, i as f64 * bh * 0.85);
        let el = out.shape("roundRect", x + if i > 0 { bw * 0.25 } else { 0.0 }, y, bw * if i > 0 { 0.75 } else { 1.0 }, bh * 0.7, Some(body(&t.text, &flatten(t), bw * 0.75, bh * 0.7, "center", 24.0)));
        look.node(el, i, 0);
    }
}

fn upward(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64) {
    let n = nodes.len();
    let el = out.shape("swooshArrow", 0.0, h * 0.25, w, h * 0.75, None);
    look.soft(el, 0);
    el.line = None;
    let d = w.min(h) * 0.07;
    for (i, t) in nodes.iter().enumerate() {
        let k = (i as f64 + 1.0) / (n as f64 + 1.0);
        let (cx, cy) = (w * k, h * (0.9 - 0.62 * k.powf(1.3)));
        let dot = out.shape("ellipse", cx - d / 2.0, cy - d / 2.0, d, d, None);
        look.node(dot, i, 0);
        let lw = (w / (n as f64 + 1.0)).min(w - cx);
        let lh = (cy - d).max(h * 0.12);
        label(out, look, cx - d / 2.0, (cy - d / 2.0 - lh).max(0.0), lw, lh.min(cy), t, "left", 20.0).text.as_mut().unwrap().v_align = "bottom".into();
    }
}

// ───────────────────────── cycle

fn segments(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, ring: bool) {
    let n = nodes.len();
    let (cx, cy) = (w / 2.0, h / 2.0);
    let r = w.min(h) / 2.0 * 0.96;
    if n == 1 && !ring {
        let el = out.shape("ellipse", cx - r, cy - r, r * 2.0, r * 2.0, Some(body(&nodes[0].text, &flatten(&nodes[0]), r, r, "center", 28.0)));
        look.node(el, 0, 0);
        return;
    }
    let pad = if ring { 0.06 } else { 0.0 };
    for (i, t) in nodes.iter().enumerate() {
        let a0 = -PI / 2.0 + 2.0 * PI * (i as f64 + pad) / n as f64;
        let a1 = -PI / 2.0 + 2.0 * PI * (i as f64 + 1.0 - pad) / n as f64;
        let mut pts = arc(cx, cy, r, a0, a1);
        if ring {
            let mut inner = arc(cx, cy, r * 0.58, a0, a1);
            inner.reverse();
            pts.extend(inner);
        } else {
            pts.insert(0, (cx, cy));
        }
        let el = polygon(out, &pts, Some((t, 0.62)));
        look.node(el, i, 0);
        // The text sits in the middle of the segment.
        let mid = (a0 + a1) / 2.0;
        let (tx, ty) = (cx + r * if ring { 0.79 } else { 0.58 } * mid.cos(), cy + r * if ring { 0.79 } else { 0.58 } * mid.sin());
        let (ex, ey, ew, eh) = (el.x, el.y, el.w, el.h);
        if let Some(tb) = &mut el.text {
            let (dx, dy) = (tx - (ex + ew / 2.0), ty - (ey + eh / 2.0));
            tb.insets = [(4.0 + dx * 2.0).max(2.0), (4.0 + dy * 2.0).max(2.0), (4.0 - dx * 2.0).max(2.0), (4.0 - dy * 2.0).max(2.0)];
        }
    }
}

fn radial_arrows(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, outward: bool) {
    let (cx, cy) = (w / 2.0, h / 2.0);
    let center = &nodes[0];
    let around: Vec<Node> = if nodes.len() > 1 { nodes[1..].to_vec() } else { center.children.clone() };
    let m = around.len().max(1);
    let big = w.min(h) * 0.32;
    let ring = w.min(h) / 2.0 * 0.7;
    let small = (2.0 * ring * (PI / m as f64).sin() * 0.62).min(w.min(h) * 0.28).max(22.0);
    let stroke = Line::new(&util::mix(&look.base(0), "#ffffff", 0.25), (w.min(h) * 0.012).clamp(2.0, 5.0));
    for i in 0..around.len() {
        let a = -PI / 2.0 + 2.0 * PI * i as f64 / m as f64;
        let inner = (cx + big / 2.0 * 1.08 * a.cos(), cy + big / 2.0 * 1.08 * a.sin());
        let outer = (cx + (ring - small * 0.58) * a.cos(), cy + (ring - small * 0.58) * a.sin());
        if outward { out.line(inner, outer, &stroke, true) } else { out.line(outer, inner, &stroke, true) }
    }
    let el = out.shape("ellipse", cx - big / 2.0, cy - big / 2.0, big, big, Some(body(&center.text, &[], big, big, "center", 26.0)));
    look.node(el, 0, 0);
    for (i, t) in around.iter().enumerate() {
        let a = -PI / 2.0 + 2.0 * PI * i as f64 / m as f64;
        let (px, py) = (cx + ring * a.cos(), cy + ring * a.sin());
        let el = out.shape(if outward { "ellipse" } else { "roundRect" }, px - small / 2.0, py - small / 2.0, small, small * if outward { 1.0 } else { 0.7 }, Some(body(&t.text, &flatten(t), small, small * 0.7, "center", 20.0)));
        look.node(el, i + 1, 0);
    }
}

fn gears(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64) {
    let n = nodes.len();
    let s = (h * 0.62).min(w / (n as f64 * 0.78 + 0.22));
    let left = (w - (s * 0.78 * (n as f64 - 1.0) + s)) / 2.0;
    for (i, t) in nodes.iter().enumerate() {
        let k = if i % 2 == 0 { 1.0 } else { 0.8 };
        let g = s * k;
        let x = left + i as f64 * s * 0.78 + (s - g) / 2.0;
        let y = (h - s * 1.3) / 2.0 + if i % 2 == 0 { 0.0 } else { s * 0.42 };
        let el = out.shape(if i % 2 == 0 { "gear9" } else { "gear6" }, x, y.max(0.0), g, g, Some(body(&t.text, &flatten(t), g * 0.55, g * 0.55, "center", 22.0)));
        look.node(el, i, 0);
    }
}

// ───────────────────────── hierarchy

fn table_hierarchy(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    fn leaves(n: &Node) -> usize {
        if n.children.is_empty() { 1 } else { n.children.iter().map(leaves).sum() }
    }
    fn depth(n: &Node) -> usize {
        1 + n.children.iter().map(depth).max().unwrap_or(0)
    }
    let total: usize = nodes.iter().map(leaves).sum();
    let levels = nodes.iter().map(depth).max().unwrap_or(1);
    let slot = w / total.max(1) as f64;
    let row = h / levels as f64;
    fn place(out: &mut Out, look: &Look, n: &Node, start: f64, lvl: usize, slot: f64, row: f64, gap: f64, i: usize) {
        let span = leaves(n) as f64 * slot;
        let el = out.shape("rect", start + gap / 2.0, lvl as f64 * row + gap / 2.0, span - gap, row - gap, Some(body(&n.text, &[], span - gap, row - gap, "center", 24.0)));
        look.node(el, if look.colors == "colorful" { lvl } else { i }, lvl.min(1));
        let mut at = start;
        for k in &n.children {
            place(out, look, k, at, lvl + 1, slot, row, gap, i);
            at += leaves(k) as f64 * slot;
        }
    }
    let mut at = 0.0;
    for (i, t) in nodes.iter().enumerate() {
        place(out, look, t, at, 0, slot, row, gap, i);
        at += leaves(t) as f64 * slot;
    }
}

// ───────────────────────── relationship

fn stacked_venn(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64) {
    let n = nodes.len();
    let d = h.min(w);
    let step = d / (n as f64 + 0.6);
    for (i, t) in nodes.iter().enumerate() {
        let di = d - step * i as f64;
        let el = out.shape("ellipse", (w - di) / 2.0, h - di, di, di, Some(body(&t.text, &flatten(t), di * 0.7, step * 0.9, "center", 22.0)));
        look.node(el, i, 0);
        if let Some(tb) = &mut el.text {
            tb.v_align = "top".into();
            tb.insets = [di * 0.15, step * 0.12, di * 0.15, 3.0];
        }
    }
}

fn radial_venn(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64) {
    let (cx, cy) = (w / 2.0, h / 2.0);
    let around = &nodes[1..];
    let m = around.len().max(1);
    let big = w.min(h) * 0.26;
    let small = big * 0.62;
    for (i, t) in around.iter().enumerate() {
        let a = -PI / 2.0 + 2.0 * PI * i as f64 / m as f64;
        let (px, py) = (cx + big * 1.38 * a.cos(), cy + big * 1.38 * a.sin());
        let el = out.shape("ellipse", px - small, py - small, small * 2.0, small * 2.0, Some(body(&t.text, &flatten(t), small * 1.3, small * 1.3, "center", 20.0)));
        look.node(el, i + 1, 0);
        if let Some(Fill::Solid { alpha, .. }) = &mut el.fill {
            *alpha = 0.7;
        }
    }
    let el = out.shape("ellipse", cx - big, cy - big, big * 2.0, big * 2.0, Some(body(&nodes[0].text, &flatten(&nodes[0]), big * 1.3, big * 1.3, "center", 26.0)));
    look.node(el, 0, 0);
    if let Some(Fill::Solid { alpha, .. }) = &mut el.fill {
        *alpha = 0.85;
    }
}

fn nested(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64) {
    let n = nodes.len();
    let (sx, sy) = (w * 0.38 / n as f64, h * 0.62 / n as f64);
    for (i, t) in nodes.iter().enumerate() {
        let (x, y) = (sx * i as f64, sy * i as f64);
        let (bw, bh) = (w - 2.0 * x, h - y);
        let el = out.shape("roundRect", x, y, bw, bh, Some(body(&t.text, &flatten(t), bw * 0.9, sy * 0.95, "left", 22.0)));
        look.node(el, i, 0);
        el.adj = Some([("adj".to_string(), 6000.0)].into_iter().collect());
        if let Some(tb) = &mut el.text {
            tb.v_align = "top".into();
        }
    }
}

fn funnel(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let n = nodes.len();
    let bands = if n > 1 { n - 1 } else { 1 };
    let fh = if n > 1 { h * 0.72 } else { h };
    let fw = w.min(h * 1.3);
    let ox = (w - fw) / 2.0;
    let width = |f: f64| fw * (1.0 - 0.72 * f);
    let bh = fh / bands as f64;
    for (i, t) in nodes.iter().take(bands).enumerate() {
        let (f0, f1) = (i as f64 / bands as f64, (i as f64 + 1.0) / bands as f64);
        let (w0, w1) = (width(f0), width(f1));
        let y0 = i as f64 * bh;
        let pts = [(ox + (fw - w0) / 2.0, y0), (ox + (fw + w0) / 2.0, y0), (ox + (fw + w1) / 2.0, y0 + bh - gap * 0.3), (ox + (fw - w1) / 2.0, y0 + bh - gap * 0.3)];
        let el = polygon(out, &pts, Some((t, 0.66)));
        look.node(el, i, 0);
    }
    if n > 1 {
        let last = &nodes[n - 1];
        let a = (h - fh) * 0.35;
        let arrow = out.shape("downArrow", w / 2.0 - a / 2.0, fh + gap * 0.2, a, a, None);
        arrow_look(look, arrow, 0);
        let (rw, rh) = (fw * 0.45, h - fh - a - gap * 0.6);
        let el = out.shape("roundRect", (w - rw) / 2.0, h - rh, rw, rh, Some(body(&last.text, &flatten(last), rw, rh, "center", 24.0)));
        look.node(el, n - 1, 0);
    }
}

fn pair_arrows(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64, kind: &str) {
    let first = nodes[0].clone();
    let mut second = nodes.get(1).cloned().unwrap_or_default();
    for extra in nodes.iter().skip(2) {
        second.children.push(Node { text: extra.text.clone(), ..Default::default() });
    }
    let shapes = match kind {
        "opposingArrows" => ["upArrow", "downArrow"],
        "divergingArrows" => ["leftArrow", "rightArrow"],
        _ => ["rightArrow", "leftArrow"],
    };
    let aw = (w - gap) / 2.0;
    let ah = if kind == "opposingArrows" { h } else { h * 0.62 };
    for (i, t) in [first, second].iter().enumerate() {
        let x = i as f64 * (aw + gap);
        let el = out.shape(shapes[i], x, (h - ah) / 2.0, aw, ah, Some(body(&t.text, &flatten(t), aw * 0.6, ah * 0.6, "center", 24.0)));
        look.node(el, i, 0);
    }
}

fn honeycomb(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, pictures: bool) {
    let n = nodes.len();
    let cols = ((n as f64 * w / h.max(1.0)).sqrt().round() as usize).clamp(1, n);
    let rows = n.div_ceil(cols);
    let hw = (w / (cols as f64 * 0.78 + 0.22)).min(h / (rows as f64 + 0.5) / 0.88);
    let hh = hw * 0.88;
    let left = (w - (hw * (cols as f64 * 0.78 + 0.22))) / 2.0;
    for (i, t) in nodes.iter().enumerate() {
        let (c, r) = (i % cols, i / cols);
        let x = left + c as f64 * hw * 0.78;
        let y = r as f64 * hh + if c % 2 == 1 { hh / 2.0 } else { 0.0 };
        if pictures {
            picture(out, look, t, i, (x, y, hw, hh), Some("hexagon"));
            let lh = hh * 0.3;
            let el = out.shape("rect", x + hw * 0.22, y + hh - lh - hh * 0.06, hw * 0.56, lh, Some(body(&t.text, &[], hw * 0.56, lh, "center", 18.0)));
            look.node(el, i, 0);
            if let Some(Fill::Solid { alpha, .. }) = &mut el.fill {
                *alpha = 0.82;
            }
        } else {
            let el = out.shape("hexagon", x, y, hw, hh, Some(body(&t.text, &flatten(t), hw * 0.7, hh * 0.8, "center", 22.0)));
            look.node(el, i, 0);
        }
    }
}

// ───────────────────────── matrix and pyramid

fn cycle_matrix(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let (title, cells): (Option<&Node>, Vec<Node>) = if nodes.len() == 1 { (Some(&nodes[0]), nodes[0].children.clone()) } else { (None, nodes.to_vec()) };
    let (cx, cy) = (w / 2.0, h / 2.0);
    let r = w.min(h) * 0.3;
    let corners = [(0.0, 0.0), (w * 0.72, 0.0), (w * 0.72, h * 0.62), (0.0, h * 0.62)];
    for (i, t) in cells.iter().take(4).enumerate() {
        if !t.children.is_empty() {
            let (x, y) = corners[i];
            let el = out.shape("roundRect", x, y, w * 0.28, h * 0.38, Some(body("", &flatten(t), w * 0.28, h * 0.38, "left", 18.0)));
            look.soft(el, i);
        }
    }
    for (i, t) in cells.iter().take(4).enumerate() {
        let a0 = PI + PI / 2.0 * i as f64 + 0.03;
        let a1 = a0 + PI / 2.0 - 0.06;
        let mid = (a0 + a1) / 2.0;
        let (ox, oy) = (gap * 0.4 * mid.cos(), gap * 0.4 * mid.sin());
        let mut pts = vec![(cx + ox, cy + oy)];
        pts.extend(arc(cx + ox, cy + oy, r, a0, a1));
        let el = polygon(out, &pts, Some((&Node { text: t.text.clone(), ..Default::default() }, 0.6)));
        look.node(el, i, 0);
    }
    if let Some(t) = title {
        let c = r * 0.62;
        let el = out.shape("ellipse", cx - c / 2.0, cy - c / 2.0, c, c, Some(body(&t.text, &[], c, c, "center", 22.0)));
        look.soft(el, 0);
    }
}

fn segmented_pyramid(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64) {
    let n = nodes.len();
    let rows = ((n as f64).sqrt().ceil() as usize).max(1);
    let pw = w.min(h * 1.15);
    let ph = h;
    let cx = w / 2.0;
    let tw = pw / rows as f64;
    let rh = ph / rows as f64;
    let mut k = 0;
    for r in 0..rows {
        let xl = cx - (r as f64 + 1.0) * tw / 2.0;
        let (y0, y1) = (r as f64 * rh, (r as f64 + 1.0) * rh);
        for j in 0..(2 * r + 1) {
            let up = j % 2 == 0;
            let b = xl + (j / 2) as f64 * tw;
            let pts = if up { vec![(b + tw / 2.0, y0), (b + tw, y1), (b, y1)] } else { vec![(b + tw / 2.0, y0), (b + tw * 1.5, y0), (b + tw, y1)] };
            let t = nodes.get(k);
            let el = polygon(out, &pts, t.map(|t| (t, 0.5)));
            if t.is_some() {
                look.node(el, k, 0);
                if let Some(tb) = &mut el.text {
                    tb.v_align = if up { "bottom" } else { "top" }.into();
                }
            } else {
                look.soft(el, 0);
            }
            k += 1;
        }
    }
}

fn stepped_pyramid(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let n = nodes.len();
    let sh = h / n as f64;
    for (i, t) in nodes.iter().enumerate() {
        let bw = w * (i as f64 + 1.0) / n as f64;
        let el = out.shape("rect", (w - bw) / 2.0, i as f64 * sh, bw, sh - gap * 0.4, Some(body(&t.text, &flatten(t), bw, sh, "center", 24.0)));
        look.node(el, i, 0);
    }
}

// ───────────────────────── lists

fn accent_list(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let n = nodes.len();
    let cw = (w - gap * 2.0 * (n as f64 - 1.0)) / n as f64;
    for (i, t) in nodes.iter().enumerate() {
        let x = i as f64 * (cw + gap * 2.0);
        let head = h * 0.18;
        let sq = head * 0.45;
        let el = out.shape("rect", x, (head - sq) / 2.0, sq, sq, None);
        look.node(el, i, 0);
        let title = label(out, look, x + sq + gap * 0.5, 0.0, cw - sq - gap * 0.5, head, &Node { text: t.text.clone(), ..Default::default() }, "left", 24.0);
        title.text.as_mut().unwrap().paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()).for_each(|r| r.bold = true);
        out.line((x, head), (x + cw, head), &Line::new(&look.base(i), 2.0), false);
        if !t.children.is_empty() {
            let el = label(out, look, x, head + gap * 0.5, cw, h - head - gap * 0.5, &Node { text: String::new(), ..t.clone() }, "left", 20.0);
            el.text.as_mut().unwrap().v_align = "top".into();
        }
    }
}

/// Rows with a chevron (or a title and a brace) at the left and the details beside it.
fn row_list(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64, brace: bool) {
    let n = nodes.len();
    let rh = (h - gap * (n as f64 - 1.0)) / n as f64;
    for (i, t) in nodes.iter().enumerate() {
        let y = i as f64 * (rh + gap);
        let cw = (w * 0.26).min(rh * 2.2);
        let rest = Node { text: String::new(), ..t.clone() };
        if brace {
            let el = out.shape("roundRect", 0.0, y, cw, rh, Some(body(&t.text, &[], cw, rh, "center", 24.0)));
            look.node(el, i, 0);
            let b = out.shape("leftBrace", cw + gap, y, (w * 0.04).max(6.0), rh, None);
            b.fill = Some(Fill::None);
            b.line = Some(Line::new(&look.base(i), 1.5));
            let lx = cw + gap * 2.0 + (w * 0.04).max(6.0);
            label(out, look, lx, y, w - lx, rh, &rest, "left", 20.0);
        } else {
            // The chevron points down: a turned chevron, its box h × w about the same middle.
            let (cx, cy) = (cw / 2.0, y + rh / 2.0);
            let el = out.shape("chevron", cx - rh / 2.0, cy - cw / 2.0, rh, cw, None);
            el.rot = 90.0;
            look.node(el, i, 0);
            let title = label(out, look, 0.0, y, cw, rh, &Node { text: t.text.clone(), ..Default::default() }, "center", 22.0);
            let on = look.on_fill(&look.base(i));
            title.text.as_mut().unwrap().paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()).for_each(|r| r.color = on.clone());
            let el = out.shape("rect", cw + gap, y, w - cw - gap, rh, Some(body("", &flatten(t), w - cw - gap, rh, "left", 20.0)));
            look.soft(el, i);
        }
    }
}

fn radial_list(out: &mut Out, look: &Look, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let around = if nodes.len() > 1 { nodes[1..].to_vec() } else { nodes[0].children.clone() };
    let m = around.len().max(1);
    let d = (h * 0.62).min(w * 0.34);
    let (cx, cy) = (d / 2.0, h / 2.0);
    let rh = h / m as f64;
    let s = (rh * 0.7).min(w * 0.14);
    let sx = d + gap * 3.0;
    let stroke = look.connector();
    for i in 0..around.len() {
        let y = i as f64 * rh + rh / 2.0;
        out.line((cx + d / 2.0 * 0.9, cy), (sx, y), &stroke, false);
    }
    let el = out.shape("ellipse", 0.0, cy - d / 2.0, d, d, Some(body(&nodes[0].text, &[], d, d, "center", 26.0)));
    look.node(el, 0, 0);
    for (i, t) in around.iter().enumerate() {
        let y = i as f64 * rh + rh / 2.0;
        let el = out.shape("ellipse", sx, y - s / 2.0, s, s, None);
        look.node(el, i + 1, 0);
        label(out, look, sx + s + gap, y - rh / 2.0, w - sx - s - gap, rh, t, "left", 22.0);
    }
}

// ───────────────────────── pictures

fn caption<'a>(out: &'a mut Out, look: &Look, t: &Node, i: usize, (x, y, w, h): (f64, f64, f64, f64), filled: bool) -> &'a mut El {
    if filled {
        let el = out.shape("rect", x, y, w, h, Some(body(&t.text, &flatten(t), w, h, "center", 20.0)));
        look.node(el, i, 0);
        el
    } else {
        label(out, look, x, y, w, h, t, "center", 20.0)
    }
}

fn pictures(out: &mut Out, look: &Look, id: &str, nodes: &[Node], w: f64, h: f64, gap: f64) {
    let n = nodes.len();
    match id {
        "captionedPictures" | "pictureGrid" | "framedPictures" | "bendingPictureCaption" => {
            let (cols, rows) = grid(n, w + gap, h + gap, 1.1);
            let cw = (w - gap * (cols as f64 - 1.0)) / cols as f64;
            let ch = (h - gap * (rows as f64 - 1.0)) / rows as f64;
            for (i, t) in nodes.iter().enumerate() {
                let (x, y) = ((i % cols) as f64 * (cw + gap), (i / cols) as f64 * (ch + gap));
                match id {
                    "captionedPictures" => {
                        picture(out, look, t, i, (x, y, cw, ch * 0.74), None);
                        caption(out, look, t, i, (x, y + ch * 0.76, cw, ch * 0.24), false);
                    }
                    "pictureGrid" => {
                        picture(out, look, t, i, (x, y, cw, ch), None);
                        let el = caption(out, look, t, i, (x, y + ch * 0.74, cw, ch * 0.26), true);
                        if let Some(Fill::Solid { alpha, .. }) = &mut el.fill {
                            *alpha = 0.8;
                        }
                        el.line = None;
                    }
                    "framedPictures" => {
                        let p = picture(out, look, t, i, (x + gap * 0.3, y + gap * 0.3, cw - gap * 0.6, ch * 0.72), None);
                        p.line = Some(Line::new("#ffffff", (gap * 0.5).max(3.0)));
                        p.shadow = Some(Shadow::default());
                        caption(out, look, t, i, (x, y + ch * 0.76, cw, ch * 0.24), false);
                    }
                    _ => {
                        picture(out, look, t, i, (x, y, cw * 0.88, ch * 0.82), None);
                        caption(out, look, t, i, (x + cw * 0.4, y + ch * 0.62, cw * 0.6, ch * 0.38), true);
                    }
                }
            }
        }
        "circlePictureList" | "titlePictureLineup" => {
            let cw = (w - gap * (n as f64 - 1.0)) / n as f64;
            for (i, t) in nodes.iter().enumerate() {
                let x = i as f64 * (cw + gap);
                if id == "circlePictureList" {
                    let d = (cw * 0.86).min(h * 0.62);
                    picture(out, look, t, i, (x + (cw - d) / 2.0, h * 0.04, d, d), Some("ellipse"));
                    caption(out, look, t, i, (x, h * 0.04 + d + gap * 0.5, cw, h - d - h * 0.04 - gap * 0.5), false);
                } else {
                    caption(out, look, t, i, (x, 0.0, cw, h * 0.22), true);
                    picture(out, look, t, i, (x, h * 0.22 + gap * 0.5, cw, h * 0.78 - gap * 0.5), None);
                }
            }
        }
        "pictureStrips" | "snapshotPictureList" => {
            let (cols, rows) = if id == "pictureStrips" { grid(n, w + gap, h + gap, 3.0) } else { (1, n) };
            let cw = (w - gap * 2.0 * (cols as f64 - 1.0)) / cols as f64;
            let ch = (h - gap * (rows as f64 - 1.0)) / rows as f64;
            for (i, t) in nodes.iter().enumerate() {
                let (x, y) = ((i % cols) as f64 * (cw + gap * 2.0), (i / cols) as f64 * (ch + gap));
                let pw = (ch * if id == "pictureStrips" { 1.0 } else { 1.3 }).min(cw * 0.4);
                if id == "pictureStrips" {
                    let el = out.shape("rect", x + pw * 0.5, y + ch * 0.12, cw - pw * 0.5, ch * 0.76, Some(body(&t.text, &flatten(t), cw - pw * 1.1, ch * 0.76, "left", 22.0)));
                    look.soft(el, i);
                    if let Some(tb) = &mut el.text {
                        tb.insets[0] = pw * 0.6;
                    }
                    picture(out, look, t, i, (x, y, pw, ch), None);
                } else {
                    picture(out, look, t, i, (x, y, pw, ch), None);
                    let el = label(out, look, x + pw + gap, y, cw - pw - gap, ch, t, "left", 22.0);
                    if let Some(tb) = &mut el.text {
                        if let Some(r) = tb.paragraphs.first_mut().and_then(|p| p.runs.first_mut()) {
                            r.bold = true;
                        }
                    }
                }
            }
        }
        "pictureAccentList" => {
            let cw = (w - gap * (n as f64 - 1.0)) / n as f64;
            for (i, t) in nodes.iter().enumerate() {
                let x = i as f64 * (cw + gap);
                let head = h * 0.2;
                let d = head * 1.1;
                let el = out.shape("roundRect", x, d * 0.4, cw, head, Some(body(&t.text, &[], cw - d * 0.6, head, "center", 22.0)));
                look.node(el, i, 0);
                if let Some(tb) = &mut el.text {
                    tb.insets[0] = d * 0.7;
                }
                picture(out, look, t, i, (x - d * 0.1, 0.0, d, d), Some("ellipse")).line = Some(Line::new("#ffffff", 2.0));
                if !t.children.is_empty() {
                    let top = d * 0.4 + head + gap * 0.4;
                    let el = out.shape("rect", x + cw * 0.05, top, cw * 0.95, h - top, Some(body("", &flatten(t), cw * 0.95, h - top, "left", 18.0)));
                    look.soft(el, i);
                    if let Some(tb) = &mut el.text {
                        tb.v_align = "top".into();
                    }
                }
            }
        }
        "circularPictureCallout" => {
            let d = h.min(w * 0.55);
            picture(out, look, &nodes[0], 0, (0.0, (h - d) / 2.0, d, d), Some("ellipse"));
            caption(out, look, &nodes[0], 0, (d * 0.15, (h + d) / 2.0 - d * 0.28, d * 0.7, d * 0.2), true);
            let rest = &nodes[1..];
            let m = rest.len().max(1);
            let rh = h / m as f64;
            for (i, t) in rest.iter().enumerate() {
                let s = (rh * 0.8).min(w * 0.14);
                let y = i as f64 * rh + (rh - s) / 2.0;
                let x = d * 0.86 + (1.0 - ((i as f64 + 0.5) / m as f64 - 0.5).abs() * 2.0) * d * 0.08;
                picture(out, look, t, i + 1, (x, y, s, s), Some("ellipse"));
                caption(out, look, t, i + 1, (x + s + gap * 0.5, y, (w - x - s - gap * 0.5).max(10.0), s), false);
            }
        }
        // accentedPicture: the first picture fills the box, the others are small circles at the right.
        _ => {
            let side = if n > 1 { w * 0.22 } else { 0.0 };
            let big = (0.0, 0.0, w - side - if n > 1 { gap } else { 0.0 }, h);
            picture(out, look, &nodes[0], 0, big, None);
            caption(out, look, &nodes[0], 0, (gap, h * 0.7, big.2 * 0.5, h * 0.22), true);
            let rest = &nodes[1..];
            let m = rest.len().max(1);
            let rh = h / m as f64;
            for (i, t) in rest.iter().enumerate() {
                let s = (rh * 0.62).min(side * 0.8);
                let x = w - side + (side - s) / 2.0;
                let y = i as f64 * rh;
                picture(out, look, t, i + 1, (x, y, s, s), Some("ellipse"));
                caption(out, look, t, i + 1, (w - side, y + s, side, rh - s), false);
            }
        }
    }
}

// ───────────────────────── turning and mirroring

/// The numbers of an SVG path (absolute M, L, C, Q pairs) mapped point by point.
fn map_path(path: &str, f: impl Fn(f64, f64) -> (f64, f64)) -> String {
    let mut out = String::new();
    let mut nums: Vec<f64> = Vec::new();
    let flush = |nums: &mut Vec<f64>, out: &mut String| {
        for pair in nums.chunks(2) {
            if let [x, y] = pair {
                let (a, b) = f(*x, *y);
                out.push_str(&format!("{} {} ", util::fmt(util::round2(a)), util::fmt(util::round2(b))));
            }
        }
        nums.clear();
    };
    let mut token = String::new();
    for c in path.chars().chain(std::iter::once(' ')) {
        if c.is_ascii_digit() || c == '.' || (c == '-' && token.is_empty()) || c == 'e' {
            token.push(c);
            continue;
        }
        if !token.is_empty() {
            if let Ok(v) = token.parse() {
                nums.push(v);
            }
            token.clear();
        }
        if c == '-' {
            token.push(c);
        } else if c.is_ascii_alphabetic() {
            flush(&mut nums, &mut out);
            out.push(c);
        }
    }
    flush(&mut nums, &mut out);
    out.trim_end().to_string()
}

/// A shape laid out in the turned box (x ↔ y) put back: rows become columns.
pub(super) fn turn(e: &mut El) {
    std::mem::swap(&mut e.x, &mut e.y);
    std::mem::swap(&mut e.w, &mut e.h);
    if e.kind == "line" {
        std::mem::swap(&mut e.flip_h, &mut e.flip_v);
        return;
    }
    if let Some(c) = &mut e.custom {
        std::mem::swap(&mut c.w, &mut c.h);
        c.path = map_path(&c.path, |x, y| (y, x));
    }
    let turned = |s: &str| match s {
        "rightArrow" => Some("downArrow"),
        "leftArrow" => Some("upArrow"),
        "downArrow" => Some("rightArrow"),
        "upArrow" => Some("leftArrow"),
        _ => None,
    };
    if let Some(s) = e.shape.as_deref().and_then(turned) {
        e.shape = Some(s.into());
    } else if matches!(e.shape.as_deref(), Some("homePlate" | "chevron" | "swooshArrow")) {
        // Pointing shapes turn a quarter about their middle (their own box keeps its proportions).
        let (cx, cy) = (e.x + e.w / 2.0, e.y + e.h / 2.0);
        std::mem::swap(&mut e.w, &mut e.h);
        e.x = cx - e.w / 2.0;
        e.y = cy - e.h / 2.0;
        e.rot = (e.rot + 90.0) % 360.0;
    }
    if let Some(t) = &mut e.text {
        t.insets = [t.insets[1], t.insets[0], t.insets[3], t.insets[2]];
    }
}

/// A shape mirrored across a box of `size` (left ↔ right when `across`, else top ↔ bottom).
pub(super) fn mirror(e: &mut El, size: f64, across: bool) {
    let turned = e.rot.rem_euclid(180.0) > 45.0 && e.rot.rem_euclid(180.0) < 135.0;
    if across {
        e.x = size - e.x - e.w;
    } else {
        e.y = size - e.y - e.h;
    }
    if e.kind == "line" {
        if across { e.flip_h = !e.flip_h } else { e.flip_v = !e.flip_v }
        return;
    }
    if let Some(c) = &mut e.custom {
        let (cw, ch) = (c.w, c.h);
        c.path = map_path(&c.path, |x, y| if across { (cw - x, y) } else { (x, ch - y) });
        return;
    }
    let flip = match e.shape.as_deref() {
        Some("rightArrow") if across => Some("leftArrow"),
        Some("leftArrow") if across => Some("rightArrow"),
        Some("downArrow") if !across => Some("upArrow"),
        Some("upArrow") if !across => Some("downArrow"),
        _ => None,
    };
    if let Some(s) = flip {
        e.shape = Some(s.into());
    } else if matches!(e.shape.as_deref(), Some("homePlate" | "chevron" | "triangle" | "swooshArrow" | "trapezoid")) {
        if across != turned { e.flip_h = !e.flip_h } else { e.flip_v = !e.flip_v }
    }
}
