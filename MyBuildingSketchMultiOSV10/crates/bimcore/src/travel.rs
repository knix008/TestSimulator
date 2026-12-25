//! The way out: the shortest path people can walk to a stair or a door outside, and how far it is.
use crate::build;
use crate::geom::*;
use crate::model::*;
use serde::Serialize;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

pub struct Field {
    lo: P2,
    step: f64,
    nx: usize,
    ny: usize,
    /// mm to the nearest goal; f64::MAX where nobody gets.
    dist: Vec<f64>,
    next: Vec<usize>,
    open: Vec<bool>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Way {
    pub room: Id,
    pub length: f64,
    pub path: Vec<P2>,
}

impl Field {
    /// Distances over a level to the goals; without any, to its stairs and outside doors.
    pub fn new(d: &Doc, level: Id, goals: &[P2]) -> Result<Field, String> {
        let here: Vec<&Elem> = d.elems.values().filter(|e| e.level == level).collect();
        let floor: Vec<&&Elem> = here.iter().filter(|e| matches!(e.cat.as_str(), "floor" | "room") && e.path.len() > 2).collect();
        let (lo, hi) = bounds(here.iter().filter(|e| matches!(e.cat.as_str(), "floor" | "room" | "wall" | "curtain")).flat_map(|e| e.path.iter().copied())).ok_or("the level is empty")?;
        let (lo, hi) = (lo - p2(1000., 1000.), hi + p2(1000., 1000.));
        let step = ((hi.x - lo.x) * (hi.y - lo.y) / 250_000.0).sqrt().max(100.0);
        let (nx, ny) = (((hi.x - lo.x) / step).ceil() as usize + 1, ((hi.y - lo.y) / step).ceil() as usize + 1);
        let mut f = Field { lo, step, nx, ny, dist: vec![f64::MAX; nx * ny], next: vec![usize::MAX; nx * ny], open: vec![false; nx * ny] };
        let mut paint = |poly: &[P2], v: bool| {
            let Some((a, b)) = bounds(poly.iter().copied()) else { return };
            let c = |v: f64, o: f64, n: usize| (((v - o) / step).floor().max(0.0) as usize).min(n - 1);
            for j in c(a.y, lo.y, ny)..=(c(b.y, lo.y, ny) + 1).min(ny - 1) {
                for i in c(a.x, lo.x, nx)..=(c(b.x, lo.x, nx) + 1).min(nx - 1) {
                    if contains(poly, lo + p2(i as f64, j as f64) * step) {
                        f.open[j * nx + i] = v;
                    }
                }
            }
        };
        floor.iter().for_each(|e| paint(&e.path, true));
        here.iter().filter(|e| e.cat == "floor").flat_map(|e| &e.holes).for_each(|h| paint(h, false));
        // Walls, columns and things on the floor stand in the way; a body keeps a little off them.
        let along = |t: &Track, s0: f64, s1: f64, half: f64| { let ((p, _), (q, _)) = (t.at(s0), t.at(s1)); let u = (q - p).unit(); rect(p.lerp(q, 0.5), p.dist(q), half * 2.0, u.y.atan2(u.x)) };
        for w in here.iter().filter(|e| matches!(e.cat.as_str(), "wall" | "curtain") && e.path.len() > 1) {
            let t = d.track(w);
            for s in t.stations().windows(2) {
                paint(&along(&t, (s[0] - 100.0).max(0.0), (s[1] + 100.0).min(t.len()), (d.thickness(w) / 2.0).max(step * 0.8)), false);
            }
        }
        for a in here.iter().filter(|e| matches!(e.cat.as_str(), "asset" | "column") && !e.path.is_empty()) {
            let size = if a.cat == "column" { [d.num(a, "width"), d.num(a, "depth"), 3000.] } else { crate::assets::find(&a.ty).filter(|k| k.lift < 1800.0).map_or([0.0; 3], |k| build::asset_size(d, a, k)) };
            if size[2] > 150.0 && size[0] > 300.0 && size[0] < 6000.0 {
                paint(&rect(a.path[0], size[0], size[1], d.num(a, "rot").to_radians()), false);
            }
        }
        let mut out = goals.to_vec();
        for o in d.elems.values().filter(|e| matches!(e.cat.as_str(), "door" | "opening") && e.host.and_then(|h| d.elems.get(&h)).is_some_and(|h| h.level == level && h.path.len() > 1)) {
            if d.num(o, "sill") > 300.0 {
                continue;
            }
            let w = &d.elems[&o.host.unwrap()];
            let t = d.track(w);
            let (at, half) = (d.num(o, "at"), (d.num(o, "width") / 2.0 - 50.0).max(step));
            paint(&along(&t, at - half, at + half, (d.thickness(w) / 2.0).max(step * 0.8) + step * 1.5), true);
            // A door is a way out when there is floor on one side of it only.
            let (p, u) = t.at(at);
            let side = |k: f64| floor.iter().any(|f| contains(&f.path, p + u.left() * k));
            if goals.is_empty() && side(700.0) != side(-700.0) && d.level_z(level).abs() < 1600.0 {
                out.push(p);
            }
        }
        if goals.is_empty() {
            // Stairs that lead down from here, or up out of a basement.
            for s in d.elems.values().filter(|e| e.cat == "stair" && e.path.len() > 1) {
                let (z, h, l) = (d.base(s), d.num(s, "height"), d.level_z(level));
                let n = build::storeys(d, s);
                let at = |i: usize| (z + h * i as f64 - l).abs() < 200.0;
                if l < -500.0 && (0..n).any(at) || l > 500.0 && (1..=n).any(at) {
                    let t = build::treads(d, s);
                    // The step at this level is where the flight is entered.
                    if let Some(x) = t.iter().min_by(|a, b| (a.1 - l).abs().total_cmp(&(b.1 - l).abs())) {
                        let c = centroid(&x.0);
                        paint(&rect(c, 1400.0, 1400.0, 0.0), true);
                        out.push(c);
                    }
                }
            }
        }
        if out.is_empty() {
            return Err("there is no way out: a stair or an outside door is missing".into());
        }
        let mut heap = BinaryHeap::new();
        for g in out {
            if let Some(k) = f.cell(g) {
                f.dist[k] = 0.0;
                heap.push(Reverse((0u64, k)));
            }
        }
        while let Some(Reverse((c, k))) = heap.pop() {
            if (f.dist[k] * 16.0) as u64 != c {
                continue;
            }
            let (x, y) = ((k % nx) as i64, (k / nx) as i64);
            for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1), (1, 2), (2, 1), (-1, 2), (-2, 1), (1, -2), (2, -1), (-1, -2), (-2, -1)] {
                let at = |x: i64, y: i64| (x >= 0 && y >= 0 && x < nx as i64 && y < ny as i64).then(|| y as usize * nx + x as usize).filter(|k| f.open[*k]);
                let Some(n) = at(x + dx, y + dy) else { continue };
                // No squeezing past a corner.
                let clear = if dx.abs() + dy.abs() == 3 { at(x + dx / 2 + dx % 2, y + dy / 2 + dy % 2).is_some() && at(x + dx / 2, y + dy / 2).is_some() } else { at(x + dx, y).is_some() && at(x, y + dy).is_some() };
                let to = f.dist[k] + step * ((dx * dx + dy * dy) as f64).sqrt();
                if clear && to < f.dist[n] - 1e-6 {
                    f.dist[n] = to;
                    f.next[n] = k;
                    heap.push(Reverse(((to * 16.0) as u64, n)));
                }
            }
        }
        Ok(f)
    }
    /// The open cell at a point, or the nearest one within a metre.
    fn cell(&self, p: P2) -> Option<usize> {
        let (i, j) = (((p.x - self.lo.x) / self.step).round() as i64, ((p.y - self.lo.y) / self.step).round() as i64);
        let r = (1000.0 / self.step).ceil() as i64;
        (-r..=r).flat_map(|a| (-r..=r).map(move |b| (a, b))).filter(|(a, b)| i + a >= 0 && j + b >= 0 && i + a < self.nx as i64 && j + b < self.ny as i64).filter(|(a, b)| self.open[(j + b) as usize * self.nx + (i + a) as usize]).min_by_key(|(a, b)| a * a + b * b).map(|(a, b)| (j + b) as usize * self.nx + (i + a) as usize)
    }
    fn at(&self, k: usize) -> P2 {
        self.lo + p2((k % self.nx) as f64, (k / self.nx) as f64) * self.step
    }
    fn clear(&self, a: P2, b: P2) -> bool {
        let n = (a.dist(b) / self.step * 2.0).ceil().max(1.0) as usize;
        (0..=n).all(|i| {
            let p = a.lerp(b, i as f64 / n as f64);
            let (x, y) = (((p.x - self.lo.x) / self.step).round() as usize, ((p.y - self.lo.y) / self.step).round() as usize);
            x < self.nx && y < self.ny && self.open[y * self.nx + x]
        })
    }
    /// From a point to the nearest goal, with the corners only.
    pub fn way(&self, p: P2) -> Option<(f64, Vec<P2>)> {
        let mut k = self.cell(p).filter(|k| self.dist[*k] < f64::MAX)?;
        let mut all = vec![self.at(k)];
        while self.next[k] != usize::MAX {
            k = self.next[k];
            all.push(self.at(k));
        }
        let mut path = vec![all[0]];
        let mut i = 0;
        while i + 1 < all.len() {
            let mut j = i + 1;
            while j + 1 < all.len() && self.clear(all[i], all[j + 1]) {
                j += 1;
            }
            path.push(all[j]);
            i = j;
        }
        Some((path.windows(2).map(|s| s[0].dist(s[1])).sum(), path))
    }
}

