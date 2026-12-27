//! Stands at the door: looks at one picture after the other, tells who is there, and registers
//! people. The terminal (crate `terminal`) then decides whether they may enter.
use crate::alive::{Alive, Now};
use crate::{alike, together, Engine, Eyes, Face, Print};
use image::RgbImage;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use terminal::device::Device;

/// Pictures that must agree before a door opens.
const AGREE: u32 = 3;
/// Good pictures without a match before somebody counts as unknown.
const STRANGE: u32 = 8;
/// Good pictures that make a registration.
const LOOKS: usize = 8;
/// After this long without a face the next one is a new visit.
const GONE: Duration = Duration::from_millis(1200);
/// How much better the best match must be than the next person.
const LEAD: f32 = 0.05;
/// The pictures are searched for codes this often; the same code counts again after `AGAIN`.
const CODES: Duration = Duration::from_millis(350);
const AGAIN: Duration = Duration::from_secs(5);
pub const NOT_ALIVE: u32 = terminal::words::own::NOT_ALIVE as u32;

/// What to tell somebody whose picture is not good enough, or nothing.
pub fn wrong(p: &RgbImage, f: &Face, share: f32) -> Option<&'static str> {
    let w = p.width() as f32;
    let [x, y, fw, fh] = f.place;
    if fw < w * share { return Some("closer") }
    if fw > w * 0.62 { return Some("back") }
    if x < 0.0 || y < 0.0 || x + fw > w || y + fh > p.height() as f32 { return Some("middle") }
    let [a, b, nose, ..] = f.points;
    // The nose lies between the eyes, and the eyes are level.
    let (left, right) = (nose.0 - a.0, b.0 - nose.0);
    let eyes = (b.0 - a.0).max(1.0);
    if left < eyes * 0.24 || right < eyes * 0.24 { return Some("straight") }
    if ((b.1 - a.1) / eyes).abs() > 0.35 { return Some("upright") }
    let (mut sum, mut n) = (0u64, 0u64);
    for j in 0..12 { for i in 0..12 {
        let q = p.get_pixel((x + fw * (i as f32 + 0.5) / 12.0) as u32, (y + fh * (j as f32 + 0.5) / 12.0) as u32).0;
        sum += q.iter().map(|v| u64::from(*v)).sum::<u64>();
        n += 3;
    } }
    match sum / n.max(1) { 0..=44 => Some("dark"), 226.. => Some("bright"), _ => None }
}

/// Who it is: the best match above `level`, clearly ahead of everybody else.
pub fn who<'a>(print: &[f32], all: impl Iterator<Item = (&'a String, &'a Vec<f32>)>, level: f32) -> (Option<String>, f32) {
    let (mut best, mut first, mut second) = (None, -1.0f32, -1.0f32);
    for (pin, p) in all {
        let s = alike(print, p);
        if s > first { second = first; first = s; best = Some(pin) } else if s > second { second = s }
    }
    (best.filter(|_| first >= level && first - second >= LEAD).cloned(), first.max(0.0))
}

#[derive(PartialEq, Debug)]
pub enum Visit { Somebody(String), Stranger }

/// Turns single pictures into visits: one answer for each person who comes.
#[derive(Default)]
pub struct Watch { last: Option<Instant>, pin: String, same: u32, strange: u32, told: Option<Visit> }
impl Watch {
    /// `seen`: None no usable face; Some(None) a face nobody knows; Some(Some(pin)).
    pub fn feed(&mut self, seen: Option<Option<&str>>, now: Instant) -> Option<Visit> {
        if self.last.is_some_and(|t| now - t > GONE) { *self = Watch::default() }
        let seen = seen?;
        self.last = Some(now);
        match seen {
            Some(pin) => {
                self.strange = 0;
                if pin == self.pin { self.same += 1 } else { self.pin = pin.into(); self.same = 1 }
                if self.same < AGREE || self.told == Some(Visit::Somebody(pin.into())) { return None }
                self.told = Some(Visit::Somebody(pin.into()));
                Some(Visit::Somebody(pin.into()))
            }
            None => {
                self.same = 0;
                self.pin.clear();
                self.strange += 1;
                // Somebody just let in may look away for a moment: that is no stranger.
                if self.strange < STRANGE || self.told.is_some() { return None }
                self.told = Some(Visit::Stranger);
                Some(Visit::Stranger)
            }
        }
    }
}

