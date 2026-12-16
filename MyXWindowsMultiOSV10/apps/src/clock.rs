//! A clock: hands, and the date under them.
use crate::draw::{Face, Pix};
use crate::theme::mix;
use crate::ui::{App, In, Look, Out};
use crate::when::{date, local_now, weekday};
use std::time::Duration;

pub struct Clock {
    korean: bool,
    shown: u64,
}

impl Clock {
    pub fn new(korean: bool) -> Self {
        Clock { korean, shown: 0 }
    }
    fn face(&self, p: &mut Pix, cx: f32, cy: f32, r: f32, now: u64) {
        let t = p.t;
        p.oval(cx, cy, r, r, t.accent);
        p.oval(cx, cy, r * 0.94, r * 0.94, t.surface);
        let at = |turn: f32, d: f32| {
            let a = turn * std::f32::consts::TAU;
            (cx + a.sin() * r * d, cy - a.cos() * r * d)
        };
        if r > 30.0 {
            for i in 0..60 {
                let hour = i % 5 == 0;
                let f = i as f32 / 60.0;
                p.line(&[at(f, if hour { 0.80 } else { 0.86 }), at(f, 0.89)], r * if hour { 0.025 } else { 0.01 }, if hour { t.text } else { mix(t.surface, t.muted, 0.6) });
            }
            for i in 1..=12 {
                let (x, y) = at(i as f32 / 12.0, 0.67);
                let size = r * 0.17;
                p.centred(&i.to_string(), Face::Bold, size, x, y + size * 0.36, t.text);
            }
        }
        let (s, m, h) = ((now % 60) as f32 / 60.0, (now % 3600) as f32 / 3600.0, (now % 43200) as f32 / 43200.0);
        p.line(&[at(h, -0.1), at(h, 0.48)], r * 0.055, t.text);
        p.line(&[at(m, -0.12), at(m, 0.72)], r * 0.035, t.text);
        p.line(&[at(s, -0.16), at(s, 0.8)], r * 0.014, 0xe0342c);
        p.oval(cx, cy, r * 0.05, r * 0.05, 0xe0342c);
    }

    fn draw(&mut self, p: &mut Pix, now: u64) {
        let (w, h) = p.size();
        let t = p.t;
        p.clear(t.bg);
        let foot = (h * 0.14).clamp(20.0, 60.0);
        let r = (w.min(h - foot) / 2.0 - 8.0).max(10.0);
        self.face(p, w / 2.0, (h - foot) / 2.0 + 4.0, r, now);
        let day = (now / 86400) as i64;
        let (y, m, d) = date(day);
        let week = weekday(day);
        let text = if self.korean {
            format!("{y}년 {m}월 {d}일 ({})  {:02}:{:02}:{:02}", ["일", "월", "화", "수", "목", "금", "토"][week], now / 3600 % 24, now / 60 % 60, now % 60)
        } else {
            format!("{} {y}-{m:02}-{d:02}  {:02}:{:02}:{:02}", ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][week], now / 3600 % 24, now / 60 % 60, now % 60)
        };
        let mut size = foot * 0.5;
        let wide = p.width(&text, Face::Text, size);
        size *= ((w - 12.0) / wide).min(1.0);
        p.centred(&text, Face::Text, size.floor().max(6.0), w / 2.0, h - foot * 0.35, t.muted);
    }
}

impl App for Clock {
    fn look(&self) -> Look {
        Look { title: if self.korean { "시계" } else { "Clock" }.into(), class: "Clock", size: (260, 300), min: (120, 140), step: None, tick: Some(Duration::from_millis(200)) }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        let now = local_now();
        if !matches!(e, In::Resize) && now == self.shown {
            return Out::default();
        }
        self.shown = now;
        self.draw(pix, now);
        Out { all: true, ..Default::default() }
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        self.face(p, n / 2.0, n / 2.0, n / 2.0 - 0.5, 10 * 3600 + 9 * 60 + 36);
    }
}
