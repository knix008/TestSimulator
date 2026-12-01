//! svgcore for the page: compiled to WebAssembly (no wasm-bindgen) and called synchronously.
//!   svg_alloc(len) → ptr            reserve `len` bytes (a request, or pixels for svg_trace)
//!   svg_call(ptr, len) → ptr        run {"method": …, "args": {…}}; the result buffer is JSON
//!                                   {"ok": value} or {"error": "message"}
//!   svg_result_len(ptr) → len       that buffer's length
//!   svg_free(ptr, len)              give a buffer back
//!   svg_mat_mul(12 × f64), svg_mat_inv(6 × f64) → write 6 numbers to svg_mat_out() (no JSON: these run
//!                                   thousands of times while dragging)
//!   svg_trace(ptr, len, w, h, colors) → ptr   trace RGBA pixels (JSON result as for svg_call)
//!   svg_encode(req, req_len, px, px_len) → ptr  RGBA pixels → a picture file (PNG, BMP, GIF, TIFF, ICO,
//!                                   PDF); the result buffer is 0 + the file's bytes, or 1 + an error message
//! src/editor/rustcore.js is the other side.

use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use svgcore::geom::{self, Matrix, Pt};
use svgcore::{colors, geometry, markdown, pathdata as pd, raster, samples, shapes, svgtext, templates, trace};

thread_local! {
    static LENS: RefCell<HashMap<usize, usize>> = RefCell::new(HashMap::new());
}
static mut MAT: [f64; 6] = [0.0; 6];

