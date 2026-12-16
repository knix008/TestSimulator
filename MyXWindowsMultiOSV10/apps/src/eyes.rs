//! Two eyes that follow the pointer, wherever on the screen it is.
use crate::draw::Pix;
use crate::ui::{App, In, Look, Out};
use std::time::Duration;

pub struct Eyes {
    korean: bool,
    at: Option<(i16, i16)>,
}

impl Eyes {
    pub fn new(korean: bool) -> Self {
        Eyes { korean, at: None }
    }
    fn draw(p: &mut Pix, at: (f32, f32)) {
        let rim = if p.t.dark { p.t.muted } else { p.t.text };
        let (w, h) = p.size();
        let (rx, ry) = (w / 4.0 - w * 0.02, h / 2.0 - h * 0.04);
        for cx in [w / 4.0, w * 0.75] {
            let cy = h / 2.0;
            p.oval(cx, cy, rx, ry, rim);
            p.oval(cx, cy, rx * 0.86, ry * 0.88, 0xffffff);
            let (dx, dy) = ((at.0 - cx) / rx, (at.1 - cy) / ry);
            let d = (dx * dx + dy * dy).sqrt();
            let k = if d > 0.55 { 0.55 / d } else { 1.0 };
            let (px, py) = (cx + dx * k * rx, cy + dy * k * ry);
            p.oval(px, py, rx * 0.24, ry * 0.2, 0x2a5bd7);
            p.oval(px, py, rx * 0.13, ry * 0.11, 0x0b1020);
            p.oval(px - rx * 0.06, py - ry * 0.06, rx * 0.05, ry * 0.04, 0xffffff);
        }
    }
}

impl App for Eyes {
    fn look(&self) -> Look {
        Look { title: if self.korean { "눈" } else { "Eyes" }.into(), class: "Eyes", size: (240, 160), min: (80, 60), step: None, tick: Some(Duration::from_millis(40)) }
    }
    fn watches(&self) -> bool {
        true
    }
    fn on(&mut self, e: In, pix: &mut Pix, pointer: &dyn Fn() -> (i16, i16)) -> Out {
        if !matches!(e, In::Resize | In::Tick) {
            return Out::default();
        }
        let at = pointer();
        if matches!(e, In::Tick) && self.at == Some(at) {
            return Out::default();
        }
        self.at = Some(at);
        pix.clear(pix.t.bg);
        Self::draw(pix, (at.0 as f32, at.1 as f32));
        Out { all: true, ..Default::default() }
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        Self::draw(p, (n, n));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_whites_are_white_and_a_pupil_follows() {
        for (w, h) in [(240, 160), (80, 60), (241, 161), (500, 300), (1200, 900)] {
            for at in [(0.0, 0.0), (120.0, 80.0), (-900.0, 500.0), (60.0, 80.0)] {
                let mut p = Pix::new(w, h);
                p.clear(0xdfe7fa);
                Eyes::draw(&mut p, at);
                let n = |f: &dyn Fn(&[u8]) -> bool| p.map.data().chunks(4).filter(|c| f(c)).count() as f32 / (w * h) as f32;
                let (white, blue) = (n(&|c| c[0] > 250 && c[1] > 250), n(&|c| c[0] == 0x2a && c[2] == 0xd7));
                assert!(white > 0.3 && blue > 0.01, "{w}x{h} {at:?}: white {white}, blue {blue}");
            }
        }
    }
}