struct Registering { pin: String, name: String, until: Instant, prints: Vec<Print>, best: Option<(f32, Vec<u8>)> }

pub type Next = Box<dyn Fn(u64) -> Result<(u64, Arc<Vec<u8>>), String> + Send>;
pub type Tell = Arc<dyn Fn(&str, Value) + Send + Sync>;

/// What makes the reader careful: how alike a face must be, and whether it asks for a turn of the head.
#[derive(Clone, Copy)]
pub struct Care { pub level: f32, pub alive: bool }

pub struct Reader { eyes: Arc<dyn Eyes>, device: Arc<Device>, care: Care, asking: Mutex<Option<(String, f32, Alive)>>, registering: Mutex<Option<Registering>>, stop: AtomicBool, tell: Tell }

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

/// The numbers of the one face in a JPEG, for photos that the server sends.
pub fn of_photo(engine: &Engine, jpeg: &[u8]) -> Option<Print> {
    let p = open_picture(jpeg)?;
    let faces = engine.faces(&p).ok()?;
    engine.print(&p, faces.first()?).ok()
}
/// A JPEG, unless it is unreasonably large.
pub fn open_picture(jpeg: &[u8]) -> Option<RgbImage> {
    let mut r = image::ImageReader::with_format(std::io::Cursor::new(jpeg), image::ImageFormat::Jpeg);
    let mut most = image::Limits::default();
    most.max_image_width = Some(8000);
    most.max_image_height = Some(8000);
    most.max_alloc = Some(256 << 20);
    r.limits(most);
    Some(r.decode().ok()?.into_rgb8())
}

impl Reader {
    /// `next`: the next picture after a number, as JPEG. `tell`: news for the window: "look" for
    /// every picture, "visit" for everybody who came, "registered" for the end of a registration.
    pub fn start(eyes: Arc<dyn Eyes>, device: Arc<Device>, care: Care, next: Next, tell: Tell) -> Arc<Reader> {
        let r = Arc::new(Reader { eyes, device, care, asking: Mutex::default(), registering: Mutex::default(), stop: AtomicBool::new(false), tell });
        let me = r.clone();
        std::thread::spawn(move || {
            let (mut n, mut watch, mut pass, mut searched) = (0, Watch::default(), None, Instant::now());
            while !me.stop.load(Ordering::SeqCst) {
                let j = match next(n) {
                    Ok((m, j)) => { n = m; j }
                    Err(_) => { n = 0; me.expired(); std::thread::sleep(Duration::from_millis(700)); continue }
                };
                if let Some(p) = open_picture(&j) {
                    if searched.elapsed() >= CODES && lock(&me.registering).is_none() { searched = Instant::now(); me.pass(&p, &mut pass) }
                    me.look(&p, &mut watch)
                }
                me.expired();
            }
        });
        r
    }
    pub fn stop(&self) { self.stop.store(true, Ordering::SeqCst) }

    /// Begins to register the face before the camera; the end is told as "registered".
    pub fn register(&self, pin: &str, name: &str, wait: Duration) {
        *lock(&self.asking) = None;
        *lock(&self.registering) = Some(Registering { pin: pin.into(), name: name.into(), until: Instant::now() + wait, prints: vec![], best: None });
    }
    pub fn cancel(&self) { *lock(&self.registering) = None }
    fn expired(&self) {
        let mut r = lock(&self.registering);
        if r.as_ref().is_some_and(|x| Instant::now() > x.until) {
            let pin = r.take().map(|x| x.pin);
            drop(r);
            (self.tell)("registered", json!({ "error": "face-time", "pin": pin }));
        }
    }

