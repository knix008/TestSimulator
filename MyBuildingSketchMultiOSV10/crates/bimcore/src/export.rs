//! Files for other programs: IFC, glTF, OBJ, STL and DXF.
use crate::build;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde_json::json;
use std::collections::BTreeMap;
use std::fmt::Write;

/// Material: id, Korean, English, colour, roughness, metal, opacity.
pub const MATERIALS: &[(&str, &str, &str, u32, f64, f64, f64)] = &[
    ("concrete", "콘크리트", "Concrete", 0xb9b7b0, 0.9, 0., 1.), ("brick", "벽돌", "Brick", 0xa65a42, 0.95, 0., 1.), ("stone", "석재", "Stone", 0xc9c2b4, 0.7, 0., 1.),
    ("wood", "목재", "Wood", 0xb98a57, 0.7, 0., 1.), ("white", "백색 도장", "White paint", 0xf1efe9, 0.8, 0., 1.), ("plaster", "미장", "Plaster", 0xe9e4da, 0.9, 0., 1.),
    ("board", "석고보드", "Gypsum board", 0xeceae4, 0.9, 0., 1.), ("block", "블록", "Block", 0xa9a8a3, 0.95, 0., 1.), ("insulation", "단열재", "Insulation", 0xe8cf6a, 1., 0., 1.),
    ("air", "공기층", "Air gap", 0xdfeaf2, 1., 0., 0.1), ("tile", "타일", "Tile", 0xdde6e8, 0.3, 0., 1.), ("screed", "모르타르", "Screed", 0xb0aca3, 0.95, 0., 1.),
    ("carpet", "카펫", "Carpet", 0x6f7d8c, 1., 0., 1.), ("acoustic", "흡음재", "Acoustic tile", 0xf0f0ec, 1., 0., 1.), ("membrane", "방수층", "Membrane", 0x7f8587, 0.9, 0., 1.),
    ("rooftile", "기와", "Roof tile", 0x5b4a45, 0.85, 0., 1.), ("zinc", "징크", "Zinc", 0x7b868c, 0.4, 0.8, 1.), ("glass", "유리", "Glass", 0x9fc9d9, 0.05, 0., 0.35),
    ("aluminium", "알루미늄", "Aluminium", 0x9da3a8, 0.35, 0.9, 1.), ("steel", "강재", "Steel", 0x8b9198, 0.4, 0.9, 1.), ("galvanized", "아연도 강판", "Galvanized steel", 0xb4bcc2, 0.4, 0.8, 1.),
    ("rebar", "철근", "Reinforcing steel", 0x8a5a3c, 0.8, 0.5, 1.), ("fabric", "직물", "Fabric", 0x5f7f95, 1., 0., 1.), ("linen", "침구", "Linen", 0xe4e0ee, 1., 0., 1.),
    ("dark", "검정 수지", "Dark plastic", 0x2f343a, 0.6, 0., 1.), ("lamp", "조명", "Lamp", 0xfff1c4, 0.5, 0., 1.), ("leaf", "잎", "Leaves", 0x5d8f4a, 1., 0., 1.),
    ("grass", "잔디", "Grass", 0x7fa65a, 1., 0., 1.), ("paving", "포장", "Paving", 0xc3b9a8, 0.95, 0., 1.), ("asphalt", "아스팔트", "Asphalt", 0x55585c, 1., 0., 1.),
    ("water", "물", "Water", 0x4f94b8, 0.1, 0., 0.7), ("mass", "매스", "Mass", 0xcfd9e6, 0.9, 0., 0.8), ("pipe-blue", "청색 배관", "Blue pipe", 0x2f6fbf, 0.5, 0., 1.),
    ("void", "빈 형상", "Void", 0xe0503c, 0.8, 0., 0.25), ("load", "하중 표시", "Load arrows", 0xd2463c, 0.8, 0., 1.),
    ("pipe-red", "적색 배관", "Red pipe", 0xc0392f, 0.5, 0., 1.), ("pipe-grey", "회색 배관", "Grey pipe", 0x7d848a, 0.6, 0., 1.),
    // Finishes, most of them for furniture. The first PLAIN ones above are what files are read into.
    ("oak", "참나무", "Oak", 0xb88a5a, 0.6, 0., 1.), ("walnut", "호두나무", "Walnut", 0x6b4630, 0.6, 0., 1.), ("pine", "소나무", "Pine", 0xd9b07a, 0.7, 0., 1.), ("darkwood", "짙은 목재", "Dark wood", 0x3e2a1e, 0.6, 0., 1.),
    ("ash", "물푸레나무", "Ash", 0xd8c3a0, 0.6, 0., 1.), ("rattan", "라탄", "Rattan", 0xc79a5b, 0.9, 0., 1.), ("whitewood", "백색 목재", "White wood", 0xf1eee8, 0.6, 0., 1.), ("blackwood", "흑색 목재", "Black wood", 0x1d1c1b, 0.6, 0., 1.),
    ("chrome", "크롬", "Chrome", 0xe0e3e6, 0.12, 1., 1.), ("brass", "황동", "Brass", 0xc9a24a, 0.3, 0.9, 1.), ("copper", "구리", "Copper", 0xc27a4b, 0.3, 0.9, 1.), ("blackmetal", "흑색 금속", "Black metal", 0x232325, 0.5, 0.5, 1.),
    ("whitemetal", "백색 금속", "White metal", 0xecebe8, 0.5, 0.2, 1.), ("greymetal", "회색 금속", "Grey metal", 0x4a4e53, 0.5, 0.5, 1.), ("corten", "내후성 강판", "Weathering steel", 0x8a4a2b, 0.9, 0.3, 1.),
    ("marble", "백색 대리석", "White marble", 0xeceae6, 0.2, 0., 1.), ("blackmarble", "흑색 대리석", "Black marble", 0x232326, 0.2, 0., 1.), ("granite", "화강석", "Granite", 0x77777a, 0.5, 0., 1.), ("travertine", "트래버틴", "Travertine", 0xd8c9ad, 0.6, 0., 1.), ("terracotta", "테라코타", "Terracotta", 0xb0603d, 0.9, 0., 1.),
    ("ceramic", "도기", "Ceramic", 0xfafaf8, 0.15, 0., 1.), ("leather-black", "검정 가죽", "Black leather", 0x1b1a19, 0.5, 0., 1.), ("leather-brown", "갈색 가죽", "Brown leather", 0x8a5230, 0.5, 0., 1.), ("leather-white", "흰 가죽", "White leather", 0xe8e3da, 0.5, 0., 1.),
    ("fabric-beige", "베이지 직물", "Beige fabric", 0xcbb89d, 1., 0., 1.), ("fabric-grey", "회색 직물", "Grey fabric", 0x8d8a86, 1., 0., 1.), ("fabric-charcoal", "먹색 직물", "Charcoal fabric", 0x3d3e41, 1., 0., 1.), ("fabric-green", "녹색 직물", "Green fabric", 0x2f5a45, 1., 0., 1.),
    ("fabric-navy", "남색 직물", "Navy fabric", 0x2c3f6b, 1., 0., 1.), ("fabric-rose", "분홍 직물", "Rose fabric", 0xb7787a, 1., 0., 1.), ("fabric-mustard", "겨자색 직물", "Mustard fabric", 0xc9962e, 1., 0., 1.), ("fabric-white", "흰 직물", "White fabric", 0xece8df, 1., 0., 1.),
    ("plastic-white", "흰 수지", "White plastic", 0xf0f0ee, 0.4, 0., 1.), ("plastic-grey", "회색 수지", "Grey plastic", 0x8c8e91, 0.5, 0., 1.), ("plastic-black", "흑색 수지", "Black plastic", 0x1c1c1e, 0.5, 0., 1.), ("plastic-red", "빨강 수지", "Red plastic", 0xc22a26, 0.4, 0., 1.),
    ("plastic-yellow", "노랑 수지", "Yellow plastic", 0xf0c419, 0.4, 0., 1.), ("plastic-green", "초록 수지", "Green plastic", 0x2e8b4e, 0.4, 0., 1.), ("plastic-blue", "파랑 수지", "Blue plastic", 0x1f5bb4, 0.4, 0., 1.), ("plastic-orange", "주황 수지", "Orange plastic", 0xe8721f, 0.4, 0., 1.),
    ("paper", "종이", "Paper", 0xf2ecdc, 0.95, 0., 1.), ("screen", "화면", "Screen", 0x16202c, 0.2, 0., 1.), ("soil", "흙", "Soil", 0x3a2a1e, 1., 0., 1.), ("leaf-light", "연한 잎", "Light leaves", 0x86ad55, 1., 0., 1.), ("leaf-dark", "짙은 잎", "Dark leaves", 0x3a5f33, 1., 0., 1.),
    ("flower-pink", "분홍 꽃", "Pink flowers", 0xe48aa0, 1., 0., 1.), ("flower-red", "빨간 꽃", "Red flowers", 0xb8152e, 1., 0., 1.), ("flower-yellow", "노란 꽃", "Yellow flowers", 0xf3cf2a, 1., 0., 1.), ("flower-purple", "보라 꽃", "Purple flowers", 0x8a74b4, 1., 0., 1.), ("flower-white", "흰 꽃", "White flowers", 0xf5f2ea, 1., 0., 1.),
];

