//! The print condition of a printing house: the colour profile for four inks it hands out (ICC, version 2 or 4).

use super::ink::{Lab, Table};

/// Reads numbers of a profile; what lies outside of it is an error, not a fall.
struct Data<'a>(&'a [u8]);

const SHORT: &str = "the color profile is cut off";

impl Data<'_> {
    fn u8(&self, at: usize) -> Result<f64, String> {
        self.0.get(at).map(|b| f64::from(*b)).ok_or_else(|| SHORT.into())
    }
    fn u16(&self, at: usize) -> Result<f64, String> {
        self.0.get(at..at + 2).map(|b| f64::from(u16::from_be_bytes([b[0], b[1]]))).ok_or_else(|| SHORT.into())
    }
    fn u32(&self, at: usize) -> Result<usize, String> {
        self.0.get(at..at + 4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize).ok_or_else(|| SHORT.into())
    }
    fn fixed(&self, at: usize) -> Result<f64, String> {
        Ok(f64::from(self.u32(at)? as u32 as i32) / 65536.0)
    }
}

/// What a profile says.
pub struct Profile {
    pub name: String,
    pub major: u8,
    pub table: Table,
    /// The most ink it puts on one place (1 for each), as its own way back shows.
    pub most: f64,
}

/// A curve of 0–1 as values at even steps.
type Curve = Vec<f64>;

fn at(curve: &[f64], x: f64) -> f64 {
    let x = x.clamp(0.0, 1.0) * (curve.len() - 1) as f64;
    let i = (x as usize).min(curve.len().saturating_sub(2));
    curve[i] + (curve.get(i + 1).copied().unwrap_or(curve[i]) - curve[i]) * (x - i as f64)
}

/// One curve (`curv`, `para`) and the bytes it takes, up to the next multiple of four.
fn curve(d: &Data<'_>, from: usize) -> Result<(Curve, usize), String> {
    const FINE: usize = 1025;
    let each = |f: &dyn Fn(f64) -> f64| (0..FINE).map(|i| f(i as f64 / (FINE - 1) as f64).clamp(0.0, 1.0)).collect::<Curve>();
    match d.0.get(from..from + 4) {
        Some(b"curv") => {
            let n = d.u32(from + 8)?;
            let c = match n {
                0 => vec![0.0, 1.0],
                1 => {
                    let g = d.u16(from + 12)? / 256.0;
                    each(&|x| x.powf(g))
                }
                2..=65536 => (0..n).map(|i| Ok(d.u16(from + 12 + 2 * i)? / 65535.0)).collect::<Result<_, String>>()?,
                _ => return Err(SHORT.into()),
            };
            Ok((c, (12 + 2 * n).next_multiple_of(4)))
        }
        Some(b"para") => {
            let kind = d.u16(from + 8)? as usize;
            let count = *[1usize, 3, 4, 5, 7].get(kind).ok_or("the color profile has a curve of an unknown kind")?;
            let mut p = [0.0; 7];
            for (i, v) in p.iter_mut().enumerate().take(count) {
                *v = d.fixed(from + 12 + 4 * i)?;
            }
            let [g, a, b, c, dd, e, f] = p;
            let c = each(&|x| match kind {
                0 => x.powf(g),
                1 => if x >= -b / a { (a * x + b).powf(g) } else { 0.0 },
                2 => if x >= -b / a { (a * x + b).powf(g) + c } else { c },
                3 => if x >= dd { (a * x + b).powf(g) } else { c * x },
                _ => if x >= dd { (a * x + b).powf(g) + e } else { c * x + f },
            });
            Ok((c, 12 + 4 * count))
        }
        _ => Err("the color profile has a curve of an unknown kind".into()),
    }
}

/// A table of a profile with `ins` inputs and `outs` outputs: input curves, steps in each direction, values 0–1.
struct Lut {
    curves: Vec<Curve>,
    grid: Vec<usize>,
    nodes: Vec<f64>,
    outs: usize,
    /// Lab as version 2 writes it in 16 bits (65280 is 100).
    old: bool,
}