    fn look(&self, p: &RgbImage, watch: &mut Watch) {
        let faces = self.eyes.faces(p).unwrap_or_default();
        let (w, h) = (p.width() as f32, p.height() as f32);
        let mut news = json!({ "faces": faces.len(), "width": p.width(), "height": p.height() });
        let Some(f) = faces.first() else {
            watch.feed(None, Instant::now());
            self.challenge(p, None, &mut news);
            if let Some(r) = lock(&self.registering).as_ref() { news["step"] = json!(r.prints.len() as f32 / LOOKS as f32); }
            return (self.tell)("look", news);
        };
        news["place"] = json!([f.place[0] / w, f.place[1] / h, f.place[2] / w, f.place[3] / h]);
        news["points"] = json!(f.points.map(|q| [q.0 / w, q.1 / h]));
        if self.challenge(p, Some(f), &mut news) { return (self.tell)("look", news) }
        let registering = lock(&self.registering).is_some();
        let why = if registering && faces.len() > 1 { Some("one") } else { wrong(p, f, if registering { 0.17 } else { 0.12 }) };
        news["hint"] = json!(why);
        let print = if why.is_none() { self.eyes.print(p, f).ok() } else { None };
        if registering {
            let end = print.and_then(|x| self.learn(p, f, x));
            news["step"] = json!(lock(&self.registering).as_ref().map_or(1.0, |r| r.prints.len() as f32 / LOOKS as f32));
            (self.tell)("look", news);
            if let Some(v) = end { *watch = Watch::default(); (self.tell)("registered", v) }
            return;
        }
        let known = print.map(|x| who(&x, self.device.memory().faces.iter(), self.care.level));
        if let Some((pin, score)) = &known { news["score"] = json!(score); news["pin"] = json!(pin); }
        (self.tell)("look", news);
        if let Some(v) = watch.feed(known.as_ref().map(|k| k.0.as_deref()), Instant::now()) {
            let pin = if let Visit::Somebody(p) = &v { p.clone() } else { "0".into() };
            let score = known.map_or(0.0, |k| k.1);
            let event = self.device.decide(&pin, 1);
            // Who may not enter anyway is told so at once.
            if self.care.alive && event == 0 { *lock(&self.asking) = Some((pin, score, Alive::begin(Alive::sides(), f, Instant::now()))); return }
            self.visit(&pin, score, event);
        }
    }
    /// Somebody came. Told at once: the way to the server may take a moment.
    fn visit(&self, pin: &str, score: f32, event: u32) {
        let name = self.device.memory().users.get(pin).and_then(|u| u.get("name")).cloned();
        // A server with rules of its own has the last word: nobody is welcomed before it spoke.
        if event == 0 && self.device.asks() {
            let (device, tell, pin) = (self.device.clone(), self.tell.clone(), pin.to_string());
            std::thread::spawn(move || {
                let event = device.seen(&pin, 1, "15");
                tell("visit", json!({ "event": event, "pin": pin, "name": name, "score": score, "at": terminal::local_time() }))
            });
            return;
        }
        (self.tell)("visit", json!({ "event": event, "pin": pin, "name": name, "score": score, "at": terminal::local_time() }));
        let (device, pin) = (self.device.clone(), pin.to_string());
        std::thread::spawn(move || if event == NOT_ALIVE { device.refused(&pin, 1, "15", event) } else { device.seen(&pin, 1, "15"); });
    }
    /// A pass held before the camera. The same one counts again only after a while.
    fn pass(&self, p: &RgbImage, last: &mut Option<(String, Instant)>) {
        let Some(text) = code(p) else { return };
        if last.as_ref().is_some_and(|(t, at)| *t == text && at.elapsed() < AGAIN) { return }
        *last = Some((text.clone(), Instant::now()));
        let (device, tell) = (self.device.clone(), self.tell.clone());
        std::thread::spawn(move || {
            let (event, pin) = device.qr(&text, 1, 0);
            let name = device.memory().users.get(&pin).and_then(|u| u.get("name")).cloned();
            tell("visit", json!({ "event": event, "pin": if pin.is_empty() { "0" } else { &pin }, "name": name, "score": 0, "way": "qr", "at": terminal::local_time() }))
        });
    }
    /// While somebody is asked to turn their head, every picture goes here.
    fn challenge(&self, p: &RgbImage, f: Option<&Face>, news: &mut Value) -> bool {
        let mut at = lock(&self.asking);
        let Some((pin, score, alive)) = at.as_mut() else { return false };
        let kept = self.device.memory().faces.get(pin.as_str()).cloned().unwrap_or_default();
        let seen = f.map(|f| (f, self.eyes.print(p, f).map_or(0.0, |x| alike(&x, &kept))));
        let now = alive.feed(seen, Instant::now());
        if let Now::Asks(side) = now { news["ask"] = json!(side.map_or("ahead", |s| s.name())); return true }
        let (pin, score) = (pin.clone(), *score);
        *at = None;
        drop(at);
        // The rights are asked again: they may have changed meanwhile.
        self.visit(&pin, score, if now == Now::Alive { self.device.decide(&pin, 1) } else { NOT_ALIVE });
        true
    }