/// How many of the materials are plain building materials.
pub const PLAIN: usize = 37;

/// Colour, roughness, metal and opacity, as the project has them.
pub fn look(d: &Doc, id: &str) -> (u32, f64, f64, f64) {
    let m = MATERIALS.iter().find(|m| m.0 == id).unwrap_or(&MATERIALS[0]);
    let own = |k: &str, v: f64| crate::rules::of_material(d, id, k).unwrap_or(v);
    (own("color", m.3 as f64) as u32, own("rough", m.4), own("metal", m.5), own("opacity", m.6))
}
fn rgb(c: u32) -> [f64; 3] {
    [16, 8, 0].map(|s| ((c >> s) & 255) as f64 / 255.0)
}

/// Points once each, and the triangles as numbers of points.
fn indexed(tris: &[[V3; 3]]) -> (Vec<V3>, Vec<[usize; 3]>) {
    let mut at = std::collections::HashMap::new();
    let mut pts = vec![];
    let idx = tris
        .iter()
        .map(|t| {
            t.map(|p| {
                *at.entry(p.map(|v| (v * 100.0).round() as i64)).or_insert_with(|| {
                    pts.push(p);
                    pts.len() - 1
                })
            })
        })
        .collect();
    (pts, idx)
}

pub fn stl(d: &Doc) -> Vec<u8> {
    let all: Vec<[V3; 3]> = build::all(d).iter().flat_map(|(_, m)| m.all().copied().collect::<Vec<_>>()).collect();
    let mut out = vec![0u8; 80];
    out.extend((all.len() as u32).to_le_bytes());
    for t in &all {
        let n = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
        for v in [n].iter().chain(t).flatten() {
            out.extend((*v as f32).to_le_bytes());
        }
        out.extend([0, 0]);
    }
    out
}