/// For every room of a level the longest way out of it.
pub fn rooms(d: &Doc, level: Id) -> Result<Vec<Way>, String> {
    let f = Field::new(d, level, &[])?;
    let mut out: Vec<Way> = vec![];
    for r in d.elems.values().filter(|e| e.cat == "room" && e.level == level && e.path.len() > 2) {
        let far = (0..f.dist.len()).filter(|k| f.open[*k] && f.dist[*k] < f64::MAX && contains(&r.path, f.at(*k))).max_by(|a, b| f.dist[*a].total_cmp(&f.dist[*b]));
        match far.and_then(|k| f.way(f.at(k))) {
            Some((length, path)) => out.push(Way { room: r.id, length, path }),
            None => out.push(Way { room: r.id, length: -1.0, path: vec![] }),
        }
    }
    out.sort_by(|a, b| b.length.total_cmp(&a.length));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_way_out_is_found() {
        let mut d = Doc::default();
        let mut wall = |a: (f64, f64), b: (f64, f64)| d.add(Elem { cat: "wall".into(), ty: "w-core".into(), level: 1, path: vec![p2(a.0, a.1), p2(b.0, b.1)], ..Default::default() });
        let c = [(0., 0.), (12000., 0.), (12000., 8000.), (0., 8000.)];
        let w: Vec<Id> = (0..4).map(|i| wall(c[i], c[(i + 1) % 4])).collect();
        let mid = wall((6000., 0.), (6000., 8000.));
        d.add(Elem { cat: "floor".into(), ty: "f-conc".into(), level: 1, path: c.map(|p| p2(p.0, p.1)).to_vec(), ..Default::default() });
        assert!(Field::new(&d, 1, &[]).is_err());
        let mut door = |w: Id, at: f64| d.add(Elem { cat: "door".into(), ty: "d-single".into(), level: 1, host: Some(w), p: json!({ "at": at }).as_object().unwrap().clone(), ..Default::default() });
        door(mid, 7000.);
        door(w[0], 11000.);
        crate::rooms::fill(&mut d, 1);
        let f = Field::new(&d, 1, &[]).unwrap();
        // Up to the door in the middle, then down to the one outside.
        let (l, path) = f.way(p2(1000., 1000.)).unwrap();
        let want = p2(1000., 1000.).dist(p2(6000., 7000.)) + p2(6000., 7000.).dist(p2(11000., 0.));
        assert!((l / want - 1.).abs() < 0.06, "{l} {want} {path:?}");
        let r = rooms(&d, 1).unwrap();
        assert_eq!(r.len(), 2);
        assert!(r[0].length > r[1].length && r[1].length > 7000.);
    }
}