    /// One more good picture; the result when it was the last one needed.
    fn learn(&self, p: &RgbImage, f: &Face, print: Print) -> Option<Value> {
        let mut at = lock(&self.registering);
        let r = at.as_mut()?;
        // Somebody else stepped in: from the start.
        if r.prints.first().is_some_and(|x| alike(x, &print) < 0.5) { r.prints.clear(); r.best = None; }
        if r.best.as_ref().is_none_or(|b| f.score > b.0) { r.best = Some((f.score, portrait(p, f))) }
        r.prints.push(print);
        if r.prints.len() < LOOKS { return None }
        let r = at.take()?;
        drop(at);
        let print = together(&r.prints);
        let other = { let m = self.device.memory(); let k = who(&print, m.faces.iter().filter(|x| *x.0 != r.pin), self.care.level).0; k.map(|k| m.users.get(&k).and_then(|u| u.get("name")).cloned().unwrap_or(k)) };
        if let Some(name) = other { return Some(json!({ "error": "face-known", "name": name, "pin": r.pin })) }
        self.device.register(&r.pin, &r.name, print, &r.best.map(|b| b.1).unwrap_or_default());
        Some(json!({ "pin": r.pin, "name": r.name }))
    }
}

/// The text of a QR code in the picture.
pub fn code(p: &RgbImage) -> Option<String> {
    let mut g = rqrr::PreparedImage::prepare_from_greyscale(p.width() as usize, p.height() as usize, |x, y| { let q = p.get_pixel(x as u32, y as u32).0; ((u32::from(q[0]) * 77 + u32::from(q[1]) * 150 + u32::from(q[2]) * 29) >> 8) as u8 });
    g.detect_grids().iter().find_map(|g| g.decode().ok()).map(|d| d.1).filter(|t| !t.is_empty())
}

