//! SVG path data ⇄ simple segments (used for freeform custGeom and motion paths).

use crate::xml::Node;

#[derive(Debug, Clone, PartialEq)]
pub enum Seg {
    M(f64, f64),
    L(f64, f64),
    C(f64, f64, f64, f64, f64, f64),
    Q(f64, f64, f64, f64),
    Z,
}

fn tokens(d: &str) -> Vec<Result<char, f64>> {
    let b = d.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i] as char;
        if c.is_ascii_alphabetic() && c != 'e' && c != 'E' {
            out.push(Ok(c));
            i += 1;
        } else if c.is_ascii_digit() || c == '-' || c == '+' || c == '.' {
            let st = i;
            let mut seen_dot = false;
            let mut seen_e = false;
            if c == '-' || c == '+' {
                i += 1;
            }
            while i < b.len() {
                let ch = b[i] as char;
                if ch.is_ascii_digit() {
                    i += 1;
                } else if ch == '.' && !seen_dot && !seen_e {
                    seen_dot = true;
                    i += 1;
                } else if (ch == 'e' || ch == 'E') && !seen_e {
                    seen_e = true;
                    i += 1;
                    if i < b.len() && (b[i] == b'-' || b[i] == b'+') {
                        i += 1;
                    }
                } else {
                    break;
                }
            }
            if let Ok(v) = d[st..i].parse::<f64>() {
                out.push(Err(v));
            }
            if i == st {
                i += 1;
            }
        } else {
            i += 1;
        }
    }
    out
}

