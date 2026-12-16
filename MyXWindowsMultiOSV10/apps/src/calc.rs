//! A calculator: buttons and keys.
use crate::draw::{Face, Pix};
use crate::theme::mix;
use crate::ui::{App, In, Look, Out};

const KEYS: [[&str; 4]; 5] = [["C", "±", "%", "÷"], ["7", "8", "9", "×"], ["4", "5", "6", "−"], ["1", "2", "3", "+"], ["0", ".", "⌫", "="]];

pub struct Calc {
    korean: bool,
    shown: String,
    kept: f64,
    op: Option<char>,
    /// The next digit starts a new number.
    fresh: bool,
    line: String,
    down: Option<(usize, usize)>,
}

fn text(v: f64) -> String {
    if !v.is_finite() {
        return "Error".into();
    }
    if v != 0.0 && !(1e-9..1e15).contains(&v.abs()) {
        return format!("{v:.9e}");
    }
    let s = format!("{v:.10}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" { "0".into() } else { s.into() }
}

impl Calc {
    pub fn new(korean: bool) -> Self {
        Calc { korean, shown: "0".into(), kept: 0.0, op: None, fresh: true, line: String::new(), down: None }
    }
    fn value(&self) -> f64 {
        self.shown.parse().unwrap_or(f64::NAN)
    }
    fn settle(&mut self) {
        let (a, b) = (self.kept, self.value());
        self.kept = match self.op {
            Some('+') => a + b,
            Some('−') => a - b,
            Some('×') => a * b,
            Some('÷') => a / b,
            _ => b,
        };
        self.shown = text(self.kept);
    }
    pub fn press(&mut self, key: &str) {
        if self.shown == "Error" {
            *self = Calc { down: self.down, ..Calc::new(self.korean) };
        }
        let k = key.chars().next().unwrap_or(' ');
        match k {
            '0'..='9' | '.' => {
                if self.fresh {
                    self.shown = "0".into();
                    self.fresh = false;
                }
                if self.shown.len() > 15 || (k == '.' && self.shown.contains('.')) {
                    return;
                }
                if self.shown == "0" && k != '.' {
                    self.shown.clear();
                }
                self.shown.push(k);
            }
            '+' | '−' | '×' | '÷' => {
                // A second operator in a row only takes the first one's place.
                if !self.fresh || self.op.is_none() {
                    self.settle();
                }
                self.op = Some(k);
                self.fresh = true;
                self.line = format!("{} {k}", text(self.kept));
            }
            '=' => {
                if let Some(op) = self.op {
                    self.line = format!("{} {op} {} =", text(self.kept), self.shown);
                    self.settle();
                    self.op = None;
                }
                self.fresh = true;
            }
            'C' => *self = Calc { down: self.down, ..Calc::new(self.korean) },
            '±' => self.shown = text(-self.value()),
            '%' => self.shown = text(if matches!(self.op, Some('+' | '−')) { self.kept } else { 1.0 } * self.value() / 100.0),
            '⌫' if !self.fresh => {
                self.shown.pop();
                if matches!(self.shown.as_str(), "" | "-") {
                    self.shown = "0".into();
                }
            }
            _ => {}
        }
    }
    fn place(p: &Pix, r: usize, c: usize) -> (f32, f32, f32, f32) {
        let (w, h) = p.size();
        let top = h * 0.27;
        let gap = 6.0;
        let (bw, bh) = ((w - gap * 5.0) / 4.0, (h - top - gap * 6.0) / 5.0);
        ((gap + c as f32 * (bw + gap)).round(), (top + gap + r as f32 * (bh + gap)).round(), bw.floor(), bh.floor())
    }
    fn hit(p: &Pix, x: i16, y: i16) -> Option<(usize, usize)> {
        (0..20).map(|i| (i / 4, i % 4)).find(|(r, c)| {
            let (bx, by, bw, bh) = Self::place(p, *r, *c);
            (bx..bx + bw).contains(&(x as f32)) && (by..by + bh).contains(&(y as f32))
        })
    }
    fn draw(&self, p: &mut Pix) {
        let (w, h) = p.size();
        let t = p.t;
        p.clear(t.bg);
        let mut size = h * 0.11;
        let wide = p.width(&self.shown, Face::Bold, size);
        size *= ((w - 24.0) / wide).min(1.0);
        let sw = p.width(&self.shown, Face::Bold, size);
        p.text(&self.shown, Face::Bold, size, w - 12.0 - sw, h * 0.22, t.text);
        let small = h * 0.045;
        let lw = p.width(&self.line, Face::Text, small);
        p.text(&self.line, Face::Text, small, w - 12.0 - lw, h * 0.085, t.muted);
        for (r, row) in KEYS.iter().enumerate() {
            for (c, k) in row.iter().enumerate() {
                let (x, y, bw, bh) = Self::place(p, r, c);
                let back = match (*k, c) {
                    ("=", _) => t.accent,
                    (_, 3) => mix(t.surface, t.accent, 0.35),
                    _ if r == 0 => mix(t.surface, t.muted, 0.3),
                    _ => t.surface,
                };
                p.round(x, y, bw, bh, 8.0, if self.down == Some((r, c)) { mix(back, t.accent, 0.6) } else { back });
                let s = bh.min(bw) * 0.42;
                p.centred(k, Face::Bold, s, x + bw / 2.0, y + bh / 2.0 + s * 0.36, if *k == "=" { t.accent_text } else { t.text });
            }
        }
    }
}

impl App for Calc {
    fn look(&self) -> Look {
        Look { title: if self.korean { "계산기" } else { "Calculator" }.into(), class: "Calculator", size: (260, 360), min: (180, 240), step: None, tick: None }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        match e {
            In::Resize => {}
            In::Button { n: 1, x, y, down: true, .. } => {
                self.down = Self::hit(pix, x, y);
                if let Some((r, c)) = self.down {
                    self.press(KEYS[r][c]);
                }
            }
            In::Button { n: 1, down: false, .. } => self.down = None,
            In::Key { sym, ch, mods } => {
                let key = match (sym, ch) {
                    (0xff0d | 0xff8d, _) => "=",
                    (0xff08, _) => "⌫",
                    (0xff1b | 0xffff, _) => "C",
                    (_, Some('c')) if mods.ctrl => return Out { copy: Some((self.shown.clone(), true)), ..Default::default() },
                    (_, Some('*')) => "×",
                    (_, Some('/')) => "÷",
                    (_, Some('-')) => "−",
                    (_, Some(',')) => ".",
                    (_, Some(c)) => match KEYS.iter().flatten().find(|k| k.starts_with(c.to_ascii_uppercase())) {
                        Some(k) => k,
                        None => return Out::default(),
                    },
                    _ => return Out::default(),
                };
                self.press(key);
            }
            _ => return Out::default(),
        }
        self.draw(pix);
        Out { all: true, ..Default::default() }
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.round(0.0, 0.0, n, n, n * 0.16, 0x1c2333);
        p.round(n * 0.14, n * 0.12, n * 0.72, n * 0.22, n * 0.05, 0xdfe7fa);
        for i in 0..9 {
            let (r, c) = ((i / 3) as f32, (i % 3) as f32);
            p.round(n * (0.14 + c * 0.26), n * (0.43 + r * 0.17), n * 0.2, n * 0.12, n * 0.03, if i == 8 { 0xf07a2a } else if i % 3 == 2 { 0x3b6cf0 } else { 0x8d9ab8 });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(keys: &str) -> String {
        let mut c = Calc::new(false);
        keys.split(' ').for_each(|k| c.press(k));
        c.shown
    }
    #[test]
    fn counts() {
        assert_eq!(run("1 2 + 3 × 4 ="), "60");
        assert_eq!(run("0 . 1 + 0 . 2 ="), "0.3");
        assert_eq!(run("8 − + 2 ="), "10");
        assert_eq!(run("5 ÷ 0 ="), "Error");
        assert_eq!(run("5 ÷ 0 = 7"), "7");
        assert_eq!(run("2 0 0 + 1 0 % ="), "220");
        assert_eq!(run("9 ⌫"), "0");
        assert_eq!(run("5 ± ="), "-5");
    }
}
