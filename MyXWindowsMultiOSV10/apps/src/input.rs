//! Input test: draws with the pointer and names every key, button and text that arrives.
use crate::draw::{Face, Pix};
use crate::theme::mix;
use crate::ui::{App, In, Look, Out};

const FOOT: f32 = 132.0;

pub struct Input {
    korean: bool,
    lines: Vec<Vec<(f32, f32)>>,
    said: Vec<String>,
    typed: String,
    at: (i16, i16),
}

impl Input {
    pub fn new(korean: bool) -> Self {
        Input { korean, lines: vec![], said: vec![], typed: String::new(), at: (0, 0) }
    }
    fn say(&mut self, s: String) {
        self.said.push(s);
        if self.said.len() > 4 {
            self.said.remove(0);
        }
    }
    fn draw(&self, p: &mut Pix) {
        let (w, h) = p.size();
        let t = p.t;
        let grid = mix(t.surface, t.border, 0.5);
        p.clear(t.surface);
        for i in 0..(w / 20.0) as i32 + 1 {
            p.rect(i as f32 * 20.0, 0.0, 1.0, h, grid);
        }
        for i in 0..(h / 20.0) as i32 + 1 {
            p.rect(0.0, i as f32 * 20.0, w, 1.0, grid);
        }
        let colours = [t.accent, 0xe0342c, 0x1e9e58, 0xf07a2a, 0x8a3fe0];
        for (i, l) in self.lines.iter().enumerate() {
            p.line(l, 4.0, colours[i % colours.len()]);
        }
        if self.lines.is_empty() {
            let hint = if self.korean { "마우스로 그려 보고, 글자를 입력해 보세요" } else { "Draw with the mouse, and type something" };
            p.centred(hint, Face::Text, 17.0, w / 2.0, (h - FOOT) / 2.0, t.muted);
        }
        let y = h - FOOT;
        p.rect(0.0, y, w, FOOT, t.bg);
        let (typed, pointer) = if self.korean { ("입력한 글자", "포인터") } else { ("Typed", "Pointer") };
        p.text(&format!("{pointer}: {}, {}", self.at.0, self.at.1), Face::Text, 13.0, 12.0, y + 20.0, t.muted);
        let mut tail = self.typed.clone();
        while !tail.is_empty() && p.width(&tail, Face::Bold, 16.0) > w - 130.0 {
            tail.remove(0);
        }
        p.text(&format!("{typed}:"), Face::Text, 13.0, 12.0, y + 44.0, t.muted);
        p.text(&tail, Face::Bold, 16.0, 106.0, y + 44.0, t.text);
        for (i, s) in self.said.iter().enumerate() {
            p.text(s, Face::Mono, 13.0, 12.0, y + 68.0 + i as f32 * 18.0, t.text);
        }
    }
}

impl App for Input {
    fn look(&self) -> Look {
        Look { title: if self.korean { "입력 시험" } else { "Input test" }.into(), class: "Input test", size: (520, 420), min: (320, 260), step: None, tick: None }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        match e {
            In::Key { sym, ch, mods } => {
                let name: String = [(mods.ctrl, "Ctrl+"), (mods.alt, "Alt+"), (mods.shift, "Shift+")].iter().filter(|m| m.0).map(|m| m.1).collect();
                self.say(format!("key    {name}{} (0x{sym:x})", ch.filter(|c| !c.is_control()).map_or("·".into(), |c| c.to_string())));
                match ch {
                    Some(c) if !mods.ctrl => self.typed.push(c),
                    _ if sym == 0xff08 => drop(self.typed.pop()),
                    _ if sym == 0xff1b => {
                        self.typed.clear();
                        self.lines.clear();
                    }
                    _ => {}
                }
            }
            In::Button { n, x, y, down, .. } => {
                if (4..=7).contains(&n) && !down {
                    return Out::default();
                }
                self.at = (x, y);
                let name = ["", "left", "middle", "right", "wheel up", "wheel down", "wheel left", "wheel right"].get(n as usize).copied().unwrap_or("other");
                self.say(format!("button {name} {}", if down { "pressed" } else { "released" }));
                if n == 1 && down {
                    self.lines.push(vec![(x as f32, y as f32)]);
                }
            }
            In::Move { x, y, held } => {
                self.at = (x, y);
                if let (true, Some(l)) = (held, self.lines.last_mut()) {
                    l.push((x as f32, y as f32));
                }
            }
            In::Focus(on) => self.say(format!("keyboard {}", if on { "given" } else { "taken" })),
            In::Resize => {}
            _ => return Out::default(),
        }
        self.draw(pix);
        Out { all: true, ..Default::default() }
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.round(0.0, n * 0.16, n, n * 0.68, n * 0.12, 0x3b6cf0);
        for r in 0..2 {
            for c in 0..4 {
                p.round(n * (0.1 + c as f32 * 0.21), n * (0.27 + r as f32 * 0.18), n * 0.15, n * 0.12, n * 0.02, 0xffffff);
            }
        }
        p.round(n * 0.26, n * 0.64, n * 0.48, n * 0.1, n * 0.02, 0xffffff);
    }
}