/// Converts an SVG arc to cubic segments (endpoint parameterisation, SVG spec F.6).
#[allow(clippy::too_many_arguments)]
fn arc_to_cubics(x1: f64, y1: f64, mut rx: f64, mut ry: f64, phi_deg: f64, large: bool, sweep: bool, x2: f64, y2: f64, out: &mut Vec<Seg>) {
    if rx.abs() < 1e-9 || ry.abs() < 1e-9 || ((x1 - x2).abs() < 1e-9 && (y1 - y2).abs() < 1e-9) {
        out.push(Seg::L(x2, y2));
        return;
    }
    rx = rx.abs();
    ry = ry.abs();
    let phi = phi_deg.to_radians();
    let (sp, cp) = phi.sin_cos();
    let dx = (x1 - x2) / 2.0;
    let dy = (y1 - y2) / 2.0;
    let x1p = cp * dx + sp * dy;
    let y1p = -sp * dx + cp * dy;
    let lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if lam > 1.0 {
        rx *= lam.sqrt();
        ry *= lam.sqrt();
    }
    let num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    let den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    let mut co = if den == 0.0 { 0.0 } else { (num / den).max(0.0).sqrt() };
    if large == sweep {
        co = -co;
    }
    let cxp = co * rx * y1p / ry;
    let cyp = -co * ry * x1p / rx;
    let cx = cp * cxp - sp * cyp + (x1 + x2) / 2.0;
    let cy = sp * cxp + cp * cyp + (y1 + y2) / 2.0;
    let ang = |ux: f64, uy: f64, vx: f64, vy: f64| {
        let a = (ux * vy - uy * vx).atan2(ux * vx + uy * vy);
        a
    };
    let t1 = ang(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let mut dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if !sweep && dt > 0.0 {
        dt -= std::f64::consts::TAU;
    } else if sweep && dt < 0.0 {
        dt += std::f64::consts::TAU;
    }
    let n = (dt.abs() / (std::f64::consts::FRAC_PI_2)).ceil().max(1.0) as usize;
    let step = dt / n as f64;
    let k = 4.0 / 3.0 * (step / 4.0).tan();
    let pt = |t: f64| {
        let (s, c) = t.sin_cos();
        (cx + rx * c * cp - ry * s * sp, cy + rx * c * sp + ry * s * cp)
    };
    let dpt = |t: f64| {
        let (s, c) = t.sin_cos();
        (-rx * s * cp - ry * c * sp, -rx * s * sp + ry * c * cp)
    };
    let mut t = t1;
    for i in 0..n {
        let t2 = t + step;
        let (ax, ay) = pt(t);
        let (bx, by) = if i == n - 1 { (x2, y2) } else { pt(t2) };
        let (dax, day) = dpt(t);
        let (dbx, dby) = dpt(t2);
        out.push(Seg::C(ax + k * dax, ay + k * day, bx - k * dbx, by - k * dby, bx, by));
        t = t2;
    }
}

/// Parses SVG path data to absolute segments (H/V/S/T/A are converted).
pub fn parse_svg_path(d: &str) -> Vec<Seg> {
    let toks = tokens(d);
    let mut out = Vec::new();
    let (mut cx, mut cy, mut sx, mut sy) = (0.0, 0.0, 0.0, 0.0);
    let mut last_ctrl: Option<(f64, f64, char)> = None;
    let mut i = 0;
    let mut cmd = 'M';
    let num = |i: &mut usize| -> Option<f64> {
        match toks.get(*i) {
            Some(Err(v)) => {
                *i += 1;
                Some(*v)
            }
            _ => None,
        }
    };
    while i < toks.len() {
        if let Ok(c) = toks[i] {
            cmd = c;
            i += 1;
            if c == 'Z' || c == 'z' {
                out.push(Seg::Z);
                cx = sx;
                cy = sy;
                last_ctrl = None;
                continue;
            }
        } else if cmd == 'Z' || cmd == 'z' {
            i += 1;
            continue;
        }
        let rel = cmd.is_ascii_lowercase();
        let (ox, oy) = if rel { (cx, cy) } else { (0.0, 0.0) };
        let start = i;
        match cmd.to_ascii_uppercase() {
            'M' => {
                if let (Some(x), Some(y)) = (num(&mut i), num(&mut i)) {
                    cx = ox + x;
                    cy = oy + y;
                    sx = cx;
                    sy = cy;
                    out.push(Seg::M(cx, cy));
                    cmd = if rel { 'l' } else { 'L' };
                    last_ctrl = None;
                }
            }
            'L' => {
                if let (Some(x), Some(y)) = (num(&mut i), num(&mut i)) {
                    cx = ox + x;
                    cy = oy + y;
                    out.push(Seg::L(cx, cy));
                    last_ctrl = None;
                }
            }
            'H' => {
                if let Some(x) = num(&mut i) {
                    cx = ox + x;
                    out.push(Seg::L(cx, cy));
                    last_ctrl = None;
                }
            }
            'V' => {
                if let Some(y) = num(&mut i) {
                    cy = (if rel { cy } else { 0.0 }) + y;
                    out.push(Seg::L(cx, cy));
                    last_ctrl = None;
                }
            }
            'C' => {
                let v: Vec<f64> = (0..6).filter_map(|_| num(&mut i)).collect();
                if v.len() == 6 {
                    let s = Seg::C(ox + v[0], oy + v[1], ox + v[2], oy + v[3], ox + v[4], oy + v[5]);
                    last_ctrl = Some((ox + v[2], oy + v[3], 'C'));
                    cx = ox + v[4];
                    cy = oy + v[5];
                    out.push(s);
                }
            }
            'S' => {
                let v: Vec<f64> = (0..4).filter_map(|_| num(&mut i)).collect();
                if v.len() == 4 {
                    let (x1, y1) = match last_ctrl {
                        Some((lx, ly, 'C')) => (2.0 * cx - lx, 2.0 * cy - ly),
                        _ => (cx, cy),
                    };
                    out.push(Seg::C(x1, y1, ox + v[0], oy + v[1], ox + v[2], oy + v[3]));
                    last_ctrl = Some((ox + v[0], oy + v[1], 'C'));
                    cx = ox + v[2];
                    cy = oy + v[3];
                }
            }
            'Q' => {
                let v: Vec<f64> = (0..4).filter_map(|_| num(&mut i)).collect();
                if v.len() == 4 {
                    out.push(Seg::Q(ox + v[0], oy + v[1], ox + v[2], oy + v[3]));
                    last_ctrl = Some((ox + v[0], oy + v[1], 'Q'));
                    cx = ox + v[2];
                    cy = oy + v[3];
                }
            }
            'T' => {
                let v: Vec<f64> = (0..2).filter_map(|_| num(&mut i)).collect();
                if v.len() == 2 {
                    let (x1, y1) = match last_ctrl {
                        Some((lx, ly, 'Q')) => (2.0 * cx - lx, 2.0 * cy - ly),
                        _ => (cx, cy),
                    };
                    out.push(Seg::Q(x1, y1, ox + v[0], oy + v[1]));
                    last_ctrl = Some((x1, y1, 'Q'));
                    cx = ox + v[0];
                    cy = oy + v[1];
                }
            }
            'A' => {
                let v: Vec<f64> = (0..7).filter_map(|_| num(&mut i)).collect();
                if v.len() == 7 {
                    let (x2, y2) = (ox + v[5], oy + v[6]);
                    arc_to_cubics(cx, cy, v[0], v[1], v[2], v[3] != 0.0, v[4] != 0.0, x2, y2, &mut out);
                    cx = x2;
                    cy = y2;
                    last_ctrl = None;
                }
            }
            _ => {}
        }
        if i == start {
            // unknown command or missing numbers: skip a token to make progress
            i += 1;
        }
    }
    out
}

fn n(v: f64) -> String {
    let r = (v * 1000.0).round() / 1000.0;
    if r == r.trunc() {
        format!("{}", r as i64)
    } else {
        format!("{r}")
    }
}

/// Segments → SVG path data.
pub fn to_svg(segs: &[Seg]) -> String {
    let mut s = String::new();
    for g in segs {
        if !s.is_empty() {
            s.push(' ');
        }
        match *g {
            Seg::M(x, y) => s.push_str(&format!("M{} {}", n(x), n(y))),
            Seg::L(x, y) => s.push_str(&format!("L{} {}", n(x), n(y))),
            Seg::C(a, b, c, d, e, f) => s.push_str(&format!("C{} {} {} {} {} {}", n(a), n(b), n(c), n(d), n(e), n(f))),
            Seg::Q(a, b, c, d) => s.push_str(&format!("Q{} {} {} {}", n(a), n(b), n(c), n(d))),
            Seg::Z => s.push('Z'),
        }
    }
    s
}

/// `<a:custGeom>` for an SVG path drawn in a 0..1000 box (path units 0..100000).
pub fn cust_geom(path: &str, closed: bool) -> String {
    let segs = parse_svg_path(path);
    let k = 100.0;
    let p = |x: f64, y: f64| format!("<a:pt x=\"{}\" y=\"{}\"/>", (x * k).round() as i64, (y * k).round() as i64);
    let mut body = String::new();
    let mut started = false;
    for g in &segs {
        match *g {
            Seg::M(x, y) => {
                body.push_str(&format!("<a:moveTo>{}</a:moveTo>", p(x, y)));
                started = true;
            }
            Seg::L(x, y) => {
                if !started {
                    body.push_str(&format!("<a:moveTo>{}</a:moveTo>", p(x, y)));
                    started = true;
                } else {
                    body.push_str(&format!("<a:lnTo>{}</a:lnTo>", p(x, y)));
                }
            }
            Seg::C(a, b, c, d, e, f) => {
                if !started {
                    body.push_str(&format!("<a:moveTo>{}</a:moveTo>", p(a, b)));
                    started = true;
                }
                body.push_str(&format!("<a:cubicBezTo>{}{}{}</a:cubicBezTo>", p(a, b), p(c, d), p(e, f)));
            }
            Seg::Q(a, b, c, d) => {
                if !started {
                    body.push_str(&format!("<a:moveTo>{}</a:moveTo>", p(a, b)));
                    started = true;
                }
                body.push_str(&format!("<a:quadBezTo>{}{}</a:quadBezTo>", p(a, b), p(c, d)));
            }
            Seg::Z => {
                if started {
                    body.push_str("<a:close/>");
                }
            }
        }
    }
    if closed && started && !matches!(segs.last(), Some(Seg::Z)) {
        body.push_str("<a:close/>");
    }
    if !started {
        body.push_str(&format!("<a:moveTo>{}</a:moveTo><a:lnTo>{}</a:lnTo>", p(0.0, 0.0), p(1000.0, 1000.0)));
    }
    let fill_attr = if closed { "" } else { " fill=\"none\"" };
    format!(
        "<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l=\"l\" t=\"t\" r=\"r\" b=\"b\"/><a:pathLst><a:path w=\"100000\" h=\"100000\"{fill_attr}>{body}</a:path></a:pathLst></a:custGeom>"
    )
}

/// `<a:custGeom>` → (SVG path in the 0..1000 box, closed). `ext` = shape size in EMU (for paths without w/h).
pub fn from_cust_geom(g: &Node, ext_w: f64, ext_h: f64) -> (String, bool) {
    let mut segs = Vec::new();
    let mut closed = false;
    if let Some(pl) = g.child("a:pathLst") {
        for path in pl.children_named("a:path") {
            let w = path.attr_f("w").filter(|v| *v > 0.0).unwrap_or(ext_w.max(1.0));
            let h = path.attr_f("h").filter(|v| *v > 0.0).unwrap_or(ext_h.max(1.0));
            let sx = 1000.0 / w;
            let sy = 1000.0 / h;
            let pts = |e: &Node| -> Vec<(f64, f64)> {
                e.children_named("a:pt").map(|p| (p.attr_f("x").unwrap_or(0.0) * sx, p.attr_f("y").unwrap_or(0.0) * sy)).collect()
            };
            let (mut cx, mut cy) = (0.0, 0.0);
            for e in path.elements() {
                let ps = pts(e);
                match e.name.as_str() {
                    "a:moveTo" if !ps.is_empty() => {
                        segs.push(Seg::M(ps[0].0, ps[0].1));
                        (cx, cy) = ps[0];
                    }
                    "a:lnTo" if !ps.is_empty() => {
                        segs.push(Seg::L(ps[0].0, ps[0].1));
                        (cx, cy) = ps[0];
                    }
                    "a:cubicBezTo" if ps.len() >= 3 => {
                        segs.push(Seg::C(ps[0].0, ps[0].1, ps[1].0, ps[1].1, ps[2].0, ps[2].1));
                        (cx, cy) = ps[2];
                    }
                    "a:quadBezTo" if ps.len() >= 2 => {
                        segs.push(Seg::Q(ps[0].0, ps[0].1, ps[1].0, ps[1].1));
                        (cx, cy) = ps[1];
                    }
                    "a:arcTo" => {
                        let wr = e.attr_f("wR").unwrap_or(0.0) * sx;
                        let hr = e.attr_f("hR").unwrap_or(0.0) * sy;
                        let st = (e.attr_f("stAng").unwrap_or(0.0) / 60000.0).to_radians();
                        let sw = (e.attr_f("swAng").unwrap_or(0.0) / 60000.0).to_radians();
                        let ccx = cx - wr * st.cos();
                        let ccy = cy - hr * st.sin();
                        // split into quarter-ish pieces as lines via cubic arcs
                        let steps = ((sw.abs() / std::f64::consts::FRAC_PI_2).ceil() as usize).max(1);
                        let mut a0 = st;
                        for _ in 0..steps {
                            let a1 = a0 + sw / steps as f64;
                            let k = 4.0 / 3.0 * ((a1 - a0) / 4.0).tan();
                            let (p0x, p0y) = (ccx + wr * a0.cos(), ccy + hr * a0.sin());
                            let (p1x, p1y) = (ccx + wr * a1.cos(), ccy + hr * a1.sin());
                            segs.push(Seg::C(
                                p0x - k * wr * a0.sin(),
                                p0y + k * hr * a0.cos(),
                                p1x + k * wr * a1.sin(),
                                p1y - k * hr * a1.cos(),
                                p1x,
                                p1y,
                            ));
                            a0 = a1;
                        }
                        cx = ccx + wr * (st + sw).cos();
                        cy = ccy + hr * (st + sw).sin();
                    }
                    "a:close" => {
                        segs.push(Seg::Z);
                        closed = true;
                    }
                    _ => {}
                }
            }
        }
    }
    (to_svg(&segs), closed)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_relative_and_shorthand() {
        let s = parse_svg_path("m10 10 h20 v20 l-20 0 z");
        assert_eq!(s, vec![Seg::M(10.0, 10.0), Seg::L(30.0, 10.0), Seg::L(30.0, 30.0), Seg::L(10.0, 30.0), Seg::Z]);
        let a = parse_svg_path("M0 0 A10 10 0 0 1 20 0");
        assert!(matches!(a.last(), Some(Seg::C(_, _, _, _, x, y)) if (*x - 20.0).abs() < 1e-6 && y.abs() < 1e-6));
    }
}
