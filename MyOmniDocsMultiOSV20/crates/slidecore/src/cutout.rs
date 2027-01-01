//! The subject of a picture cut from its background: the colours of both sides are learned from a
//! first guess and the marks of the brush, and the boundary is the cheapest one between them (a
//! minimum cut over the pixels), first on a small copy, then along the edge at the picture's own size.

use std::collections::VecDeque;

/// A brush mark: keep or remove what is under it.
pub const KEEP: u8 = 1;
pub const REMOVE: u8 = 2;
/// Colours a side is made of at most.
const COLORS: usize = 5;
/// The longest side of the copy the first cuts are made on.
const SMALL: usize = 256;

/// A few colours with how far pixels stray from them and how much of the side they are.
struct Model(Vec<([f32; 3], f32, f32)>);

impl Model {
    fn learn(pixels: &[[f32; 3]]) -> Model {
        if pixels.is_empty() {
            return Model(Vec::new());
        }
        let step = (pixels.len() / 4000).max(1);
        let list: Vec<[f32; 3]> = pixels.iter().step_by(step).copied().collect();
        // Centres far from one another to begin with.
        let mut set = vec![list[list.len() / 2]];
        while set.len() < COLORS {
            let far = list.iter().map(|p| (set.iter().map(|c| dist(p, c)).fold(f32::MAX, f32::min), p)).max_by(|a, b| a.0.total_cmp(&b.0));
            match far {
                Some((d, p)) if d > 60.0 => set.push(*p),
                _ => break,
            }
        }
        let mut out = Vec::new();
        for turn in 0..6 {
            let mut sums = vec![([0f32; 3], 0f32, 0f32); set.len()];
            for p in &list {
                let (k, d) = nearest(&set, p);
                for (s, v) in sums[k].0.iter_mut().zip(p) {
                    *s += v;
                }
                sums[k].1 += 1.0;
                sums[k].2 += d;
            }
            if turn == 5 {
                out = set.iter().zip(&sums).filter(|(_, s)| s.1 > 0.0).map(|(c, s)| (*c, (s.2 / s.1 / 3.0).max(30.0), s.1 / list.len() as f32)).collect();
            }
            for (c, s) in set.iter_mut().zip(&sums) {
                if s.1 > 0.0 {
                    *c = s.0.map(|v| v / s.1);
                }
            }
        }
        Model(out)
    }
    /// How badly a colour fits the side.
    fn cost(&self, p: &[f32; 3]) -> f32 {
        self.0.iter().map(|(c, v, share)| dist(p, c) / (2.0 * v) + 1.5 * v.ln() - share.max(0.01).ln()).fold(40.0, f32::min)
    }
}

fn dist(a: &[f32; 3], b: &[f32; 3]) -> f32 {
    a.iter().zip(b).map(|(x, y)| (x - y) * (x - y)).sum()
}
fn nearest(set: &[[f32; 3]], p: &[f32; 3]) -> (usize, f32) {
    set.iter().enumerate().map(|(i, c)| (i, dist(p, c))).min_by(|a, b| a.1.total_cmp(&b.1)).unwrap_or((0, 0.0))
}

/// A flow network between the subject (source) and the background (sink).
struct Net {
    head: Vec<u32>,
    next: Vec<u32>,
    to: Vec<u32>,
    cap: Vec<i32>,
}
const NONE: u32 = u32::MAX;

