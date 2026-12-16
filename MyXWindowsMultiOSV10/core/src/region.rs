//! Rectangles and regions (sets of rectangles that do not overlap).

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    pub fn new(x: i32, y: i32, w: i32, h: i32) -> Self {
        Rect { x, y, w, h }
    }
    pub fn r(&self) -> i32 {
        self.x + self.w
    }
    pub fn b(&self) -> i32 {
        self.y + self.h
    }
    pub fn empty(&self) -> bool {
        self.w <= 0 || self.h <= 0
    }
    pub fn and(&self, o: &Rect) -> Rect {
        let (x, y) = (self.x.max(o.x), self.y.max(o.y));
        Rect { x, y, w: (self.r().min(o.r()) - x).max(0), h: (self.b().min(o.b()) - y).max(0) }
    }
    /// The smallest rectangle around both.
    pub fn join(&self, o: &Rect) -> Rect {
        if self.empty() {
            return *o;
        }
        if o.empty() {
            return *self;
        }
        let (x, y) = (self.x.min(o.x), self.y.min(o.y));
        Rect { x, y, w: self.r().max(o.r()) - x, h: self.b().max(o.b()) - y }
    }
    pub fn at(&self, dx: i32, dy: i32) -> Rect {
        Rect { x: self.x + dx, y: self.y + dy, ..*self }
    }
    pub fn has(&self, x: i32, y: i32) -> bool {
        x >= self.x && y >= self.y && x < self.r() && y < self.b()
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Region {
    pub rects: Vec<Rect>,
}

impl Region {
    pub fn rect(r: Rect) -> Self {
        Region { rects: if r.empty() { vec![] } else { vec![r] } }
    }
    /// A region of rectangles that may overlap each other.
    pub fn of(rects: impl IntoIterator<Item = Rect>) -> Self {
        let mut out = Region::default();
        for r in rects {
            out.add(r);
        }
        out
    }
    pub fn empty(&self) -> bool {
        self.rects.is_empty()
    }
    pub fn bounds(&self) -> Rect {
        self.rects.iter().fold(Rect::default(), |a, r| a.join(r))
    }
    pub fn at(&self, dx: i32, dy: i32) -> Region {
        Region { rects: self.rects.iter().map(|r| r.at(dx, dy)).collect() }
    }
    pub fn has(&self, x: i32, y: i32) -> bool {
        self.rects.iter().any(|r| r.has(x, y))
    }
    pub fn and_rect(&self, o: &Rect) -> Region {
        Region { rects: self.rects.iter().map(|r| r.and(o)).filter(|r| !r.empty()).collect() }
    }
    pub fn and(&self, o: &Region) -> Region {
        let mut rects = Vec::new();
        for a in &self.rects {
            for b in &o.rects {
                let c = a.and(b);
                if !c.empty() {
                    rects.push(c);
                }
            }
        }
        Region { rects }
    }
    pub fn minus_rect(&self, o: &Rect) -> Region {
        if o.empty() {
            return self.clone();
        }
        let mut rects = Vec::with_capacity(self.rects.len() + 3);
        for a in &self.rects {
            let c = a.and(o);
            if c.empty() {
                rects.push(*a);
                continue;
            }
            for p in [
                Rect::new(a.x, a.y, a.w, c.y - a.y),
                Rect::new(a.x, c.y, c.x - a.x, c.h),
                Rect::new(c.r(), c.y, a.r() - c.r(), c.h),
                Rect::new(a.x, c.b(), a.w, a.b() - c.b()),
            ] {
                if !p.empty() {
                    rects.push(p);
                }
            }
        }
        Region { rects }
    }
    pub fn minus(&self, o: &Region) -> Region {
        let mut out = self.clone();
        for r in &o.rects {
            if out.empty() {
                break;
            }
            out = out.minus_rect(r);
        }
        out
    }
    pub fn add(&mut self, r: Rect) {
        if r.empty() {
            return;
        }
        // Rows of a shape arrive from the top down: extend the last rectangle when it continues it.
        if let [l] = &mut self.rects[..] {
            if l.x == r.x && l.w == r.w && l.b() == r.y {
                l.h += r.h;
                return;
            }
        }
        let mut new = Region::rect(r);
        for o in &self.rects {
            new = new.minus_rect(o);
            if new.empty() {
                return;
            }
        }
        self.rects.extend(new.rects);
    }
    pub fn or(&self, o: &Region) -> Region {
        let mut out = self.clone();
        out.rects.extend(o.minus(self).rects);
        out
    }
    /// The pixels that are set in a bitmap, as rows of runs; equal rows become one rectangle.
    pub fn of_bitmap(w: i32, h: i32, set: impl Fn(i32, i32) -> bool) -> Region {
        let mut rects: Vec<Rect> = Vec::new();
        let mut open: Vec<usize> = Vec::new();
        for y in 0..h {
            let mut now = Vec::new();
            let mut x = 0;
            while x < w {
                if !set(x, y) {
                    x += 1;
                    continue;
                }
                let s = x;
                while x < w && set(x, y) {
                    x += 1;
                }
                match open.iter().find(|i| rects[**i].x == s && rects[**i].w == x - s) {
                    Some(i) => {
                        rects[*i].h += 1;
                        now.push(*i);
                    }
                    None => {
                        rects.push(Rect::new(s, y, x - s, 1));
                        now.push(rects.len() - 1);
                    }
                }
            }
            open = now;
        }
        Region { rects }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn area(r: &Region) -> i32 {
        r.rects.iter().map(|r| r.w * r.h).sum()
    }
    #[test]
    fn set_operations_agree_with_pixels() {
        let a = Region::of([Rect::new(0, 0, 10, 10), Rect::new(5, 5, 10, 10)]);
        let b = Region::of([Rect::new(3, 2, 9, 5), Rect::new(0, 9, 20, 2)]);
        assert_eq!(area(&a), 175);
        for (op, r) in [(0, a.and(&b)), (1, a.or(&b)), (2, a.minus(&b))] {
            let mut n = 0;
            for y in -1..22 {
                for x in -1..22 {
                    let (p, q) = (a.has(x, y), b.has(x, y));
                    let want = [p && q, p || q, p && !q][op];
                    assert_eq!(r.has(x, y), want, "op {op} at {x},{y}");
                    n += want as i32;
                }
            }
            assert_eq!(area(&r), n, "rectangles overlap in op {op}");
        }
    }
    #[test]
    fn bitmap_rows_join() {
        let r = Region::of_bitmap(8, 8, |x, y| x >= 2 && x < 6 && y >= 1 && y < 7);
        assert_eq!(r.rects, vec![Rect::new(2, 1, 4, 6)]);
    }
}