fn lut(d: &Data<'_>, from: usize) -> Result<Lut, String> {
    let (ins, outs) = (d.u8(from + 8)? as usize, d.u8(from + 9)? as usize);
    if !(1..=4).contains(&ins) || !(1..=4).contains(&outs) {
        return Err("the color profile is not one for four inks".into());
    }
    let size = |grid: &[usize]| grid.iter().try_fold(outs, |n, g| n.checked_mul(*g)).filter(|n| *n <= 1 << 24 && grid.iter().all(|g| *g > 1)).ok_or_else(|| SHORT.to_string());
    match d.0.get(from..from + 4) {
        Some(kind @ (b"mft1" | b"mft2")) => {
            let wide = kind == b"mft2";
            let (n, m, mut p) = if wide { (d.u16(from + 48)? as usize, d.u16(from + 50)? as usize, from + 52) } else { (256, 256, from + 48) };
            if n < 2 || m < 2 {
                return Err(SHORT.into());
            }
            let mut take = |count: usize| -> Result<Vec<f64>, String> {
                let v = (0..count).map(|i| if wide { Ok(d.u16(p + 2 * i)? / 65535.0) } else { Ok(d.u8(p + i)? / 255.0) }).collect::<Result<Vec<_>, String>>()?;
                p += if wide { 2 * count } else { count };
                Ok(v)
            };
            let grid = vec![d.u8(from + 10)? as usize; ins];
            let curves = (0..ins).map(|_| take(n)).collect::<Result<_, _>>()?;
            let mut nodes = take(size(&grid)?)?;
            let last = (0..outs).map(|_| take(m)).collect::<Result<Vec<_>, _>>()?;
            for (i, v) in nodes.iter_mut().enumerate() {
                *v = at(&last[i % outs], *v);
            }
            Ok(Lut { curves, grid, nodes, outs, old: wide })
        }
        Some(kind @ (b"mAB " | b"mBA ")) => {
            let back = kind == b"mBA ";
            let part = |k: usize| d.u32(from + 12 + 4 * k).map(|o| (o > 0).then_some(from + o));
            let (b, matrix, m, clut, a) = (part(0)?, part(1)?, part(2)?, part(3)?, part(4)?);
            let clut = clut.ok_or("the color profile has no table of colors")?;
            let set = |p: Option<usize>, n: usize| -> Result<Vec<Curve>, String> {
                let Some(mut p) = p else { return Ok(vec![vec![0.0, 1.0]; n]) };
                (0..n)
                    .map(|_| {
                        let (c, len) = curve(d, p)?;
                        p += len;
                        Ok(c)
                    })
                    .collect()
            };
            let grid = (0..ins).map(|i| Ok(d.u8(clut + i)? as usize)).collect::<Result<Vec<_>, String>>()?;
            let count = size(&grid)?;
            let wide = d.u8(clut + 16)? == 2.0;
            let mut nodes = (0..count).map(|i| if wide { Ok(d.u16(clut + 20 + 2 * i)? / 65535.0) } else { Ok(d.u8(clut + 20 + i)? / 255.0) }).collect::<Result<Vec<_>, String>>()?;
            // Inks → colour: A, table, M, matrix, B. Colour → inks: B, matrix, M, table, A.
            let curves = set(if back { b } else { a }, ins)?;
            if back {
                let last = set(a, outs)?;
                nodes.iter_mut().enumerate().for_each(|(i, v)| *v = at(&last[i % outs], *v));
            } else {
                let (mid, last) = (set(m, outs)?, set(b, outs)?);
                let e = match matrix {
                    Some(p) if outs == 3 => Some((0..12).map(|i| d.fixed(p + 4 * i)).collect::<Result<Vec<_>, _>>()?),
                    _ => None,
                };
                for v in nodes.chunks_exact_mut(outs) {
                    v.iter_mut().zip(&mid).for_each(|(v, c)| *v = at(c, *v));
                    if let Some(e) = &e {
                        let w = [v[0], v[1], v[2]];
                        (0..3).for_each(|r| v[r] = e[3 * r] * w[0] + e[3 * r + 1] * w[1] + e[3 * r + 2] * w[2] + e[9 + r]);
                    }
                    v.iter_mut().zip(&last).for_each(|(v, c)| *v = at(c, *v));
                }
            }
            Ok(Lut { curves, grid, nodes, outs, old: false })
        }
        _ => Err("the color profile keeps its colors in a way that cannot be read".into()),
    }
}

