//! The examples: 65 buildings written as schemes in samples/schemes.txt. `cargo xtask samples` builds
//! them into the files of samples/, which the start page opens.
use crate::gen::{self, Scheme, Wing};
use crate::model::Doc;

pub struct Sample {
    pub id: String,
    pub group: String,
    pub ko: String,
    pub en: String,
    pub scheme: Scheme,
    /// Its file in samples/.
    pub file: String,
}

pub fn list() -> Vec<Sample> {
    let mut out: Vec<Sample> = vec![];
    for line in include_str!("../../../samples/schemes.txt").lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
        if let Some(head) = line.strip_prefix('*') {
            let f: Vec<&str> = head.split('|').collect();
            let scheme = Scheme { name: f[2].into(), storey: f[4].parse().expect("storey"), ..Default::default() };
            let slug: String = f[3].to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
            let file = format!("{}-{}.mbs", f[0], slug.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-"));
            out.push(Sample { file, id: f[0].into(), group: f[1].into(), ko: f[2].into(), en: f[3].into(), scheme });
        } else {
            let f: Vec<&str> = line.split_whitespace().collect();
            let n = |i: usize| f[i].parse::<f64>().expect("a number");
            let wing = Wing { usage: f[0].into(), x: n(1) * 1e3, y: n(2) * 1e3, w: n(3) * 1e3, d: n(4) * 1e3, rot: n(5), from: n(6) as i32, floors: n(7) as u32, facade: f[8].into(), roof: f[9].into(), wall: f[10].into() };
            out.last_mut().expect("a building first").scheme.wings.push(wing);
        }
    }
    out
}

pub fn open(id: &str) -> Result<Doc, String> {
    let s = list().into_iter().find(|s| s.id == id).ok_or("no such example")?;
    gen::build(&s.scheme)
}

/// A sample as its file has it: sized by its own analysis, so that what is opened stands, and with
/// its ducts and pipes under the beams it then has.
pub fn finished(id: &str) -> Result<Doc, String> {
    let mut d = open(id)?;
    let mark = mark(&d);
    crate::size::size(&mut d, 2.5, 14)?;
    gen::settle(&mut d);
    d.info.insert("mark".into(), mark.into());
    Ok(d)
}

/// Tells one scheme from another: files keep the mark of the building that they were made from.
pub fn mark(d: &Doc) -> String {
    format!("{:016x}", d.to_json().bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3)))
}
