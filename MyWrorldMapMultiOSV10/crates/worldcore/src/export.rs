//! The land as files: for 3D printers, 3D programs, map programs and drawings.
use crate::buildings::{self, House};
use crate::contour::Line;
use crate::raster::Grid;
use crate::R;
use serde_json::{json, Value};
use std::fmt::Write;
use std::io::Cursor;

/// Every `k`-th point, so that no side has more than `most`.
fn thin(g: &Grid, z: &[f32], most: usize) -> Grid {
    let k = (g.nx.max(g.ny) - 1).div_ceil(most.max(8)).max(1);
    let (nx, ny) = ((g.nx - 1) / k + 1, (g.ny - 1) / k + 1);
    // The last row and column may fall between two steps: take them from the edges.
    let at = |i: usize, n: usize, m: usize| i * (m - 1) / (n - 1);
    let z = (0..nx * ny).map(|p| z[at(p / nx, ny, g.ny) * g.nx + at(p % nx, nx, g.nx)]).collect();
    Grid { region: g.region, nx, ny, z }
}

/// A closed body for a 3D printer: the land above, flat below, walls around. Sizes in millimetres.
pub fn stl(g: &Grid, tops: &[f32], width: f64, base: f64, exaggerate: f64, most: usize) -> Vec<u8> {
    let g = thin(g, tops, most);
    let k = width / g.region.w.max(g.region.h);
    let low = f64::from(g.range()[0]);
    let (nx, ny) = (g.nx, g.ny);
    let top = |i: usize, j: usize| { let [x, y] = g.xy(i, j); [(x * k) as f32, (y * k) as f32, ((f64::from(g.z[j * nx + i]) - low) * k * exaggerate + base) as f32] };
    let foot = |i: usize, j: usize| { let [x, y, _] = top(i, j); [x, y, 0.0] };
    let mut t: Vec<[[f32; 3]; 3]> = Vec::with_capacity(nx * ny * 4);
    let mut quad = |a, b, c, d| t.extend([[a, b, c], [a, c, d]]);
    for j in 0..ny - 1 {
        for i in 0..nx - 1 {
            quad(top(i, j), top(i, j + 1), top(i + 1, j + 1), top(i + 1, j));
            quad(foot(i, j), foot(i + 1, j), foot(i + 1, j + 1), foot(i, j + 1));
        }
    }
    for i in 0..nx - 1 {
        quad(top(i, 0), top(i + 1, 0), foot(i + 1, 0), foot(i, 0));
        quad(top(i + 1, ny - 1), top(i, ny - 1), foot(i, ny - 1), foot(i + 1, ny - 1));
    }
    for j in 0..ny - 1 {
        quad(top(0, j + 1), top(0, j), foot(0, j), foot(0, j + 1));
        quad(top(nx - 1, j), top(nx - 1, j + 1), foot(nx - 1, j + 1), foot(nx - 1, j));
    }
    let mut out = vec![0u8; 80];
    out[..10].copy_from_slice(b"MyWorldMap");
    out.extend((t.len() as u32).to_le_bytes());
    for [a, b, c] in t {
        let (u, v) = ([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-20);
        for f in n.map(|x| x / l).into_iter().chain(a).chain(b).chain(c) {
            out.extend(f.to_le_bytes());
        }
        out.extend([0, 0]);
    }
    out
}

/// The land with its picture, and the houses, as one GLB. Metres, y upwards, as the format wants.
pub fn glb(g: &Grid, houses: &[House], more: (&[f32], &[u32]), exaggerate: f64, most: usize, picture: &[u8]) -> R<Vec<u8>> {
    let t = thin(g, &g.z, most);
    let (nx, ny) = (t.nx, t.ny);
    let low = t.range()[0];
    let e = exaggerate as f32;
    let (mut pos, mut nor, mut uv, mut idx): (Vec<f32>, Vec<f32>, Vec<f32>, Vec<u32>) = (vec![], vec![], vec![], vec![]);
    for j in 0..ny {
        for i in 0..nx {
            let [x, y] = t.xy(i, j);
            pos.extend([x as f32, (t.z[j * nx + i] - low) * e, -y as f32]);
            let [a, b] = t.slope(i, j);
            let (a, b) = (a * e, b * e);
            let l = (a * a + b * b + 1.0).sqrt();
            nor.extend([-a / l, 1.0 / l, b / l]);
            uv.extend([i as f32 / (nx - 1) as f32, j as f32 / (ny - 1) as f32]);
            if i + 1 < nx && j + 1 < ny {
                let k = (j * nx + i) as u32;
                let n = nx as u32;
                idx.extend([k, k + n, k + n + 1, k, k + n + 1, k + 1]);
            }
        }
    }
    let mut bin: Vec<u8> = vec![];
    let (mut views, mut accessors, mut meshes, mut nodes) = (vec![], vec![], vec![], vec![]);
    let mut view = |bin: &mut Vec<u8>, data: &[u8], target: Option<u32>| {
        let at = bin.len();
        bin.extend(data);
        while bin.len() % 4 != 0 {
            bin.push(0);
        }
        let mut v = json!({ "buffer": 0, "byteOffset": at, "byteLength": data.len() });
        if let Some(t) = target {
            v["target"] = json!(t);
        }
        views.push(v);
        views.len() - 1
    };
    let le = |v: &[f32]| v.iter().flat_map(|f| f.to_le_bytes()).collect::<Vec<u8>>();
    let mut floats = |bin: &mut Vec<u8>, view: &mut dyn FnMut(&mut Vec<u8>, &[u8], Option<u32>) -> usize, v: &[f32], wide: usize| {
        let b = view(bin, &le(v), Some(34962));
        let (mut lo, mut hi) = (vec![f32::MAX; wide], vec![f32::MIN; wide]);
        for c in v.chunks(wide) {
            for k in 0..wide {
                lo[k] = lo[k].min(c[k]);
                hi[k] = hi[k].max(c[k]);
            }
        }
        accessors.push(json!({ "bufferView": b, "componentType": 5126, "count": v.len() / wide, "type": if wide == 2 { "VEC2" } else { "VEC3" }, "min": lo, "max": hi }));
        accessors.len() - 1
    };
    let (p, n, u) = (floats(&mut bin, &mut view, &pos, 3), floats(&mut bin, &mut view, &nor, 3), floats(&mut bin, &mut view, &uv, 2));
    let mut town = vec![];
    let built = if houses.is_empty() { (vec![], vec![]) } else { buildings::mesh(g, houses) };
    for (name, v, tri) in [("buildings", &built.0[..], &built.1[..]), ("things", more.0, more.1)] {
        if tri.is_empty() {
            continue;
        }
        let (mut hp, mut hn) = (vec![], vec![]);
        for c in v.chunks(buildings::WIDE) {
            hp.extend([c[0], (c[2] - low) * e + c[3], -c[1]]);
            hn.extend(if c[4] == 0.0 && c[5] == 0.0 { [0.0, 1.0, 0.0] } else { [c[4], (1.0 - c[4] * c[4] - c[5] * c[5]).max(0.0).sqrt(), -c[5]] });
        }
        town.push((name, floats(&mut bin, &mut view, &hp, 3), floats(&mut bin, &mut view, &hn, 3), tri));
    }
    let mut whole = |bin: &mut Vec<u8>, view: &mut dyn FnMut(&mut Vec<u8>, &[u8], Option<u32>) -> usize, v: &[u32]| {
        let b = view(bin, &v.iter().flat_map(|i| i.to_le_bytes()).collect::<Vec<u8>>(), Some(34963));
        accessors.push(json!({ "bufferView": b, "componentType": 5125, "count": v.len(), "type": "SCALAR" }));
        accessors.len() - 1
    };
    let i = whole(&mut bin, &mut view, &idx);
    meshes.push(json!({ "name": "land", "primitives": [{ "attributes": { "POSITION": p, "NORMAL": n, "TEXCOORD_0": u }, "indices": i, "material": 0 }] }));
    nodes.push(json!({ "mesh": 0, "name": "land" }));
    for (name, hp, hn, tri) in town {
        let i = whole(&mut bin, &mut view, tri);
        nodes.push(json!({ "mesh": meshes.len(), "name": name }));
        meshes.push(json!({ "name": name, "primitives": [{ "attributes": { "POSITION": hp, "NORMAL": hn }, "indices": i, "material": 1 }] }));
    }
    let mut land = json!({ "name": "land", "pbrMetallicRoughness": { "metallicFactor": 0.0, "roughnessFactor": 1.0 } });
    let mut all = json!({ "asset": { "version": "2.0", "generator": "MyWorldMap" }, "scene": 0, "scenes": [{ "nodes": (0..nodes.len()).collect::<Vec<_>>() }] });
    if !picture.is_empty() {
        let b = view(&mut bin, picture, None);
        let kind = if picture.starts_with(&[0x89, b'P']) { "image/png" } else { "image/jpeg" };
        land["pbrMetallicRoughness"]["baseColorTexture"] = json!({ "index": 0 });
        all["images"] = json!([{ "bufferView": b, "mimeType": kind }]);
        all["samplers"] = json!([{ "magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071 }]);
        all["textures"] = json!([{ "source": 0, "sampler": 0 }]);
    }
    all["materials"] = json!([land, { "name": "buildings", "doubleSided": true, "pbrMetallicRoughness": { "baseColorFactor": [0.8, 0.79, 0.76, 1.0], "metallicFactor": 0.0, "roughnessFactor": 0.9 } }]);
    all["nodes"] = json!(nodes);
    all["meshes"] = json!(meshes);
    all["accessors"] = json!(accessors);
    all["bufferViews"] = json!(views);
    all["buffers"] = json!([{ "byteLength": bin.len() }]);
    let mut text = all.to_string().into_bytes();
    while text.len() % 4 != 0 {
        text.push(b' ');
    }
    let mut out = b"glTF".to_vec();
    for n in [2, (12 + 8 + text.len() + 8 + bin.len()) as u32, text.len() as u32, 0x4E4F_534A] {
        out.extend(n.to_le_bytes());
    }
    out.extend(text);
    out.extend((bin.len() as u32).to_le_bytes());
    out.extend(0x004E_4942u32.to_le_bytes());
    out.extend(bin);
    Ok(out)
}

/// Plain triangles with picture coordinates: the oldest format every 3D program reads.
pub fn obj(g: &Grid, houses: &[House], more: (&[f32], &[u32]), exaggerate: f64, most: usize) -> String {
    let t = thin(g, &g.z, most);
    let low = t.range()[0];
    let e = exaggerate as f32;
    let mut s = String::from("# MyWorldMap, metres, z up\no land\n");
    for j in 0..t.ny {
        for i in 0..t.nx {
            let [x, y] = t.xy(i, j);
            let _ = writeln!(s, "v {x:.2} {y:.2} {:.2}", (t.z[j * t.nx + i] - low) * e);
        }
    }
    for j in 0..t.ny {
        for i in 0..t.nx {
            let _ = writeln!(s, "vt {:.5} {:.5}", i as f64 / (t.nx - 1) as f64, 1.0 - j as f64 / (t.ny - 1) as f64);
        }
    }
    for j in 0..t.ny - 1 {
        for i in 0..t.nx - 1 {
            let (a, n) = (j * t.nx + i + 1, t.nx);
            let _ = writeln!(s, "f {a}/{a} {0}/{0} {1}/{1} {2}/{2}", a + n, a + n + 1, a + 1);
        }
    }
    let built = if houses.is_empty() { (vec![], vec![]) } else { buildings::mesh(g, houses) };
    let mut from = t.nx * t.ny + 1;
    for (name, v, tri) in [("buildings", &built.0[..], &built.1[..]), ("things", more.0, more.1)] {
        if tri.is_empty() {
            continue;
        }
        let _ = writeln!(s, "o {name}");
        for c in v.chunks(buildings::WIDE) {
            let _ = writeln!(s, "v {:.2} {:.2} {:.2}", c[0], c[1], (c[2] - low) * e + c[3]);
        }
        for f in tri.chunks(3) {
            let _ = writeln!(s, "f {} {} {}", f[0] as usize + from, f[1] as usize + from, f[2] as usize + from);
        }
        from += v.len() / buildings::WIDE;
    }
    s
}

/// Heights as grey, black the lowest and white the highest, 16 bits.
pub fn png16(g: &Grid) -> R<Vec<u8>> {
    let [a, b] = g.range();
    let k = 65535.0 / (b - a).max(1e-6);
    let p: image::ImageBuffer<image::Luma<u16>, Vec<u16>> = image::ImageBuffer::from_raw(g.nx as u32, g.ny as u32, g.z.iter().map(|z| ((z - a) * k).round() as u16).collect()).ok_or("the picture failed")?;
    let mut out = Cursor::new(vec![]);
    image::DynamicImage::ImageLuma16(p).write_to(&mut out, image::ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

/// Heights with their place on the web map (EPSG:3857), for map programs.
pub fn geotiff(g: &Grid) -> R<Vec<u8>> {
    use tiff::{encoder::{colortype::Gray32Float, TiffEncoder}, tags::Tag};
    let bad = |e: tiff::TiffError| e.to_string();
    let c = 2.0 * std::f64::consts::PI * crate::geo::A;
    let b = g.region.bounds();
    let (dx, dy) = ((b[2] - b[0]) * c / (g.nx - 1) as f64, (b[3] - b[1]) * c / (g.ny - 1) as f64);
    let mut out = Cursor::new(vec![]);
    let mut t = TiffEncoder::new(&mut out).map_err(bad)?;
    let mut i = t.new_image::<Gray32Float>(g.nx as u32, g.ny as u32).map_err(bad)?;
    let e = i.encoder();
    e.write_tag(Tag::from_u16_exhaustive(33550), &[dx, dy, 0.0][..]).map_err(bad)?;
    e.write_tag(Tag::from_u16_exhaustive(33922), &[0.0, 0.0, 0.0, (b[0] - 0.5) * c, (0.5 - b[1]) * c, 0.0][..]).map_err(bad)?;
    // Projected, pixels are points, EPSG:3857, metres.
    e.write_tag(Tag::from_u16_exhaustive(34735), &[1u16, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 2, 3072, 0, 1, 3857, 3076, 0, 1, 9001][..]).map_err(bad)?;
    i.write_data(&g.z).map_err(bad)?;
    Ok(out.into_inner())
}

/// Heights as numbers in a text, in degrees.
pub fn asc(g: &Grid) -> String {
    let (w, n, e, s) = (g.region.to_lonlat(-g.region.w / 2.0, 0.0)[0], g.region.to_lonlat(0.0, g.region.h / 2.0)[1], g.region.to_lonlat(g.region.w / 2.0, 0.0)[0], g.region.to_lonlat(0.0, -g.region.h / 2.0)[1]);
    let wide = (e - w).rem_euclid(360.0);
    let d = wide / (g.nx - 1) as f64;
    let ny = ((n - s) / d).round() as usize + 1;
    let mut t = format!("ncols {}\nnrows {ny}\nxllcenter {w:.10}\nyllcenter {:.10}\ncellsize {d:.12}\nNODATA_value -9999\n", g.nx, n - d * (ny - 1) as f64);
    for j in 0..ny {
        for i in 0..g.nx {
            let [x, y] = g.region.to_xy(w + d * i as f64, n - d * j as f64);
            let _ = write!(t, "{}{:.2}", if i > 0 { " " } else { "" }, g.at(x, y));
        }
        t.push('\n');
    }
    t
}

/// Contours as a drawing in metres, each height on its own level.
pub fn dxf(lines: &[Line], bold: f64) -> String {
    let mut s = String::from("0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n6\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n2\n");
    for (n, c) in [("CONTOUR", 8), ("CONTOUR_INDEX", 30)] {
        let _ = write!(s, "0\nLAYER\n2\n{n}\n70\n0\n62\n{c}\n6\nCONTINUOUS\n");
    }
    s.push_str("0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n");
    for l in lines {
        let name = if (l.level / bold).fract().abs() < 1e-9 { "CONTOUR_INDEX" } else { "CONTOUR" };
        let _ = write!(s, "0\nPOLYLINE\n8\n{name}\n66\n1\n70\n8\n10\n0\n20\n0\n30\n{}\n", l.level);
        for p in &l.points {
            let _ = write!(s, "0\nVERTEX\n8\n{name}\n10\n{:.3}\n20\n{:.3}\n30\n{}\n70\n32\n", p[0], p[1], l.level);
        }
        let _ = write!(s, "0\nSEQEND\n8\n{name}\n");
    }
    s.push_str("0\nENDSEC\n0\nEOF\n");
    s
}
pub fn geojson(g: &Grid, lines: &[Line]) -> String {
    let f: Vec<Value> = lines.iter().map(|l| json!({ "type": "Feature", "properties": { "elevation": l.level }, "geometry": { "type": "LineString", "coordinates": l.points.iter().map(|p| g.region.to_lonlat(p[0].into(), p[1].into()).map(|v| (v * 1e7).round() / 1e7)).collect::<Vec<_>>() } })).collect();
    json!({ "type": "FeatureCollection", "features": f }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::Region;
    use crate::{contour, import};
    use std::collections::HashMap;

    fn land() -> Grid {
        // A volcano with a broken slope.
        let (nx, ny) = (65, 49);
        let z = (0..nx * ny).map(|k| { let (x, y) = ((k % nx) as f64 / 64.0 - 0.5, (k / nx) as f64 / 48.0 - 0.5); (3700.0 * (-7.0 * x.hypot(y * 0.8)).exp() + 60.0 * (x * 40.0).sin() * (y * 34.0).cos()) as f32 }).collect();
        Grid { region: Region { lon: 138.73, lat: 35.36, w: 8000.0, h: 6000.0 }, nx, ny, z }
    }
    #[test]
    fn the_print_is_closed() {
        let g = land();
        let b = stl(&g, &g.z, 150.0, 4.0, 2.0, 40);
        let n = u32::from_le_bytes(b[80..84].try_into().unwrap()) as usize;
        assert_eq!(b.len(), 84 + n * 50);
        let f = |at: usize| f32::from_le_bytes(b[at..at + 4].try_into().unwrap());
        // Each side of a triangle has one partner that runs the other way.
        let (mut sides, mut volume, mut size) = (HashMap::new(), 0.0f64, [0.0f32; 3]);
        for t in 0..n {
            let p: Vec<[f32; 3]> = (0..3).map(|k| std::array::from_fn(|c| f(84 + t * 50 + 12 + k * 12 + c * 4))).collect();
            let key = |p: [f32; 3]| p.map(f32::to_bits);
            for k in 0..3 {
                *sides.entry((key(p[k]), key(p[(k + 1) % 3]))).or_insert(0) += 1;
                for c in 0..3 { size[c] = size[c].max(p[k][c]) }
            }
            let q = p.iter().map(|p| p.map(f64::from)).collect::<Vec<_>>();
            volume += (q[0][0] * (q[1][1] * q[2][2] - q[1][2] * q[2][1]) - q[0][1] * (q[1][0] * q[2][2] - q[1][2] * q[2][0]) + q[0][2] * (q[1][0] * q[2][1] - q[1][1] * q[2][0])) / 6.0;
        }
        for ((a, b), n) in &sides {
            assert!(*n == 1 && sides.get(&(*b, *a)) == Some(&1), "an open side");
        }
        assert!(volume > 150.0 * 112.0 * 4.0, "walls look outwards: {volume}");
        assert!((size[0] - 75.0).abs() < 1e-3 && size[2] > 4.0);
    }
    #[test]
    fn a_geotiff_comes_back() {
        let g = land();
        let o = import::heights("a.tif", &geotiff(&g).unwrap()).unwrap();
        for (i, j) in [(0, 0), (20, 31), (64, 48)] {
            let [x, y] = g.xy(i, j);
            let [lon, lat] = g.region.to_lonlat(x, y);
            assert!((o.at(lon, lat).unwrap() - g.z[j * g.nx + i]).abs() < 0.5);
        }
        let v = o.info();
        assert!((v["lon"].as_f64().unwrap() - 138.73).abs() < 1e-4 && (v["w"].as_f64().unwrap() - 8000.0).abs() < 40.0, "{v}");
        let a = import::heights("a.asc", asc(&g).as_bytes()).unwrap();
        // Resampled into degrees: no shift to any side, so the mean error stays small on steep slopes.
        let all: Vec<f64> = (-20..=20).flat_map(|i| (-15..=15).map(move |j| (f64::from(i) * 190.0, f64::from(j) * 190.0))).map(|(x, y)| { let [lon, lat] = g.region.to_lonlat(x, y); (f64::from(a.at(lon, lat).unwrap()) - g.at(x, y)).abs() }).collect();
        let mean = all.iter().sum::<f64>() / all.len() as f64;
        assert!(mean < 6.0, "{mean}");
    }
    #[test]
    fn a_glb_is_well_formed() {
        let g = land();
        let h = House { rings: vec![vec![[0.0, 0.0], [0.0, 30.0], [40.0, 30.0], [40.0, 0.0]]], height: 20.0, from: 0.0, colour: None, taper: 1.0, middle: None, plain: false, ..House::default() };
        let b = glb(&g, &[h], (&[], &[]), 1.0, 64, &[0xFF, 0xD8, 1, 2, 3]).unwrap();
        let n = |at: usize| u32::from_le_bytes(b[at..at + 4].try_into().unwrap()) as usize;
        assert_eq!((&b[..4], n(4), n(8)), (&b"glTF"[..], 2, b.len()));
        let v: Value = serde_json::from_slice(&b[20..20 + n(12)]).unwrap();
        assert_eq!(v["meshes"].as_array().unwrap().len(), 2);
        let bin = v["buffers"][0]["byteLength"].as_u64().unwrap() as usize;
        assert_eq!(20 + n(12) + 8 + bin, b.len());
        for w in v["bufferViews"].as_array().unwrap() {
            assert!((w["byteOffset"].as_u64().unwrap() + w["byteLength"].as_u64().unwrap()) as usize <= bin);
        }
        assert_eq!(v["images"][0]["mimeType"], "image/jpeg");
    }
    #[test]
    fn drawings_and_pictures() {
        let g = land();
        let l = contour::lines(&g, 200.0, 1);
        let d = dxf(&l, 1000.0);
        assert!(d.contains("CONTOUR_INDEX") && d.ends_with("EOF\n") && d.matches("POLYLINE").count() == l.len());
        let j: Value = serde_json::from_str(&geojson(&g, &l)).unwrap();
        assert!((j["features"][0]["geometry"]["coordinates"][0][0].as_f64().unwrap() - 138.73).abs() < 0.1);
        let p = image::load_from_memory(&png16(&g).unwrap()).unwrap().to_luma16();
        assert!(p.pixels().any(|p| p.0[0] == 0) && p.pixels().any(|p| p.0[0] == 65535));
        let o = obj(&g, &[], (&[], &[]), 1.0, 64);
        assert_eq!(o.lines().filter(|l| l.starts_with("v ")).count(), 65 * 49);
    }
}