/// The name in a `desc` or `mluc` tag.
fn title(d: &Data<'_>, from: usize, len: usize) -> Option<String> {
    let t = d.0.get(from..(from + len).min(d.0.len()))?;
    let s = match t.get(..4)? {
        b"desc" => String::from_utf8_lossy(t.get(12..)?.get(..d.u32(from + 8).ok()?)?).into_owned(),
        b"mluc" => {
            let records = d.u32(from + 8).ok()?.min(200);
            let english = (0..records).find(|i| t.get(16 + 12 * i..18 + 12 * i) == Some(b"en")).unwrap_or(0);
            let (n, o) = (d.u32(from + 20 + 12 * english).ok()?, d.u32(from + 24 + 12 * english).ok()?);
            String::from_utf16_lossy(&t.get(o..o.checked_add(n)?)?.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect::<Vec<_>>())
        }
        _ => return None,
    };
    let s: String = s.split('\0').next()?.chars().filter(|c| !c.is_control()).take(200).collect();
    Some(s.trim().to_string()).filter(|s| !s.is_empty())
}

/// A profile for printing with cyan, magenta, yellow and black.
pub fn read(data: &[u8]) -> Result<Profile, String> {
    let d = Data(data);
    if data.get(36..40) != Some(b"acsp") {
        return Err("this is not a color profile".into());
    }
    if data.get(12..16) != Some(b"prtr") || data.get(16..20) != Some(b"CMYK") {
        return Err("the color profile is not one for printing with four inks (CMYK)".into());
    }
    let lab = match data.get(20..24) {
        Some(b"Lab ") => true,
        Some(b"XYZ ") => false,
        _ => return Err("the color profile keeps its colors in a way that cannot be read".into()),
    };
    let tags = d.u32(128)?.min(500);
    let tag = |sig: &[u8; 4]| (0..tags).map(|i| 132 + 12 * i).find(|&i| data.get(i..i + 4) == Some(sig)).and_then(|i| Some((d.u32(i + 4).ok()?, d.u32(i + 8).ok()?)));
    // Measured against the white of the paper, or the general way.
    let (from, _) = tag(b"A2B1").or_else(|| tag(b"A2B0")).ok_or("the color profile does not say how its inks look")?;
    let t = lut(&d, from)?;
    if t.curves.len() != 4 || t.outs != 3 {
        return Err("the color profile is not one for four inks".into());
    }
    let nodes: Vec<Lab> = t
        .nodes
        .chunks_exact(3)
        .map(|v| match (lab, t.old) {
            (true, true) => [v[0] * 100.0 * 65535.0 / 65280.0, v[1] * 65535.0 / 256.0 - 128.0, v[2] * 65535.0 / 256.0 - 128.0],
            (true, false) => [v[0] * 100.0, v[1] * 255.0 - 128.0, v[2] * 255.0 - 128.0],
            (false, _) => super::ink::lab_of_xyz([v[0], v[1], v[2]].map(|x| x * (1.0 + 32767.0 / 32768.0))),
        })
        .collect();
    let curves: [Curve; 4] = t.curves.try_into().map_err(|_| SHORT.to_string())?;
    let grid: [usize; 4] = t.grid.try_into().map_err(|_| SHORT.to_string())?;
    let most = tag(b"B2A1").or_else(|| tag(b"B2A0")).and_then(|(p, _)| lut(&d, p).ok()).filter(|t| t.outs == 4).map(|t| t.nodes.chunks_exact(4).map(|v| v.iter().sum::<f64>()).fold(0.0, f64::max));
    let name = tag(b"desc").and_then(|(p, n)| title(&d, p, n)).unwrap_or_else(|| "CMYK".into());
    Ok(Profile { name, major: data[8], table: Table { curves, grid, nodes }, most: most.filter(|m| *m > 1.5).unwrap_or(3.0).min(4.0) })
}