#[no_mangle]
pub extern "C" fn svg_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len.max(1));
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr` and `len` must come from svg_alloc or a result buffer.
#[no_mangle]
pub unsafe extern "C" fn svg_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    LENS.with(|l| l.borrow_mut().remove(&(ptr as usize)));
}

#[no_mangle]
pub extern "C" fn svg_result_len(ptr: *const u8) -> usize {
    LENS.with(|l| l.borrow().get(&(ptr as usize)).copied().unwrap_or(0))
}

fn reply(value: Result<Value, String>) -> *mut u8 {
    let body = match value {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "error": e }),
    };
    let mut bytes = serde_json::to_vec(&body).unwrap_or_else(|_| b"{\"error\":\"encode\"}".to_vec());
    bytes.shrink_to_fit();
    let (len, ptr) = (bytes.len(), bytes.as_mut_ptr());
    std::mem::forget(bytes);
    LENS.with(|l| l.borrow_mut().insert(ptr as usize, len));
    ptr
}

/// # Safety
/// `ptr`/`len`: a UTF-8 request written into a buffer from svg_alloc.
#[no_mangle]
pub unsafe extern "C" fn svg_call(ptr: *const u8, len: usize) -> *mut u8 {
    let input = std::slice::from_raw_parts(ptr, len);
    reply(match serde_json::from_slice::<Value>(input) {
        Ok(req) => {
            let method = req.get("method").and_then(Value::as_str).unwrap_or("").to_string();
            let args = req.get("args").cloned().unwrap_or(Value::Null);
            call(&method, &args)
        }
        Err(e) => Err(format!("bad request: {e}")),
    })
}

#[no_mangle]
pub extern "C" fn svg_mat_out() -> *const f64 {
    std::ptr::addr_of!(MAT) as *const f64
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn svg_mat_mul(a1: f64, b1: f64, c1: f64, d1: f64, e1: f64, f1: f64, a2: f64, b2: f64, c2: f64, d2: f64, e2: f64, f2: f64) {
    let m = geom::multiply(&Matrix { a: a1, b: b1, c: c1, d: d1, e: e1, f: f1 }, &Matrix { a: a2, b: b2, c: c2, d: d2, e: e2, f: f2 });
    unsafe { MAT = [m.a, m.b, m.c, m.d, m.e, m.f] };
}

#[no_mangle]
pub extern "C" fn svg_mat_inv(a: f64, b: f64, c: f64, d: f64, e: f64, f: f64) {
    let m = geom::invert(&Matrix { a, b, c, d, e, f });
    unsafe { MAT = [m.a, m.b, m.c, m.d, m.e, m.f] };
}

/// # Safety
/// `ptr`/`len`: w × h RGBA bytes written into a buffer from svg_alloc.
#[no_mangle]
pub unsafe extern "C" fn svg_trace(ptr: *const u8, len: usize, w: usize, h: usize, colors: usize) -> *mut u8 {
    let rgba = std::slice::from_raw_parts(ptr, len);
    reply(if rgba.len() == w * h * 4 { serde_json::to_value(trace::trace_pixels(rgba, w, h, colors)).map_err(|e| e.to_string()) } else { Err("bad pixel data".into()) })
}

/// A buffer of `status` (0 ok, 1 error) and then `body`.
fn bytes_reply(result: Result<Vec<u8>, String>) -> *mut u8 {
    let mut bytes = match result {
        Ok(body) => {
            let mut v = Vec::with_capacity(body.len() + 1);
            v.push(0);
            v.extend_from_slice(&body);
            v
        }
        Err(e) => {
            let mut v = vec![1];
            v.extend_from_slice(e.as_bytes());
            v
        }
    };
    bytes.shrink_to_fit();
    let (len, ptr) = (bytes.len(), bytes.as_mut_ptr());
    std::mem::forget(bytes);
    LENS.with(|l| l.borrow_mut().insert(ptr as usize, len));
    ptr
}

/// # Safety
/// `req`/`req_len`: a JSON request {format, width, height, …}; `px`/`px_len`: RGBA bytes; both from svg_alloc.
#[no_mangle]
pub unsafe extern "C" fn svg_encode(req: *const u8, req_len: usize, px: *const u8, px_len: usize) -> *mut u8 {
    let request = std::slice::from_raw_parts(req, req_len);
    let rgba = std::slice::from_raw_parts(px, px_len);
    bytes_reply(serde_json::from_slice::<Value>(request).map_err(|e| format!("bad request: {e}")).and_then(|a| {
        let (w, h) = (opt::<usize>(&a, "width", 0), opt::<usize>(&a, "height", 0));
        match opt::<String>(&a, "format", String::new()).as_str() {
            "png" => raster::encode_png(rgba, w, h),
            "bmp" => raster::encode_bmp(rgba, w, h),
            "gif" => raster::encode_gif(rgba, w, h, opt(&a, "transparent", true)),
            "tiff" => raster::encode_tiff(rgba, w, h, opt(&a, "alpha", true)),
            "ico" => raster::encode_ico(rgba, w, h),
            "pdf" => raster::encode_pdf(rgba, w, h, opt(&a, "pageWidth", 595.0), opt(&a, "pageHeight", 842.0), &opt::<String>(&a, "title", "Drawing".into()), &opt::<String>(&a, "author", String::new()), &opt::<String>(&a, "date", String::new())),
            other => Err(format!("unknown picture format {other}")),
        }
    }))
}

// ───────────────────────── the binary interface (no JSON) for what runs while drawing and dragging
//
// Input: numbers in IN (svg_in_f64(len) → ptr), text in IN_TEXT (svg_in_text(len) → ptr).
// Output: numbers in OUT (svg_out_f64() → ptr, svg_out_f64_len()), text in OUT_TEXT.
// Segments: per segment a code (0 M, 1 L, 2 C, 3 Z) and its numbers (M/L: x y; C: x1 y1 x2 y2 x y).
// Nodes: n subpaths, per subpath closed (0/1), node count, per node x y, hin? (0/1) x y, hout? x y, kind
// (0 corner, 1 smooth, 2 symmetric, −1 unset).

thread_local! {
    static IN: RefCell<Vec<f64>> = RefCell::new(Vec::new());
    static IN_TEXT: RefCell<Vec<u8>> = RefCell::new(Vec::new());
    static OUT: RefCell<Vec<f64>> = RefCell::new(Vec::new());
    static OUT_TEXT: RefCell<String> = RefCell::new(String::new());
}

#[no_mangle]
pub extern "C" fn svg_in_f64(len: usize) -> *mut f64 {
    IN.with(|b| {
        let mut b = b.borrow_mut();
        b.clear();
        b.resize(len, 0.0);
        b.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn svg_in_text(len: usize) -> *mut u8 {
    IN_TEXT.with(|b| {
        let mut b = b.borrow_mut();
        b.clear();
        b.resize(len, 0);
        b.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn svg_out_f64() -> *const f64 {
    OUT.with(|b| b.borrow().as_ptr())
}
#[no_mangle]
pub extern "C" fn svg_out_f64_len() -> usize {
    OUT.with(|b| b.borrow().len())
}
#[no_mangle]
pub extern "C" fn svg_out_text() -> *const u8 {
    OUT_TEXT.with(|b| b.borrow().as_ptr())
}
#[no_mangle]
pub extern "C" fn svg_out_text_len() -> usize {
    OUT_TEXT.with(|b| b.borrow().len())
}

fn in_text() -> String {
    IN_TEXT.with(|b| String::from_utf8_lossy(&b.borrow()).into_owned())
}
fn in_nums() -> Vec<f64> {
    IN.with(|b| b.borrow().clone())
}
fn put_nums(v: Vec<f64>) -> usize {
    let n = v.len();
    OUT.with(|b| *b.borrow_mut() = v);
    n
}
fn put_text(s: String) -> usize {
    let n = s.len();
    OUT_TEXT.with(|b| *b.borrow_mut() = s);
    n
}

fn decode_segs(v: &[f64]) -> Vec<pd::Seg> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < v.len() {
        let code = v[i] as i32;
        i += 1;
        match code {
            0 if i + 2 <= v.len() => {
                out.push(pd::Seg::M { x: v[i], y: v[i + 1] });
                i += 2;
            }
            1 if i + 2 <= v.len() => {
                out.push(pd::Seg::L { x: v[i], y: v[i + 1] });
                i += 2;
            }
            2 if i + 6 <= v.len() => {
                out.push(pd::Seg::C { x1: v[i], y1: v[i + 1], x2: v[i + 2], y2: v[i + 3], x: v[i + 4], y: v[i + 5] });
                i += 6;
            }
            3 => out.push(pd::Seg::Z),
            _ => break,
        }
    }
    out
}

fn encode_segs(segs: &[pd::Seg]) -> Vec<f64> {
    let mut out = Vec::with_capacity(segs.len() * 7);
    for s in segs {
        match *s {
            pd::Seg::M { x, y } => out.extend([0.0, x, y]),
            pd::Seg::L { x, y } => out.extend([1.0, x, y]),
            pd::Seg::C { x1, y1, x2, y2, x, y } => out.extend([2.0, x1, y1, x2, y2, x, y]),
            pd::Seg::Z => out.push(3.0),
        }
    }
    out
}

fn kind_code(k: Option<&str>) -> f64 {
    match k {
        Some("corner") => 0.0,
        Some("smooth") => 1.0,
        Some("symmetric") => 2.0,
        _ => -1.0,
    }
}

fn encode_subs(subs: &[pd::Sub]) -> Vec<f64> {
    let mut out = vec![subs.len() as f64];
    for s in subs {
        out.push(if s.closed { 1.0 } else { 0.0 });
        out.push(s.nodes.len() as f64);
        for n in &s.nodes {
            out.extend([n.x, n.y]);
            match n.hin {
                Some(h) => out.extend([1.0, h.x, h.y]),
                None => out.extend([0.0, 0.0, 0.0]),
            }
            match n.hout {
                Some(h) => out.extend([1.0, h.x, h.y]),
                None => out.extend([0.0, 0.0, 0.0]),
            }
            out.push(kind_code(n.kind.as_deref()));
        }
    }
    out
}

fn decode_subs(v: &[f64]) -> Vec<pd::Sub> {
    let mut subs = Vec::new();
    let count = v.first().copied().unwrap_or(0.0) as usize;
    let mut i = 1;
    for _ in 0..count {
        if i + 2 > v.len() {
            break;
        }
        let closed = v[i] != 0.0;
        let n = v[i + 1] as usize;
        i += 2;
        let mut nodes = Vec::with_capacity(n);
        for _ in 0..n {
            if i + 9 > v.len() {
                break;
            }
            let hin = (v[i + 2] != 0.0).then_some(Pt { x: v[i + 3], y: v[i + 4] });
            let hout = (v[i + 5] != 0.0).then_some(Pt { x: v[i + 6], y: v[i + 7] });
            let kind = match v[i + 8] as i32 {
                0 => Some("corner".to_string()),
                1 => Some("smooth".to_string()),
                2 => Some("symmetric".to_string()),
                _ => None,
            };
            nodes.push(pd::Node { x: v[i], y: v[i + 1], hin, hout, kind });
            i += 9;
        }
        subs.push(pd::Sub { closed, nodes });
    }
    subs
}

fn decode_points(v: &[f64]) -> Vec<Pt> {
    v.chunks_exact(2).map(|c| Pt { x: c[0], y: c[1] }).collect()
}

/// normalize(IN_TEXT) → OUT segments.
#[no_mangle]
pub extern "C" fn svg_b_normalize() -> usize {
    put_nums(encode_segs(&pd::normalize(&in_text())))
}
/// serialize(IN segments, precision) → OUT_TEXT.
#[no_mangle]
pub extern "C" fn svg_b_serialize(precision: usize) -> usize {
    put_text(pd::serialize(&decode_segs(&in_nums()), precision))
}
/// transformSegments(IN segments, m) → OUT segments.
#[no_mangle]
pub extern "C" fn svg_b_transform(a: f64, b: f64, c: f64, d: f64, e: f64, f: f64) -> usize {
    put_nums(encode_segs(&pd::transform_segments(&decode_segs(&in_nums()), &Matrix { a, b, c, d, e, f })))
}
/// transformPath(IN_TEXT, m, precision) → OUT_TEXT.
#[no_mangle]
pub extern "C" fn svg_b_transform_path(a: f64, b: f64, c: f64, d: f64, e: f64, f: f64, precision: usize) -> usize {
    put_text(pd::transform_path(&in_text(), &Matrix { a, b, c, d, e, f }, precision))
}
/// segmentsBounds(IN segments, or IN_TEXT path data when `from_text`) → OUT [x, y, w, h] or [].
#[no_mangle]
pub extern "C" fn svg_b_bounds(from_text: u32) -> usize {
    let segs = if from_text != 0 { pd::normalize(&in_text()) } else { decode_segs(&in_nums()) };
    put_nums(pd::segments_bounds(&segs).map(|r| vec![r.x, r.y, r.width, r.height]).unwrap_or_default())
}
/// flatten(IN segments, samples) → OUT [count, (closed, n, x y …) …].
#[no_mangle]
pub extern "C" fn svg_b_flatten(samples: usize) -> usize {
    let polys = pd::flatten(&decode_segs(&in_nums()), samples);
    let mut out = vec![polys.len() as f64];
    for p in polys {
        out.push(if p.closed { 1.0 } else { 0.0 });
        out.push(p.points.len() as f64);
        for q in p.points {
            out.extend([q.x, q.y]);
        }
    }
    put_nums(out)
}
/// toNodes(IN_TEXT path data, or IN segments) → OUT nodes.
#[no_mangle]
pub extern "C" fn svg_b_to_nodes(from_text: u32) -> usize {
    let segs = if from_text != 0 { pd::normalize(&in_text()) } else { decode_segs(&in_nums()) };
    put_nums(encode_subs(&pd::to_nodes(&segs)))
}
/// fromNodes(IN nodes) → OUT segments.
#[no_mangle]
pub extern "C" fn svg_b_from_nodes() -> usize {
    put_nums(encode_segs(&pd::from_nodes(&decode_subs(&in_nums()))))
}
/// nodesToPath(IN nodes, precision) → OUT_TEXT.
#[no_mangle]
pub extern "C" fn svg_b_nodes_to_path(precision: usize) -> usize {
    put_text(pd::nodes_to_path(&decode_subs(&in_nums()), precision))
}
/// freehandPath(IN points, smoothing, closed) → OUT segments; mode 1: smoothThrough; 2: polyPath.
#[no_mangle]
pub extern "C" fn svg_b_points_path(mode: u32, smoothing: f64, closed: u32) -> usize {
    let pts = decode_points(&in_nums());
    let segs = match mode {
        1 => pd::smooth_through(&pts, closed != 0),
        2 => pd::poly_path(&pts, closed != 0),
        _ => pd::freehand_path(&pts, smoothing, closed != 0),
    };
    put_nums(encode_segs(&segs))
}
/// simplifyPoints(IN points, epsilon) → OUT points.
#[no_mangle]
pub extern "C" fn svg_b_simplify_points(epsilon: f64) -> usize {
    put_nums(pd::simplify_points(&decode_points(&in_nums()), epsilon).into_iter().flat_map(|p| [p.x, p.y]).collect())
}
/// pointsString(IN points, precision) → OUT_TEXT.
#[no_mangle]
pub extern "C" fn svg_b_points_string(precision: usize) -> usize {
    put_text(pd::points_string(&decode_points(&in_nums()), precision))
}
/// parsePoints(IN_TEXT) → OUT points.
#[no_mangle]
pub extern "C" fn svg_b_parse_points() -> usize {
    put_nums(pd::parse_points(&in_text()).into_iter().flat_map(|p| [p.x, p.y]).collect())
}

// ───────────────────────── the methods

fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, String> {
    serde_json::from_value(args.get(name).cloned().unwrap_or(Value::Null)).map_err(|e| format!("{name}: {e}"))
}

fn opt<T: DeserializeOwned>(args: &Value, name: &str, default: T) -> T {
    match args.get(name) {
        None | Some(Value::Null) => default,
        Some(v) => serde_json::from_value(v.clone()).unwrap_or(default),
    }
}

fn out<T: serde::Serialize>(v: T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

/// Segments from either `d` (path data) or `segs` (normalized segments).
fn segs_of(args: &Value) -> Result<Vec<pd::Seg>, String> {
    match args.get("d") {
        Some(Value::String(d)) => Ok(pd::normalize(d)),
        _ => arg(args, "segs"),
    }
}

fn call(method: &str, a: &Value) -> Result<Value, String> {
    let precision = || opt::<usize>(a, "precision", 3);
    match method {
        // path data
        "parsePath" => out(pd::parse_path(&arg::<String>(a, "d")?)),
        "normalize" => match a.get("commands") {
            Some(Value::Array(_)) => out(pd::normalize_commands(&arg::<Vec<pd::Command>>(a, "commands")?)),
            _ => out(pd::normalize(&arg::<String>(a, "d")?)),
        },
        "arcToCubics" => out(pd::arc_to_cubics(arg(a, "p0")?, arg(a, "rx")?, arg(a, "ry")?, arg(a, "angle")?, opt::<f64>(a, "large", 0.0) != 0.0, opt::<f64>(a, "sweep", 0.0) != 0.0, arg(a, "p1")?)),
        "serialize" => out(pd::serialize(&arg::<Vec<pd::Seg>>(a, "segs")?, precision())),
        "transformSegments" => out(pd::transform_segments(&arg::<Vec<pd::Seg>>(a, "segs")?, &arg(a, "m")?)),
        "transformPath" => out(pd::transform_path(&arg::<String>(a, "d")?, &arg(a, "m")?, precision())),
        "cubicPoint" => out(pd::cubic_point(arg(a, "p0")?, arg(a, "p1")?, arg(a, "p2")?, arg(a, "p3")?, arg(a, "t")?)),
        "splitCubic" => out(pd::split_cubic(arg(a, "p0")?, arg(a, "p1")?, arg(a, "p2")?, arg(a, "p3")?, arg(a, "t")?)),
        "segmentsBounds" => out(pd::segments_bounds(&segs_of(a)?)),
        "flatten" => out(pd::flatten(&segs_of(a)?, opt(a, "samples", 16))),
        "pathLength" => out(pd::path_length(&segs_of(a)?)),
        "toNodes" => out(pd::to_nodes(&segs_of(a)?)),
        "nodeKind" => out(pd::node_kind(&arg(a, "node")?)),
        "fromNodes" => out(pd::from_nodes(&arg::<Vec<pd::Sub>>(a, "subs")?)),
        "nodesToPath" => out(pd::nodes_to_path(&arg::<Vec<pd::Sub>>(a, "subs")?, precision())),
        "nodeSegments" => out(pd::node_segments(&arg::<Vec<pd::Sub>>(a, "subs")?)),
        "nearestSegment" => out(pd::nearest_segment(&arg::<Vec<pd::Sub>>(a, "subs")?, arg(a, "p")?)),
        "insertNode" => {
            let (sub, index) = pd::insert_node(&arg(a, "sub")?, arg(a, "index")?, arg(a, "t")?);
            out(json!({ "sub": sub, "index": index }))
        }
        "deleteNodes" => out(pd::delete_nodes(&arg::<Vec<pd::Sub>>(a, "subs")?, &arg::<Vec<(usize, usize)>>(a, "picks")?)),
        "setNodeKind" => out(pd::set_node_kind(&arg(a, "node")?, &arg::<String>(a, "kind")?, opt::<Option<Pt>>(a, "prev", None), opt::<Option<Pt>>(a, "next", None))),
        "reverseNodes" => out(pd::reverse_nodes(&arg::<Vec<pd::Sub>>(a, "subs")?)),
        "reversePath" => out(pd::reverse_path(&arg::<String>(a, "d")?, precision())),
        "countNodes" => out(pd::count_nodes(&arg::<String>(a, "d")?)),
        "rectPath" => out(pd::rect_path(arg(a, "x")?, arg(a, "y")?, arg(a, "w")?, arg(a, "h")?, opt(a, "rx", 0.0), opt(a, "ry", f64::NAN))),
        "ellipsePath" => out(pd::ellipse_path(arg(a, "cx")?, arg(a, "cy")?, arg(a, "rx")?, arg(a, "ry")?)),
        "polyPath" => out(pd::poly_path(&arg::<Vec<Pt>>(a, "points")?, opt(a, "closed", false))),
        "parsePoints" => out(pd::parse_points(&opt::<String>(a, "text", String::new()))),
        "pointsString" => out(pd::points_string(&arg::<Vec<Pt>>(a, "points")?, precision())),
        "starPoints" => out(pd::star_points(arg(a, "cx")?, arg(a, "cy")?, arg(a, "corners")?, arg(a, "r1")?, arg(a, "r2")?, opt(a, "rotation", -90.0), opt(a, "star", true))),
        "roundedPolygon" => out(pd::rounded_polygon(&arg::<Vec<Pt>>(a, "points")?, opt(a, "rounding", 0.0))),
        "spiralPath" => out(pd::spiral_path(arg(a, "cx")?, arg(a, "cy")?, arg(a, "r0")?, arg(a, "r1")?, opt(a, "turns", 3.0), opt(a, "rotation", 0.0), opt(a, "divergence", 1.0))),
        "simplifyPoints" => out(pd::simplify_points(&arg::<Vec<Pt>>(a, "points")?, arg(a, "epsilon")?)),
        "smoothThrough" => out(pd::smooth_through(&arg::<Vec<Pt>>(a, "points")?, opt(a, "closed", false))),
        "freehandPath" => out(pd::freehand_path(&arg::<Vec<Pt>>(a, "points")?, opt(a, "smoothing", 50.0), opt(a, "closed", false))),
        // matrices
        "parseTransform" => out(geom::parse_transform(&opt::<String>(a, "text", String::new()))),
        "transformString" => out(geom::transform_string(&arg(a, "m")?, opt(a, "precision", 4))),
        "decompose" => out(geom::decompose(&arg(a, "m")?)),
        "rotate" => out(geom::rotate(arg(a, "deg")?, opt(a, "cx", 0.0), opt(a, "cy", 0.0))),
        "snapAngle" => out(geom::snap_angle(arg(a, "origin")?, arg(a, "p")?, opt(a, "step", 15.0))),
        "fmt" => out(geom::fmt(arg(a, "n")?, precision())),
        // geometry
        "boolean" => out(geometry::boolean(&arg::<String>(a, "op")?, &arg::<Vec<geometry::Operand>>(a, "operands")?)?),
        "knife" => out(geometry::knife(&arg::<Vec<geometry::Operand>>(a, "shapes")?, &arg::<Vec<[f64; 2]>>(a, "blade")?)?),
        "reshape" => out(geometry::reshape(&arg::<String>(a, "kind")?, &arg::<String>(a, "d")?, opt(a, "tolerance", 1.0))?),
        "strokeOutline" => out(geometry::stroke_outline(&arg(a, "request")?)?),
        // SVG text
        "optimize" => {
            let (text, report) = svgtext::optimize(&arg::<String>(a, "text")?, precision())?;
            let text = if opt(a, "indent", true) { svgtext::pretty(&text) } else { text };
            out(json!({ "text": text, "report": report }))
        }
        "pretty" => out(svgtext::pretty(&arg::<String>(a, "text")?)),
        "check" => out(svgtext::check(&arg::<String>(a, "text")?)?),
        "roundNumbers" => out(svgtext::round_numbers(&arg::<String>(a, "text")?, precision())),
        // colours
        "parseColor" => out(colors::parse_color(&opt::<String>(a, "text", String::new()))),
        "rgbToHsl" => out(colors::rgb_to_hsl(&arg(a, "c")?)),
        "hslToRgb" => out(colors::hsl_to_rgb(arg(a, "h")?, arg(a, "s")?, arg(a, "l")?)),
        "mixColors" => out(colors::mix(&arg(a, "a")?, &arg(a, "b")?, arg(a, "t")?)),
        "luminance" => out(colors::luminance(&arg(a, "c")?)),
        "palette" => out(colors::palette()),
        // shapes
        "shapeIds" => out(shapes::SHAPE_IDS),
        "shapePath" => out(shapes::shape_path(&opt::<String>(a, "id", String::new()), arg(a, "x")?, arg(a, "y")?, arg(a, "w")?, arg(a, "h")?)),
        "shapePreview" => out(shapes::shape_preview(&opt::<String>(a, "id", String::new()))),
        "arcPath" => out(shapes::arc_path(arg(a, "x")?, arg(a, "y")?, arg(a, "w")?, arg(a, "h")?, arg(a, "start")?, arg(a, "end")?, &opt::<String>(a, "kind", "pie".into()))),
        "tableParts" => out(shapes::table_parts(arg(a, "x")?, arg(a, "y")?, arg(a, "w")?, arg(a, "h")?, arg(a, "rows")?, arg(a, "cols")?)),
        "edgePoint" => out(shapes::edge_point(&arg(a, "box")?, arg(a, "toward")?)),
        "connectorPath" => out(shapes::connector_path(arg(a, "a")?, arg(a, "b")?, &opt::<String>(a, "style", "straight".into()))),
        // sample drawings
        "sampleList" => out(samples::list()),
        "sample" => out(samples::make(&arg::<String>(a, "id")?).unwrap_or_default()),
        "templateContent" => out(templates::content(&arg::<String>(a, "id")?, arg(a, "width")?, arg(a, "height")?, &opt::<String>(a, "lang", "en".into()))),
        // Markdown (the user's guide)
        "markdown" => out(markdown::to_html(&opt::<String>(a, "text", String::new()))),
        "markdownOutline" => out(markdown::outline(&opt::<String>(a, "text", String::new()))),
        "slugify" => out(markdown::slugify(&opt::<String>(a, "text", String::new()))),
        _ => Err(format!("unknown method {method}")),
    }
}