/// Head and shoulders, as the server and other terminals want a photo.
fn portrait(p: &RgbImage, f: &Face) -> Vec<u8> {
    let [x, y, w, h] = f.place;
    let side = (w.max(h) * 1.9).min(p.width() as f32).min(p.height() as f32);
    let left = (x + w / 2.0 - side / 2.0).clamp(0.0, p.width() as f32 - side);
    let top = (y + h * 0.48 - side / 2.0).clamp(0.0, p.height() as f32 - side);
    let mut c = image::imageops::crop_imm(p, left as u32, top as u32, side as u32, side as u32).to_image();
    if side > 480.0 { c = image::imageops::thumbnail(&c, 480, 480) }
    let mut out = vec![];
    let _ = jpeg_encoder::Encoder::new(&mut out, 88).encode(&c, c.width() as u16, c.height() as u16, jpeg_encoder::ColorType::Rgb);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_answer_for_each_visit() {
        let (mut w, t) = (Watch::default(), Instant::now());
        let at = |ms: u64| t + Duration::from_millis(ms);
        assert!((0..2).all(|i| w.feed(Some(Some("7")), at(i * 100)).is_none()));
        assert_eq!(w.feed(Some(Some("7")), at(300)), Some(Visit::Somebody("7".into())));
        // They stay, look away, stay: no second visit, and no stranger.
        for i in 4..20 { assert_eq!(w.feed(Some(if i % 5 == 0 { Some("7") } else { None }), at(i * 100)), None) }
        assert_eq!(w.feed(None, at(2100)), None);
        // Somebody else comes right behind.
        assert_eq!((22..25).filter_map(|i| w.feed(Some(Some("8")), at(i * 100))).collect::<Vec<_>>(), [Visit::Somebody("8".into())]);
        // Gone, and back later.
        assert_eq!((60..63).filter_map(|i| w.feed(Some(Some("8")), at(i * 100))).count(), 1);
    }

    #[test]
    fn a_stranger_is_told_once() {
        let (mut w, t) = (Watch::default(), Instant::now());
        let all: Vec<_> = (0..40).filter_map(|i| w.feed(Some(None), t + Duration::from_millis(i * 100))).collect();
        assert_eq!(all, [Visit::Stranger]);
        // One picture that looks like somebody opens nothing.
        let mut w = Watch::default();
        assert!((0..10).all(|i| w.feed(Some(if i % 2 == 0 { Some("7") } else { None }), t + Duration::from_millis(i * 100)).is_none()));
    }

    /// Eyes that see what the test says: how far the head is turned, and who it is.
    struct Play(Mutex<(f32, f32)>);
    impl Eyes for Play {
        fn faces(&self, _: &RgbImage) -> Result<Vec<Face>, String> { Ok(vec![crate::alive::tests::face(lock(&self.0).0, 0.0, 1.0)]) }
        fn print(&self, _: &RgbImage, _: &Face) -> Result<Print, String> { let a = lock(&self.0).1; Ok(vec![a, (1.0 - a * a).sqrt()]) }
    }
    #[test]
    fn a_turn_of_the_head_opens() {
        let grey = { let mut o = vec![]; jpeg_encoder::Encoder::new(&mut o, 80).encode(&vec![128u8; 640 * 480 * 3], 640, 480, jpeg_encoder::ColorType::Rgb).unwrap(); Arc::new(o) };
        let device = Device::new("T", "Face", None, 1, terminal::device::Keep::default());
        device.register("7", "Seven", vec![1.0, 0.0], &grey);
        let play = Arc::new(Play(Mutex::new((0.0, 1.0))));
        let (told, asked) = (Arc::new(Mutex::new(vec![])), Arc::new(Mutex::new(String::new())));
        let (t, a) = (told.clone(), asked.clone());
        let r = Reader::start(play.clone(), device.clone(), Care { level: 0.45, alive: true }, Box::new(move |n| { std::thread::sleep(Duration::from_millis(15)); Ok((n + 1, grey.clone())) }),
            Arc::new(move |k, v| if k == "visit" { lock(&t).push(v["event"].as_u64().unwrap()) } else { *lock(&a) = v["ask"].as_str().unwrap_or("").into() }));
        let end = Instant::now() + Duration::from_secs(10);
        // Does as it is told, like somebody who reads the screen.
        while lock(&told).is_empty() && Instant::now() < end {
            lock(&play.0).0 = match lock(&asked).as_str() { "left" => 0.24, "right" => -0.24, _ => 0.0 };
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(*lock(&told), [0]);
        r.stop();
    }

    #[test]
    fn a_code_is_read_from_a_picture() {
        let text = format!("MOS1.1001.1790000000.{}", "0123456789abcdef".repeat(2));
        let q = qrcodegen::QrCode::encode_text(&text, qrcodegen::QrCodeEcc::Medium).unwrap();
        let p = RgbImage::from_fn(640, 480, |x, y| { let on = q.get_module((x as i32 - 180) / 6, (y as i32 - 120) / 6) && x >= 180 && y >= 120; image::Rgb(if on { [20; 3] } else { [215; 3] }) });
        assert_eq!(code(&p), Some(text));
        assert_eq!(code(&RgbImage::from_pixel(640, 480, image::Rgb([90; 3]))), None);
    }

    #[test]
    fn close_calls_open_nothing() {
        let all = std::collections::BTreeMap::from([("1".to_string(), vec![1.0f32, 0.0]), ("2".to_string(), vec![0.99, 0.141])]);
        assert_eq!(who(&[1.0, 0.0], all.iter(), 0.45).0, None, "twins");
        assert_eq!(who(&[1.0, 0.0], all.iter().take(1), 0.45).0.as_deref(), Some("1"));
        assert_eq!(who(&[0.3, 0.954], all.iter().take(1), 0.45).0, None);
        assert_eq!(who(&[1.0, 0.0], [].into_iter(), 0.45).0, None);
    }
}