/// The OBJ text and its material file.
pub fn obj(d: &Doc) -> (String, String) {
    let mut s = String::from("mtllib model.mtl\n");
    let mut from = 1;
    for (id, m) in build::all(d) {
        for (mat, tris) in &m.tris {
            let (pts, idx) = indexed(tris);
            let _ = writeln!(s, "o {}_{id}_{mat}\nusemtl {mat}", d.elems[&id].cat);
            for p in &pts {
                // Metres, y up.
                let _ = writeln!(s, "v {:.4} {:.4} {:.4}", p[0] / 1e3, p[2] / 1e3, -p[1] / 1e3);
            }
            for t in idx {
                let _ = writeln!(s, "f {} {} {}", t[0] + from, t[1] + from, t[2] + from);
            }
            from += pts.len();
        }
    }
    let mut l = String::new();
    for m in crate::rules::materials(d) {
        let id = m["id"].as_str().unwrap_or("");
        let k = look(d, id);
        let c = rgb(k.0);
        let _ = writeln!(l, "newmtl {id}\nKd {:.3} {:.3} {:.3}\nd {}\n", c[0], c[1], c[2], k.3);
    }
    (s, l)
}

/// Binary glTF, one mesh for each material.
pub fn glb(d: &Doc) -> Vec<u8> {
    let mut by: BTreeMap<String, Vec<[V3; 3]>> = BTreeMap::new();
    for (_, m) in build::all(d) {
        for (k, t) in m.tris {
            by.entry(k).or_default().extend(t);
        }
    }
    let mut bin: Vec<u8> = vec![];
    let (mut views, mut acc, mut prims, mut mats) = (vec![], vec![], vec![], vec![]);
    for (k, tris) in &by {
        let start = bin.len();
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        let conv = |p: V3| [(p[0] / 1e3) as f32, (p[2] / 1e3) as f32, (-p[1] / 1e3) as f32];
        for p in tris.iter().flatten().map(|p| conv(*p)) {
            for c in 0..3 {
                lo[c] = lo[c].min(p[c]);
                hi[c] = hi[c].max(p[c]);
                bin.extend(p[c].to_le_bytes());
            }
        }
        let mid = bin.len();
        for t in tris {
            let n = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
            for _ in 0..3 {
                [n[0], n[2], -n[1]].iter().for_each(|v| bin.extend((*v as f32).to_le_bytes()));
            }
        }
        for (a, b) in [(start, mid), (mid, bin.len())] {
            views.push(json!({"buffer": 0, "byteOffset": a, "byteLength": b - a, "target": 34962}));
        }
        let n = tris.len() * 3;
        let i = acc.len();
        acc.push(json!({"bufferView": i, "componentType": 5126, "count": n, "type": "VEC3", "min": lo, "max": hi}));
        acc.push(json!({"bufferView": i + 1, "componentType": 5126, "count": n, "type": "VEC3"}));
        prims.push(json!({"attributes": {"POSITION": i, "NORMAL": i + 1}, "material": mats.len()}));
        let l = look(d, k);
        let c = rgb(l.0).map(|v| v.powf(2.2));
        mats.push(json!({"name": k, "pbrMetallicRoughness": {"baseColorFactor": [c[0], c[1], c[2], l.3], "roughnessFactor": l.1, "metallicFactor": l.2}, "alphaMode": if l.3 < 1. { "BLEND" } else { "OPAQUE" }}));
    }
    let mut g = json!({"asset": {"version": "2.0", "generator": "MyBuildingSketch"}, "scene": 0, "scenes": [{"nodes": []}]});
    if !prims.is_empty() {
        g["scenes"][0]["nodes"] = json!([0]);
        g["nodes"] = json!([{"mesh": 0, "name": d.name}]);
        g["meshes"] = json!([{"primitives": prims}]);
        g["materials"] = json!(mats);
        g["accessors"] = json!(acc);
        g["bufferViews"] = json!(views);
        g["buffers"] = json!([{"byteLength": bin.len()}]);
    }
    let mut text = g.to_string().into_bytes();
    while text.len() % 4 != 0 {
        text.push(b' ');
    }
    let mut out = b"glTF".to_vec();
    let total = 12 + 8 + text.len() + if bin.is_empty() { 0 } else { 8 + bin.len() };
    for v in [2u32, total as u32, text.len() as u32, 0x4E4F_534A] {
        out.extend(v.to_le_bytes());
    }
    out.extend(text);
    if !bin.is_empty() {
        out.extend((bin.len() as u32).to_le_bytes());
        out.extend(0x004E_4942u32.to_le_bytes());
        out.extend(bin);
    }
    out
}