/// The name under which the registry of print conditions knows it, when the profile's own name tells.
pub fn registered(name: &str) -> Option<String> {
    let up = name.to_uppercase();
    let figures = |s: &str| s.chars().take_while(char::is_ascii_digit).collect::<String>();
    for head in ["FOGRA", "CGATS TR ", "CGATS TR"] {
        if let Some(i) = up.find(head) {
            let n = figures(up[i + head.len()..].trim_start());
            if n.len() >= 2 {
                return Some(if head == "FOGRA" { format!("FOGRA{n}") } else { format!("CGATS TR {n}") });
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_own_profile_reads_as_it_was_written() {
        let p = read(&super::super::ink::PROFILE).unwrap();
        assert_eq!((p.major, p.name.as_str()), (2, "Coated paper, web press (CGATS TR 001)"));
        assert_eq!(registered(&p.name).as_deref(), Some("CGATS TR 001"));
        assert_eq!(registered("Coated FOGRA39 (ISO 12647-2:2004)").as_deref(), Some("FOGRA39"));
        assert_eq!(registered("House stock"), None);
        assert!(p.most > 2.5 && p.most < 3.1, "{}", p.most);
        let paper = p.table.lab([0.0; 4]);
        assert!(paper[0] > 99.0, "{paper:?}");
    }

    /// The same colours written as version 4 writes them.
    #[test]
    fn a_profile_of_version_four_gives_the_same_colours() {
        let old = read(&super::super::ink::PROFILE).unwrap();
        let file = version_four();
        let new = read(&file).unwrap();
        assert_eq!((new.major, new.name.as_str()), (4, "House paper"));
        for inks in [[0.0, 0.0, 0.0, 0.0], [1.0, 0.125f64.sqrt(), 0.0, 0.5], [0.5, 0.75f64.sqrt(), 0.375f64.sqrt(), 0.0], [0.0, 0.0, 0.0, 1.0]] {
            let (a, b) = (old.table.lab(inks), new.table.lab(inks));
            assert!((0..3).all(|i| (a[i] - b[i]).abs() < 1.5), "{inks:?}: {a:?} {b:?}");
        }
    }

    fn version_four() -> Vec<u8> {
        let old = read(&super::super::ink::PROFILE).unwrap();
        const N: usize = 9;
        let be = |v: usize| (v as u32).to_be_bytes();
        let mut lut = [b"mAB \0\0\0\0\x04\x03\0\0".as_slice(), &be(32), &be(0), &be(0), &be(80), &be(80 + 20 + N.pow(4) * 6)].concat();
        (0..3).for_each(|_| lut.extend_from_slice(b"curv\0\0\0\0\0\0\0\0"));
        lut.resize(80, 0);
        lut.extend_from_slice(&[N as u8; 4]);
        lut.extend_from_slice(&[0; 12]);
        lut.extend_from_slice(&[2, 0, 0, 0]);
        for i in 0..N.pow(4) {
            let g = [i / N.pow(3), i / N / N % N, i / N % N, i % N].map(|k| (k as f64 / (N - 1) as f64).sqrt());
            let l = old.table.lab(g);
            for v in [l[0] / 100.0, (l[1] + 128.0) / 255.0, (l[2] + 128.0) / 255.0] {
                lut.extend_from_slice(&((v.clamp(0.0, 1.0) * 65535.0).round() as u16).to_be_bytes());
            }
        }
        // The inks are squared first, the steps of the table are roots: the two take each other back.
        (0..4).for_each(|_| lut.extend_from_slice(b"para\0\0\0\0\0\0\0\0\0\x02\0\0"));
        let name: Vec<u8> = "House paper".encode_utf16().flat_map(u16::to_be_bytes).collect();
        let desc = [b"mluc\0\0\0\0".as_slice(), &be(1), &be(12), b"enUS", &be(name.len()), &be(28), &name].concat();
        let base = 128 + 4 + 24;
        let mut f = vec![0; 128];
        f[8] = 4;
        f[12..24].copy_from_slice(b"prtrCMYKLab ");
        f[36..40].copy_from_slice(b"acsp");
        f.extend_from_slice(&be(2));
        f.extend_from_slice(&[b"desc".as_slice(), &be(base), &be(desc.len()), b"A2B0", &be(base + desc.len().next_multiple_of(4)), &be(lut.len())].concat());
        f.extend_from_slice(&desc);
        f.resize(base + desc.len().next_multiple_of(4), 0);
        f.extend_from_slice(&lut);
        let n = be(f.len());
        f[..4].copy_from_slice(&n);
        f
    }

    #[test]
    fn broken_and_other_profiles_are_refused() {
        assert!(read(b"nothing").is_err());
        assert!(read(&crate::optimize::srgb_icc()).err().unwrap().contains("four inks"));
        let whole = version_four();
        for n in [130, 200, 400, whole.len() / 2] {
            assert!(read(&whole[..n]).is_err(), "{n}");
        }
    }
}
