//! The charts of older versions: a tree of numbered objects in the stream "Contents" of an embedded object.
//! Read are the table of values, the title and the colours of the series. The kind of chart is not known
//! from the files at hand: they are all shown as columns, which is what the program made by default.
use crate::model::Chart;

struct R<'a> { d: &'a [u8], p: usize, names: Vec<(u32, String)> }
impl R<'_> {
    fn take(&mut self, n: usize) -> Option<&[u8]> { let s = self.d.get(self.p..self.p.checked_add(n)?)?; self.p += n; Some(s) }
    fn u16(&mut self) -> Option<u16> { self.take(2).map(|b| u16::from_le_bytes([b[0], b[1]])) }
    fn u32(&mut self) -> Option<u32> { self.take(4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])) }
    /// The class of an object: its number, and its name the first time it comes.
    fn class(&mut self) -> Option<String> {
        let id = self.u32()?;
        if let Some(n) = self.names.iter().find(|n| n.0 == id) { return Some(n.1.clone()) }
        let len = self.d.get(self.p..self.p + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize)?;
        let name = if (3..48).contains(&len) && self.d.get(self.p + 2..)?.starts_with(b"Vt") {
            self.p += 2;
            let n = String::from_utf8_lossy(&self.take(len)?[..len - 1]).into_owned();
            self.u16()?;
            n
        } else { String::new() };
        self.names.push((id, name.clone()));
        Some(name)
    }
}
/// Words are written twice, in the old Korean code and in UTF-16, after the length of both.
fn words(d: &[u8]) -> Option<String> {
    let nul = d.iter().position(|b| *b == 0)?;
    let wide = d.get(nul + 2..)?;
    if wide.len() < 2 || wide.len() % 2 == 1 { return None }
    let s: Vec<u16> = wide.chunks(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
    let (last, s) = s.split_last()?;
    let s = String::from_utf16(s).ok()?;
    (*last == 0 && s.chars().map(|c| if c < '\u{80}' { 1 } else { 2 }).sum::<usize>() == nul).then_some(s)
}
fn find(d: &[u8], what: &[u8]) -> Option<usize> { d.windows(what.len()).position(|w| w == what) }

pub fn read(d: &[u8]) -> Option<Chart> {
    find(d.get(..80)?, b"VtChart\0")?;
    // The table: rows and columns, then its cells; the first row and the first column are names.
    let at = find(d, b"VtMatrix\0")?;
    let at = at + find(&d[at..], b"VtObject\0")? + 11;
    let mut r = R { d, p: at, names: vec![] };
    let (rows, cols) = (r.u16()? as usize, r.u16()? as usize);
    if !(2..=4096).contains(&rows) || !(2..=256).contains(&cols) { return None }
    let mut cells = vec![(String::new(), 0.0); rows * cols];
    for c in &mut cells {
        if r.u32()? == u32::MAX { continue }
        match r.class()?.as_str() {
            "VtString" => { let n = r.u16()? as usize; c.0 = words(r.take(n)?)?; r.take(1)?; }
            "VtDouble" => { c.1 = f64::from_le_bytes(r.take(8)?.try_into().ok()?); r.u16()?; }
            _ => return None,
        }
        // What each is made from: a value, and that an object.
        r.class()?;
        r.class()?;
    }
    let mut c = Chart { kind: "bar".into(), legend: "bottom".into(), ..Default::default() };
    c.cats = (1..rows).map(|i| cells[i * cols].0.clone()).collect();
    c.series = (1..cols).map(|j| (cells[j].0.clone(), (1..rows).map(|i| cells[i * cols + j].1).filter(|v| v.is_finite()).collect())).collect();
    if let Some(a) = find(d, b"VtChartTitle\0") {
        let b = find(&d[a..], b"VtList\0").map_or(d.len(), |n| a + n);
        // The font has its name first; the words of the title follow.
        let mut all = vec![];
        let mut p = a + 13;
        while p + 2 < b {
            let n = u16::from_le_bytes([d[p], d[p + 1]]) as usize;
            match d.get(p + 2..p + 2 + n).filter(|_| (5..2000).contains(&n)).and_then(words).filter(|s| s.chars().all(|c| c >= ' ')) { Some(s) => { all.push(s); p += 2 + n } None => p += 1 }
        }
        if all.len() > 1 { c.title = all.pop().unwrap() }
    }
    // Each series: its colour between marks that are the same for all.
    let (before, after) = ([1u8, 0, 1, 0, 0, 0, 2, 0, 1, 0], [0u8, 0, 0, 0x20, 0x42]);
    let colors: Vec<String> = d.windows(18).filter(|w| w.starts_with(&before) && w[13..] == after).map(|w| format!("#{:02x}{:02x}{:02x}", w[10], w[11], w[12])).collect();
    if colors.len() == c.series.len() { c.colors = colors }
    Some(c)
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_table_of_an_old_chart() {
        let mut d = b"\0\0\x01\0VtChart\0\x06\0VtMatrix\0\x01\0VtObject\0\x01\0\x03\0\x02\0\xff\xff\xff\xff".to_vec();
        let mut id = 10u32;
        let mut known = vec![];
        let class = |d: &mut Vec<u8>, n: &str, known: &mut Vec<String>| {
            let at = known.iter().position(|k| k == n);
            d.extend((at.unwrap_or(known.len()) as u32 + 1).to_le_bytes());
            if at.is_none() { d.extend((n.len() as u16 + 1).to_le_bytes()); d.extend(n.as_bytes()); d.extend([0, 1, 0]); known.push(n.into()) }
        };
        let mut cell = |d: &mut Vec<u8>, s: &str, v: f64| {
            id += 1;
            d.extend(id.to_le_bytes());
            if s.is_empty() { class(d, "VtDouble", &mut known); d.extend(v.to_le_bytes()); d.extend([255, 255]) } else {
                class(d, "VtString", &mut known);
                let mut w = encoding_rs::EUC_KR.encode(s).0.into_owned();
                w.extend([0, 0]);
                w.extend(s.encode_utf16().chain([0]).flat_map(u16::to_le_bytes));
                d.extend((w.len() as u16).to_le_bytes()); d.extend(w); d.push(0x3a);
            }
            class(d, "VtValue", &mut known);
            class(d, "VtObject", &mut known);
        };
        for (s, v) in [("수입", 0.0), ("2010년", 0.0), ("", 50.0), ("2020년", 0.0), ("", 70.5)] { cell(&mut d, s, v) }
        d.extend([0; 60]);
        let c = super::read(&d).unwrap();
        assert_eq!((c.cats, c.series), (vec!["2010년".to_string(), "2020년".into()], vec![("수입".to_string(), vec![50.0, 70.5])]));
    }
}