/// A drawing as DXF (R12 lines and polylines, which every program reads).
pub fn dxf(shapes: &[crate::views::Shape]) -> String {
    let mut s = String::from("0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n");
    for h in shapes {
        let layer = format!("{}-{}", h.cat.to_uppercase(), h.kind.to_uppercase());
        let n = h.pts.len();
        for i in 0..if h.closed { n } else { n.saturating_sub(1) } {
            let (a, b) = (h.pts[i], h.pts[(i + 1) % n]);
            let _ = write!(s, "0\nLINE\n8\n{layer}\n10\n{:.3}\n20\n{:.3}\n11\n{:.3}\n21\n{:.3}\n", a.x, a.y, b.x, b.y);
        }
        if !h.text.is_empty() {
            let c = if h.closed { centroid(&h.pts) } else { h.pts[0] };
            for (i, l) in h.text.lines().enumerate() {
                // R12 knows ASCII only; other letters are written as their numbers.
                let t: String = l.chars().map(|c| if c.is_ascii() { c.to_string() } else { format!("\\U+{:04X}", c as u32) }).collect();
                let _ = write!(s, "0\nTEXT\n8\n{layer}\n10\n{:.3}\n20\n{:.3}\n40\n250\n1\n{t}\n", c.x, c.y - i as f64 * 380.0);
            }
        }
    }
    s + "0\nENDSEC\n0\nEOF\n"
}