impl Net {
    fn new(nodes: usize) -> Net {
        Net { head: vec![NONE; nodes], next: Vec::new(), to: Vec::new(), cap: Vec::new() }
    }
    fn edge(&mut self, a: usize, b: usize, there: i32, back: i32) {
        for (x, y, c) in [(a, b, there), (b, a, back)] {
            self.next.push(self.head[x]);
            self.head[x] = self.to.len() as u32;
            self.to.push(y as u32);
            self.cap.push(c);
        }
    }
    /// Fills the network from `s` to `t` and says which nodes stay with `s`.
    fn cut(&mut self, s: usize, t: usize) -> Vec<bool> {
        let n = self.head.len();
        loop {
            let mut level = vec![NONE; n];
            let mut queue = VecDeque::from([s]);
            level[s] = 0;
            while let Some(a) = queue.pop_front() {
                let mut e = self.head[a];
                while e != NONE {
                    let b = self.to[e as usize] as usize;
                    if self.cap[e as usize] > 0 && level[b] == NONE {
                        level[b] = level[a] + 1;
                        queue.push_back(b);
                    }
                    e = self.next[e as usize];
                }
            }
            if level[t] == NONE {
                return level.iter().map(|l| *l != NONE).collect();
            }
            // Ways along rising levels, each edge looked at once a round.
            let mut at = self.head.clone();
            let mut way: Vec<u32> = Vec::new();
            let mut a = s;
            loop {
                if a == t {
                    let flow = way.iter().map(|e| self.cap[*e as usize]).min().unwrap_or(0);
                    let mut back = 0;
                    for (i, e) in way.iter().enumerate().rev() {
                        self.cap[*e as usize] -= flow;
                        self.cap[(*e ^ 1) as usize] += flow;
                        if self.cap[*e as usize] == 0 {
                            back = i;
                        }
                    }
                    a = self.to[(way[back] ^ 1) as usize] as usize;
                    way.truncate(back);
                    continue;
                }
                let e = at[a];
                if e == NONE {
                    level[a] = NONE;
                    let Some(last) = way.pop() else { break };
                    a = self.to[(last ^ 1) as usize] as usize;
                    at[a] = self.next[at[a] as usize];
                    continue;
                }
                let b = self.to[e as usize] as usize;
                if self.cap[e as usize] > 0 && level[b] != NONE && level[b] == level[a] + 1 {
                    way.push(e);
                    a = b;
                } else {
                    at[a] = self.next[e as usize];
                }
            }
        }
    }
}

struct Picture {
    w: usize,
    h: usize,
    colors: Vec<[f32; 3]>,
    clear: Vec<bool>,
    marks: Vec<u8>,
}

/// The cheapest boundary among the `free` pixels; the others keep their side in `subject`.
fn boundary(p: &Picture, subject: &mut [bool], free: &[bool], ours: &Model, back: &Model) {
    let (w, h) = (p.w, p.h);
    let mut ids = vec![NONE; w * h];
    let mut list = Vec::new();
    for i in 0..w * h {
        if free[i] {
            ids[i] = list.len() as u32;
            list.push(i);
        }
    }
    if list.is_empty() {
        return;
    }
    let around = |i: usize| {
        let (x, y) = (i % w, i / w);
        [(1i32, 0i32, 1.0f32), (0, 1, 1.0), (1, 1, 0.7), (-1, 1, 0.7)].into_iter().filter_map(move |(dx, dy, k)| {
            let (nx, ny) = (x as i32 + dx, y as i32 + dy);
            (nx >= 0 && ny >= 0 && (nx as usize) < w && (ny as usize) < h).then(|| (ny as usize * w + nx as usize, k))
        })
    };
    // How much neighbours differ on the whole: an edge is where they differ more.
    let (mut sum, mut count) = (0f64, 0f64);
    for i in 0..w * h {
        for (j, _) in around(i) {
            sum += f64::from(dist(&p.colors[i], &p.colors[j]));
            count += 1.0;
        }
    }
    let beta = 1.0 / (2.0 * (sum / count.max(1.0)).max(4.0)) as f32;
    let (s, t) = (list.len(), list.len() + 1);
    let mut net = Net::new(list.len() + 2);
    const SURE: i32 = 1 << 20;
    let mut pull = vec![(0i32, 0i32); list.len()];
    for (n, i) in list.iter().enumerate() {
        pull[n] = match (p.marks[*i], p.clear[*i]) {
            (KEEP, _) => (SURE, 0),
            (REMOVE, _) | (_, true) => (0, SURE),
            _ => ((back.cost(&p.colors[*i]).clamp(0.0, 60.0) * 100.0) as i32, (ours.cost(&p.colors[*i]).clamp(0.0, 60.0) * 100.0) as i32),
        };
    }
    for i in 0..w * h {
        for (j, k) in around(i) {
            let c = (k * 2500.0 * (-beta * dist(&p.colors[i], &p.colors[j])).exp()) as i32 + 20;
            match (ids[i], ids[j]) {
                (NONE, NONE) => {}
                (NONE, b) => if subject[i] { pull[b as usize].0 += c } else { pull[b as usize].1 += c },
                (a, NONE) => if subject[j] { pull[a as usize].0 += c } else { pull[a as usize].1 += c },
                (a, b) => net.edge(a as usize, b as usize, c, c),
            }
        }
    }
    for (n, (keep, go)) in pull.iter().enumerate() {
        let both = *keep.min(go);
        if keep - both > 0 {
            net.edge(s, n, keep - both, 0);
        }
        if go - both > 0 {
            net.edge(n, t, go - both, 0);
        }
    }
    let side = net.cut(s, t);
    for (n, i) in list.iter().enumerate() {
        subject[*i] = side[n];
    }
}