/// 128 bits as the 22 characters IFC wants.
pub fn guid(seed: u64) -> String {
    const C: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
    let mix = |mut x: u64| {
        x = (x ^ (x >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        x = (x ^ (x >> 27)).wrapping_mul(0x94d049bb133111eb);
        x ^ (x >> 31)
    };
    let mut v = (mix(seed.wrapping_add(0x9e3779b97f4a7c15)) as u128) << 64 | mix(seed.wrapping_mul(31).wrapping_add(7)) as u128;
    let mut out = [0u8; 22];
    for c in out.iter_mut().rev() {
        *c = C[(v & 63) as usize];
        v >>= 6;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn step_text(t: &str) -> String {
    let mut s = String::from("'");
    for c in t.chars() {
        match c {
            '\'' => s += "''",
            '\\' => s += "\\\\",
            ' '..='~' => s.push(c),
            c => {
                let mut b = [0u16; 2];
                s += "\\X2\\";
                for u in c.encode_utf16(&mut b) {
                    let _ = write!(s, "{u:04X}");
                }
                s += "\\X0\\";
            }
        }
    }
    s + "'"
}

/// IFC4 with the storeys, every element as a triangulated solid, colours, rooms and quantities.
pub fn ifc(d: &Doc) -> String {
    let mut s = String::new();
    let mut n = 0u32;
    let mut put = |t: String| {
        n += 1;
        let _ = writeln!(s, "#{n}={t};");
        n
    };
    let real = |v: f64| {
        let t = format!("{v:.3}");
        let t = t.trim_end_matches('0');
        if t == "-0." { "0.".to_string() } else { t.to_string() }
    };
    let refs = |v: &[u32]| v.iter().map(|i| format!("#{i}")).collect::<Vec<_>>().join(",");
    let o = put("IFCCARTESIANPOINT((0.,0.,0.))".into());
    let axes = put(format!("IFCAXIS2PLACEMENT3D(#{o},$,$)"));
    let turn = d.info.get("north").and_then(|v| v.as_f64()).unwrap_or(0.0).to_radians();
    let up = p2(0., 1.).rotated(-turn);
    let north = put(format!("IFCDIRECTION(({:.9},{:.9}))", up.x, up.y));
    let ctx = put(format!("IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#{axes},#{north})"));
    let u1 = put("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)".into());
    let u2 = put("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)".into());
    let u3 = put("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)".into());
    let u4 = put("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)".into());
    let units = put(format!("IFCUNITASSIGNMENT((#{u1},#{u2},#{u3},#{u4}))"));
    if d.info.get("base").is_some_and(|b| b.is_object()) {
        // Where the zero of the model lies in the survey.
        let metre = put("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)".into());
        let crs = put(format!("IFCPROJECTEDCRS({},$,$,$,$,$,#{metre})", step_text(d.info["base"]["crs"].as_str().filter(|c| !c.is_empty()).unwrap_or("LOCAL"))));
        let (e, n) = crate::drafting::survey(d, P2::default());
        put(format!("IFCMAPCONVERSION(#{ctx},#{crs},{e:.4},{n:.4},{:.4},{:.9},{:.9},0.001)", crate::drafting::datum(d), turn.cos(), turn.sin()));
    }
    let name = step_text(if d.name.is_empty() { "Building" } else { &d.name });
    let project = put(format!("IFCPROJECT('{}',$,{name},$,$,$,$,(#{ctx}),#{units})", guid(1)));
    let place = put(format!("IFCLOCALPLACEMENT($,#{axes})"));
    let site = put(format!("IFCSITE('{}',$,'Site',$,$,#{place},$,$,.ELEMENT.,$,$,$,$,$)", guid(2)));
    let bldg = put(format!("IFCBUILDING('{}',$,{name},$,$,#{place},$,$,.ELEMENT.,$,$,$)", guid(3)));
    let storeys: Vec<(Id, u32)> = d.levels.iter().map(|l| (l.id, put(format!("IFCBUILDINGSTOREY('{}',$,{},$,$,#{place},$,$,.ELEMENT.,{})", guid(1000 + l.id as u64), step_text(&l.name), real(l.z))))).collect();
    put(format!("IFCRELAGGREGATES('{}',$,$,$,#{project},(#{site}))", guid(4)));
    put(format!("IFCRELAGGREGATES('{}',$,$,$,#{site},(#{bldg}))", guid(5)));
    put(format!("IFCRELAGGREGATES('{}',$,$,$,#{bldg},({}))", guid(6), refs(&storeys.iter().map(|x| x.1).collect::<Vec<_>>())));
    let mut styles: BTreeMap<String, u32> = BTreeMap::new();
    let mut inside: BTreeMap<u32, (Vec<u32>, Vec<u32>)> = BTreeMap::new();
    let mut made_of: BTreeMap<String, Vec<u32>> = BTreeMap::new();
    let mut put_as: BTreeMap<Id, u32> = BTreeMap::new();
    let solids: BTreeMap<Id, Mesh> = build::all(d).into_iter().collect();
    for e in d.elems.values() {
        let mut m = solids[&e.id].clone();
        if e.cat == "room" {
            m.prism("air", &e.path, d.base(e), d.base(e) + d.num(e, "height"));
        }
        if m.count() == 0 {
            continue;
        }
        let mut items = vec![];
        for (mat, tris) in &m.tris {
            let (pts, idx) = indexed(tris);
            let list = pts.iter().map(|p| format!("({},{},{})", real(p[0]), real(p[1]), real(p[2]))).collect::<Vec<_>>().join(",");
            let c = put(format!("IFCCARTESIANPOINTLIST3D(({list}))"));
            let faces = idx.iter().map(|t| format!("({},{},{})", t[0] + 1, t[1] + 1, t[2] + 1)).collect::<Vec<_>>().join(",");
            let f = put(format!("IFCTRIANGULATEDFACESET(#{c},$,$,({faces}),$)"));
            let st = match styles.get(mat) {
                Some(s) => *s,
                None => {
                    let l = look(d, mat);
                    let c = rgb(l.0);
                    let c = put(format!("IFCCOLOURRGB($,{},{},{})", real(c[0]), real(c[1]), real(c[2])));
                    let sh = put(format!("IFCSURFACESTYLESHADING(#{c},{})", real(1. - l.3)));
                    let st = put(format!("IFCSURFACESTYLE({},.BOTH.,(#{sh}))", step_text(mat)));
                    styles.insert(mat.clone(), st);
                    st
                }
            };
            put(format!("IFCSTYLEDITEM(#{f},(#{st}),$)"));
            items.push(f);
        }
        let rep = put(format!("IFCSHAPEREPRESENTATION(#{ctx},'Body','Tessellation',({}))", refs(&items)));
        let rep = put(format!("IFCPRODUCTDEFINITIONSHAPE($,$,(#{rep}))"));
        let g = guid(100_000 + e.id as u64);
        let label = if e.cat == "room" { d.text(e, "number").to_string() } else { d.ty(&e.ty).map_or(e.ty.clone(), |t| t.name.clone()) };
        let head = format!("'{g}',$,{},$,$,#{place},#{rep}", step_text(&label));
        let (w, h) = (real(d.num(e, "width")), real(d.num(e, "height")));
        let id = put(match e.cat.as_str() {
            "wall" => format!("IFCWALL({head},$,.STANDARD.)"),
            "curtain" => format!("IFCCURTAINWALL({head},$,$)"),
            "door" => format!("IFCDOOR({head},$,{h},{w},.DOOR.,$,$)"),
            "window" => format!("IFCWINDOW({head},$,{h},{w},.WINDOW.,$,$)"),
            "skylight" => format!("IFCWINDOW({head},$,{h},{w},.SKYLIGHT.,$,$)"),
            "floor" => format!("IFCSLAB({head},$,.FLOOR.)"),
            "ceiling" => format!("IFCCOVERING({head},$,.CEILING.)"),
            "roof" => format!("IFCROOF({head},$,$)"),
            "dormer" => format!("IFCROOF({head},$,$)"),
            "fabric" => format!("IFCREINFORCINGMESH({head},$,$,$,$,{0},{0},$,$,{1},{1},$)", real(d.num(e, "bar")), real(d.num(e, "gap"))),
            "conduit" => format!("IFCCABLECARRIERSEGMENT({head},$,.CONDUITSEGMENT.)"),
            "inline" => match (e.host.and_then(|h| d.elems.get(&h)).is_some_and(|h| h.cat == "duct"), d.text(e, "kind")) {
                (true, "silencer") => format!("IFCDUCTSILENCER({head},$,$)"),
                (true, k) => format!("IFCDAMPER({head},$,{})", if k == "fire" { ".FIREDAMPER." } else { ".BALANCINGDAMPER." }),
                (_, "meter") => format!("IFCFLOWMETER({head},$,.WATERMETER.)"),
                (_, "strainer") => format!("IFCFILTER({head},$,.STRAINER.)"),
                (_, k) => format!("IFCVALVE({head},$,{})", match k { "check" => ".CHECK.", "globe" => ".REGULATING.", _ => ".ISOLATING." }),
            },
            "column" => format!("IFCCOLUMN({head},$,.COLUMN.)"),
            "beam" => format!("IFCBEAM({head},$,.BEAM.)"),
            "brace" => format!("IFCMEMBER({head},$,.BRACE.)"),
            "foundation" => format!("IFCFOOTING({head},$,.PAD_FOOTING.)"),
            "strip" => format!("IFCFOOTING({head},$,.STRIP_FOOTING.)"),
            "mat" => format!("IFCSLAB({head},$,.BASESLAB.)"),
            "rebar" => format!("IFCBUILDINGELEMENTPROXY({head},$,$)"),
            "stair" => format!("IFCSTAIR({head},$,$)"),
            "ramp" => format!("IFCRAMP({head},$,$)"),
            "railing" => format!("IFCRAILING({head},$,$)"),
            "room" => format!("IFCSPACE({head},{},.ELEMENT.,.INTERNAL.,$)", step_text(d.text(e, "name"))),
            "asset" => format!("IFCFURNITURE({head},$,$)"),
            "form" | "truss" | "joists" | "skin" if d.text(e, "assembly") != "" => format!("IFCELEMENTASSEMBLY({head},$,$,$)"),
            "duct" => format!("IFCDUCTSEGMENT({head},$,{})", if d.flag(e, "flex") { ".FLEXIBLESEGMENT." } else { ".RIGIDSEGMENT." }),
            "pipe" => format!("IFCPIPESEGMENT({head},$,{})", if d.flag(e, "flex") { ".FLEXIBLESEGMENT." } else { ".RIGIDSEGMENT." }),
            "tray" => format!("IFCCABLECARRIERSEGMENT({head},$,.CABLETRAYSEGMENT.)"),
            _ => format!("IFCBUILDINGELEMENTPROXY({head},$,$)"),
        });
        put_as.insert(e.id, id);
        if let Some(t) = d.ty(&e.ty).filter(|t| !t.layers.is_empty() && e.cat != "curtain") {
            made_of.entry(t.id.clone()).or_default().push(id);
        }
        let level = e.host.and_then(|h| d.elems.get(&h)).map_or(e.level, |h| h.level);
        let st = storeys.iter().find(|x| x.0 == level).or(storeys.first()).map_or(bldg, |x| x.1);
        let lists = inside.entry(st).or_default();
        let q = if e.cat == "room" {
            lists.1.push(id);
            vec![put(format!("IFCQUANTITYAREA('NetFloorArea',$,$,{},$)", real(crate::rooms::net_area(d, e.level, &e.path) / 1e6)))]
        } else {
            lists.0.push(id);
            vec![put(format!("IFCQUANTITYVOLUME('NetVolume',$,$,{},$)", real(m.volume().abs() / 1e9)))]
        };
        let q = put(format!("IFCELEMENTQUANTITY('{}',$,'BaseQuantities',$,$,({}))", guid(10_000_000 + e.id as u64), refs(&q)));
        put(format!("IFCRELDEFINESBYPROPERTIES('{}',$,$,$,(#{id}),#{q})", guid(20_000_000 + e.id as u64)));
    }
    // Doors and windows stand in openings of their walls. The walls are cut already, so an opening is told as a reference.
    for (id, e) in d.elems.iter().filter(|e| matches!(e.1.cat.as_str(), "door" | "window" | "opening")) {
        let Some((w, wall)) = e.host.and_then(|h| Some((d.elems.get(&h)?, *put_as.get(&h)?))).filter(|(w, _)| w.cat == "wall" && w.path.len() == 2 && !w.p.contains_key("bulge")) else { continue };
        let h = build::hole(d, e);
        let (u, at) = ((w.path[1] - w.path[0]).unit(), w.path[0]);
        let side = u.left() * (d.thickness(w) / 2.);
        let (a, b) = (at + u * h[0].max(0.), at + u * h[1].min(w.path[0].dist(w.path[1])));
        let mut m = Mesh::default();
        m.prism("air", &[a - side, b - side, b + side, a + side], d.base(w) + h[2].max(0.), d.base(w) + h[3]);
        let (pts, idx) = indexed(m.tris.values().next().map_or(&[][..], |t| &t[..]));
        let list = pts.iter().map(|p| format!("({},{},{})", real(p[0]), real(p[1]), real(p[2]))).collect::<Vec<_>>().join(",");
        let c = put(format!("IFCCARTESIANPOINTLIST3D(({list}))"));
        let f = put(format!("IFCTRIANGULATEDFACESET(#{c},$,$,({}),$)", idx.iter().map(|t| format!("({},{},{})", t[0] + 1, t[1] + 1, t[2] + 1)).collect::<Vec<_>>().join(",")));
        let rep = put(format!("IFCSHAPEREPRESENTATION(#{ctx},'Reference','Tessellation',(#{f}))"));
        let rep = put(format!("IFCPRODUCTDEFINITIONSHAPE($,$,(#{rep}))"));
        let o = put(format!("IFCOPENINGELEMENT('{}',$,$,$,$,#{place},#{rep},$,.OPENING.)", guid(60_000_000 + *id as u64)));
        put(format!("IFCRELVOIDSELEMENT('{}',$,$,$,#{wall},#{o})", guid(70_000_000 + *id as u64)));
        if let Some(line) = put_as.get(id) {
            put(format!("IFCRELFILLSELEMENT('{}',$,$,$,#{o},#{line})", guid(80_000_000 + *id as u64)));
        }
    }
    // What the layered types are built of, from the outside or from above.
    for (k, (ty, ids)) in made_of.iter().enumerate() {
        let t = d.ty(ty).unwrap();
        let layers: Vec<u32> = t.layers.iter().map(|l| { let m = put(format!("IFCMATERIAL({},$,$)", step_text(&l.material))); put(format!("IFCMATERIALLAYER(#{m},{},{},{},$,$,$)", real(l.t), if l.material == "air" { ".T." } else { "$" }, step_text(&l.role))) }).collect();
        let set = put(format!("IFCMATERIALLAYERSET(({}),{},$)", refs(&layers), step_text(&t.name)));
        put(format!("IFCRELASSOCIATESMATERIAL('{}',$,$,$,({}),#{set})", guid(50_000 + k as u64), refs(ids)));
    }
    for (st, (parts, rooms)) in &inside {
        if !parts.is_empty() {
            put(format!("IFCRELCONTAINEDINSPATIALSTRUCTURE('{}',$,$,$,({}),#{st})", guid(30_000_000 + *st as u64), refs(parts)));
        }
        if !rooms.is_empty() {
            put(format!("IFCRELAGGREGATES('{}',$,$,$,#{st},({}))", guid(40_000_000 + *st as u64), refs(rooms)));
        }
    }
    format!("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');\nFILE_NAME({name},'2026-01-01T00:00:00',(''),(''),'MyBuildingSketch','MyBuildingSketch','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n{s}ENDSEC;\nEND-ISO-10303-21;\n")
}