fn models(p: &Picture, subject: &[bool]) -> (Model, Model) {
    let side = |want: bool| -> Vec<[f32; 3]> { (0..p.w * p.h).filter(|i| !p.clear[*i] && match p.marks[*i] { KEEP => want, REMOVE => !want, _ => subject[*i] == want }).map(|i| p.colors[i]).collect() };
    (Model::learn(&side(true)), Model::learn(&side(false)))
}

/// Which pixels belong to the subject (255) and which do not (0). `rgba` has four bytes a pixel,
/// `guess` a first idea of the subject (not 0), `marks` the brush (`KEEP`, `REMOVE` or 0).
pub fn subject(w: usize, h: usize, rgba: &[u8], guess: &[u8], marks: &[u8]) -> Option<Vec<u8>> {
    let n = w.checked_mul(h).filter(|n| *n > 0)?;
    if rgba.len() != n * 4 || guess.len() != n || marks.len() != n {
        return None;
    }
    let full = Picture {
        w,
        h,
        colors: rgba.chunks_exact(4).map(|c| [f32::from(c[0]), f32::from(c[1]), f32::from(c[2])]).collect(),
        clear: rgba.chunks_exact(4).map(|c| c[3] <= 20).collect(),
        marks: marks.to_vec(),
    };
    let k = w.max(h).div_ceil(SMALL).max(1);
    let (sw, sh) = (w.div_ceil(k), h.div_ceil(k));
    let mut small = Picture { w: sw, h: sh, colors: Vec::with_capacity(sw * sh), clear: Vec::new(), marks: Vec::new() };
    let mut side = Vec::with_capacity(sw * sh);
    for sy in 0..sh {
        for sx in 0..sw {
            let (mut sum, mut count, mut clear, mut ours, mut mark) = ([0f32; 3], 0f32, 0f32, 0f32, 0);
            for y in sy * k..((sy + 1) * k).min(h) {
                for x in sx * k..((sx + 1) * k).min(w) {
                    let i = y * w + x;
                    for (s, v) in sum.iter_mut().zip(&full.colors[i]) {
                        *s += v;
                    }
                    count += 1.0;
                    clear += f32::from(u8::from(full.clear[i]));
                    ours += f32::from(u8::from(guess[i] != 0));
                    if marks[i] != 0 {
                        mark = marks[i];
                    }
                }
            }
            small.colors.push(sum.map(|v| v / count));
            small.clear.push(clear * 2.0 > count);
            small.marks.push(mark);
            side.push(ours * 2.0 > count);
        }
    }
    let free = vec![true; sw * sh];
    let mut parts = models(&small, &side);
    for _ in 0..3 {
        if parts.0 .0.is_empty() || parts.1 .0.is_empty() {
            break;
        }
        let was = side.clone();
        boundary(&small, &mut side, &free, &parts.0, &parts.1);
        parts = models(&small, &side);
        if was == side {
            break;
        }
    }
    let mut out: Vec<bool> = (0..n).map(|i| side[(i / w / k) * sw + (i % w) / k]).collect();
    if k > 1 && !parts.0 .0.is_empty() && !parts.1 .0.is_empty() {
        // Only the pixels along the edge are decided again, at the picture's own size.
        let near: Vec<bool> = (0..n)
            .map(|i| {
                let (x, y) = ((i % w) / k, i / w / k);
                let here = side[y * sw + x];
                (y.saturating_sub(1)..(y + 2).min(sh)).any(|b| (x.saturating_sub(1)..(x + 2).min(sw)).any(|a| side[b * sw + a] != here))
            })
            .collect();
        boundary(&full, &mut out, &near, &parts.0, &parts.1);
    }
    Some((0..n).map(|i| match marks[i] { KEEP => 255, REMOVE => 0, _ => if out[i] && !full.clear[i] { 255 } else { 0 } }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A red disc on a sky that runs from blue to pale, with grain, in a picture of w × h.
    fn disc(w: usize, h: usize) -> (Vec<u8>, impl Fn(usize) -> bool) {
        let inside = move |i: usize| {
            let (x, y) = ((i % w) as f64 - w as f64 / 2.0, (i / w) as f64 - h as f64 / 2.0);
            (x * x + y * y).sqrt() < h as f64 * 0.3
        };
        let px = (0..w * h).flat_map(|i| {
            let grain = ((i * 7919) % 23) as i32 - 11;
            let c = if inside(i) { [180, 50, 40] } else { [110 + (i / w * 60 / h) as i32, 160, 230] };
            [c[0] + grain, c[1] + grain, c[2] + grain, 255].map(|v| v.clamp(0, 255) as u8)
        });
        (px.collect(), inside)
    }

    #[test]
    fn the_boundary_follows_the_subject_from_a_rough_guess() {
        for (w, h) in [(160, 100), (700, 420)] {
            let (px, inside) = disc(w, h);
            // The guess is a box that is too large on one side and too small on the other.
            let guess: Vec<u8> = (0..w * h).map(|i| u8::from((w * 2 / 5..w * 7 / 10).contains(&(i % w)) && (h / 4..h * 7 / 10).contains(&(i / w)))).collect();
            let out = subject(w, h, &px, &guess, &vec![0; w * h]).unwrap();
            let wrong = (0..w * h).filter(|i| (out[*i] == 255) != inside(*i)).count();
            assert!(wrong * 200 < w * h, "{wrong} of {} pixels", w * h);
        }
    }

    #[test]
    fn the_brush_has_the_last_word() {
        // Two discs alike: the marks take one away and keep a part of the sky.
        let (w, h) = (200, 100);
        let at = |i: usize, cx: f64| (((i % w) as f64 - cx).powi(2) + ((i / w) as f64 - 50.0).powi(2)).sqrt() < 25.0;
        let px: Vec<u8> = (0..w * h).flat_map(|i| if at(i, 50.0) || at(i, 150.0) { [200, 30, 30, 255] } else { [90, 170, 230, 255] }).collect();
        let guess: Vec<u8> = (0..w * h).map(|i| u8::from(at(i, 50.0) || at(i, 150.0))).collect();
        let mut marks = vec![0; w * h];
        for i in 0..w * h {
            if at(i, 150.0) {
                marks[i] = REMOVE;
            }
            if i / w < 4 && i % w < 4 {
                marks[i] = KEEP;
            }
        }
        let out = subject(w, h, &px, &guess, &marks).unwrap();
        assert_eq!((out[50 * w + 50], out[50 * w + 150], out[0], out[50 * w + 100]), (255, 0, 255, 0));
        assert!(subject(w, h, &px, &guess[1..], &marks).is_none());
    }
}
