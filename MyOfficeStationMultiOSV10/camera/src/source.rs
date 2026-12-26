//! Where pictures come from: a webcam (the first one, unless another is chosen), or, only when asked
//! for, a moving test pattern. The webcam runs only while somebody looks, so its light tells the truth.
use image::{ImageBuffer, Rgb, RgbImage};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

const IDLE: Duration = Duration::from_secs(10);
/// A webcam needs a moment to find the right exposure; its first pictures are black. In a dark room they stay so: no longer than this.
const WAKING: Duration = Duration::from_millis(2500);
pub const SIZE: (u32, u32) = (640, 480);
pub const TEST: &str = "test";
/// "file:" and the path of a JPEG: that picture again and again, for tests.
const FILE: &str = "file:";

#[derive(Default)]
struct State { picture: Option<Arc<Vec<u8>>>, number: u64, wanted: Option<Instant>, running: bool, stopped: bool, error: String, size: Option<(u32, u32)> }

pub struct Source { which: String, wish: (u32, u32), state: Mutex<State>, news: Condvar }

/// The webcams of this computer: (index, name).
pub fn webcams() -> Vec<(String, String)> {
    nokhwa::query(nokhwa::utils::ApiBackend::Auto).unwrap_or_default().into_iter().map(|c| (c.index().as_string(), c.human_name())).collect()
}

/// Which webcam is meant: "" the first one, a name as `webcams` tells it, or its index.
fn pick(which: &str, all: &[(String, String)]) -> Result<String, String> {
    let first = all.first().ok_or("no-webcam")?;
    if which.is_empty() { return Ok(first.0.clone()) }
    all.iter().find(|c| c.1 == which).or_else(|| all.iter().find(|c| c.0 == which)).map(|c| c.0.clone()).ok_or("webcam-gone".into())
}
/// The size to send: at most as wide as wished, the same shape, in the steps of 8 that RTP knows.
fn fit(from: (u32, u32), wish: (u32, u32)) -> (u32, u32) {
    let scale = (f64::from(wish.0) / f64::from(from.0)).min(1.0);
    let step = |v: u32| (((f64::from(v) * scale) as u32).min(2040) / 8 * 8).max(8);
    (step(from.0), step(from.1))
}

/// Nearly black, judged by every 97th point.
fn dark(p: &RgbImage) -> bool {
    let (sum, n) = p.pixels().step_by(97).fold((0u64, 0u64), |(s, n), c| (s + c.0.iter().map(|v| u64::from(*v)).sum::<u64>(), n + 3));
    sum < n * 40
}

/// 4:2:0: what RTP can carry.
pub fn jpeg(picture: &RgbImage) -> Vec<u8> {
    let mut out = vec![];
    let mut e = jpeg_encoder::Encoder::new(&mut out, 75);
    e.set_sampling_factor(jpeg_encoder::SamplingFactor::F_2_2);
    e.encode(picture, picture.width() as u16, picture.height() as u16, jpeg_encoder::ColorType::Rgb).expect("a picture becomes a JPEG");
    out
}

/// The room of the test picture: a wall in a soft light and a floor of tiles that runs into the depth.
fn room(size: (u32, u32)) -> RgbImage {
    let (w, h) = (size.0 as f32, size.1 as f32);
    let edge = h * 0.6;
    ImageBuffer::from_fn(size.0, size.1, |x, y| {
        let (x, y) = (x as f32, y as f32);
        let away = ((x - w * 0.3) / w).powi(2) + ((y - h * 0.15) / h).powi(2);
        let (c, light) = if y < edge {
            // Panels with a dark joint and a bright edge beside it; darker where the wall meets the floor.
            let p = (x / w * 6.0).fract() * w / 6.0;
            let joint = if p < 2.0 { 0.72 } else if p < 4.0 { 1.12 } else { 1.0 };
            ([70.0, 142.0, 196.0], joint * (1.25 - 1.1 * away) * (1.0 - 0.35 * (y / edge).powi(12)))
        } else {
            let depth = h * 0.5 / (y - edge + h * 0.06);
            let tile = ((depth * 2.2).floor() + ((x - w / 2.0) / h * depth * 2.2).floor()).rem_euclid(2.0);
            (if tile < 1.0 { [222.0, 230.0, 238.0] } else { [150.0, 172.0, 194.0] }, (0.55 + 0.6 * (y - edge) / (h - edge)).min(1.05) * (1.1 - 0.4 * away))
        };
        Rgb(c.map(|v: f32| (v * light).clamp(0.0, 255.0) as u8))
    })
}
/// A ball that jumps through the room: lit from the upper left, its shadow on the floor.
fn ball(p: &mut RgbImage, n: u64) {
    let t = n as f32 / 12.0;
    let (w, h) = (p.width() as f32, p.height() as f32);
    let r = h * 0.15;
    let up = (t * 1.9).sin().abs();
    let (x0, floor) = (w / 2.0 + (t * 0.6).sin() * w * 0.32, h * 0.86);
    let y0 = floor - r - up * h * 0.38;
    // Higher up, the shadow is wider, softer and further to the right.
    let (sx, sy, sr) = (x0 + r * (0.25 + up * 0.9), floor, r * (1.0 + up * 0.5));
    let turn = t * 1.4;
    for (x, y, c) in p.enumerate_pixels_mut() {
        let (x, y) = (x as f32, y as f32);
        let (nx, ny) = ((x - x0) / r, (y - y0) / r);
        let d = nx * nx + ny * ny;
        let shadow = 1.0 - ((x - sx) / sr).powi(2) - ((y - sy) / (sr * 0.3)).powi(2);
        if shadow > 0.0 && d >= 1.0 { let k = 1.0 - (shadow * (1.6 - up)).min(1.0) * (0.55 - 0.25 * up); c.0 = c.0.map(|v| (f32::from(v) * k) as u8) }
        if d >= 1.03 { continue }
        let nz = (1.0 - d).max(0.0).sqrt();
        let stripe = ((nx.atan2(nz) + turn) * 3.0 / std::f32::consts::PI).floor().rem_euclid(2.0) < 1.0 && ny > -0.93;
        let base: [f32; 3] = if stripe { [255.0, 150.0, 40.0] } else { [250.0, 244.0, 232.0] };
        let lit = (-0.48 * nx - 0.66 * ny + 0.58 * nz).max(0.0);
        let shine = (-0.27 * nx - 0.37 * ny + 0.89 * nz).max(0.0).powi(60) * 200.0;
        let k = 0.26 + 0.86 * lit + 0.12 * ny.max(0.0);
        // The rim fades into the picture.
        let cover = ((1.03 - d) / 0.06).min(1.0);
        for (v, b) in c.0.iter_mut().zip(base) { *v = (f32::from(*v) * (1.0 - cover) + (b * k + shine).min(255.0) * cover) as u8 }
    }
}

impl Source {
    /// `which`: "" the first webcam, its name or index, or "test". `wish`: how large, at most.
    pub fn new(which: &str, wish: (u32, u32)) -> Arc<Source> { Arc::new(Source { which: which.into(), wish, state: Mutex::default(), news: Condvar::new() }) }
    fn lock(&self) -> std::sync::MutexGuard<'_, State> { self.state.lock().unwrap_or_else(|e| e.into_inner()) }
    pub fn active(&self) -> bool { self.lock().running }
    /// The size of the pictures; before the first one, the size wished for.
    pub fn size(&self) -> (u32, u32) { self.lock().size.unwrap_or(self.wish) }
    /// Why there was no picture last time; empty: all is well.
    pub fn error(&self) -> String { self.lock().error.clone() }
    /// For good: the webcam is free for others when this returns.
    pub fn stop(&self) {
        let mut s = self.lock();
        s.stopped = true;
        self.news.notify_all();
        let _ = self.news.wait_timeout_while(s, Duration::from_secs(5), |s| s.running);
    }

    /// A picture other than number `after` (0: the newest one); numbers begin again with a new source. Starts the webcam when it rests.
    pub fn next(self: &Arc<Self>, after: u64) -> Result<(u64, Arc<Vec<u8>>), String> {
        let mut s = self.lock();
        if s.stopped { return Err("stopped".into()) }
        s.wanted = Some(Instant::now());
        if !s.running {
            s.running = true;
            s.picture = None;
            s.error.clear();
            let me = self.clone();
            std::thread::spawn(move || {
                let r = me.run();
                let mut s = me.lock();
                s.running = false;
                s.picture = None;
                s.error = r.err().unwrap_or_default();
                me.news.notify_all();
            });
        }
        let (s, _) = self.news.wait_timeout_while(s, Duration::from_secs(12), |s| s.running && !s.stopped && (s.picture.is_none() || s.number == after)).unwrap_or_else(|e| e.into_inner());
        match &s.picture { Some(p) if s.number != after => Ok((s.number, p.clone())), _ => Err(if s.error.is_empty() { "no picture".into() } else { s.error.clone() }) }
    }
    fn put(&self, p: &RgbImage) -> bool {
        let size = (p.width(), p.height());
        let j = Arc::new(jpeg(p));
        let mut s = self.lock();
        s.picture = Some(j);
        s.number += 1;
        s.size = Some(size);
        self.news.notify_all();
        !s.stopped && s.wanted.is_some_and(|w| w.elapsed() < IDLE)
    }
    fn run(&self) -> Result<(), String> {
        if self.which == TEST {
            let room = room(self.wish);
            for n in 0.. { let mut p = room.clone(); ball(&mut p, n); if !self.put(&p) { break } std::thread::sleep(Duration::from_millis(80)); }
            return Ok(());
        }
        if let Some(path) = self.which.strip_prefix(FILE) {
            while self.put(&image::open(path).map_err(|e| e.to_string())?.into_rgb8()) { std::thread::sleep(Duration::from_millis(80)) }
            return Ok(());
        }
        use nokhwa::pixel_format::RgbFormat;
        use nokhwa::utils::{CameraIndex, RequestedFormat, RequestedFormatType, Resolution};
        let e = |e: nokhwa::NokhwaError| format!("webcam: {e}");
        let index = pick(&self.which, &webcams())?;
        let index = index.parse().map(CameraIndex::Index).unwrap_or(CameraIndex::String(index));
        let how = RequestedFormat::new::<RgbFormat>(RequestedFormatType::HighestResolution(Resolution::new(self.wish.0, self.wish.1)));
        let mut c = nokhwa::Camera::new(index.clone(), how).or_else(|_| nokhwa::Camera::new(index, RequestedFormat::new::<RgbFormat>(RequestedFormatType::AbsoluteHighestFrameRate))).map_err(e)?;
        c.open_stream().map_err(e)?;
        let start = Instant::now();
        let mut awake = false;
        loop {
            let f = c.frame().map_err(e)?.decode_image::<RgbFormat>().map_err(e)?;
            awake = awake || !dark(&f) || start.elapsed() > WAKING;
            if !awake { if self.lock().stopped { break } continue }
            let to = fit(f.dimensions(), self.wish);
            let f = if to == f.dimensions() { f } else { image::imageops::thumbnail(&f, to.0, to.1) };
            if !self.put(&f) { break }
        }
        c.stop_stream().map_err(e)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_webcam_unless_another_is_chosen() {
        let all = [("0", "Built in"), ("1", "On the desk")].map(|(i, n)| (i.to_string(), n.to_string()));
        assert_eq!(pick("", &all).unwrap(), "0");
        assert_eq!(pick("On the desk", &all).unwrap(), "1");
        assert_eq!(pick("1", &all).unwrap(), "1");
        // No test picture in place of a webcam that is not there.
        assert_eq!(pick("Unplugged", &all).unwrap_err(), "webcam-gone");
        assert_eq!(pick("", &[]).unwrap_err(), "no-webcam");
    }

    #[test]
    fn pictures_keep_their_shape() {
        assert_eq!(fit((1920, 1080), (640, 480)), (640, 360));
        assert_eq!(fit((640, 480), (1280, 720)), (640, 480));
        assert_eq!(fit((4096, 2160), (4096, 2160)), (2040, 2040.min(2160 / 8 * 8)));
    }

    #[test]
    fn black_is_told_from_a_picture() {
        assert!(dark(&RgbImage::from_pixel(64, 48, Rgb([9, 9, 9]))) && !dark(&room(SIZE)));
    }

    #[test]
    fn stopped_is_stopped() {
        let s = Source::new(TEST, SIZE);
        s.next(0).unwrap();
        assert_eq!((s.active(), s.size()), (true, SIZE));
        // A number of an earlier source does not keep anybody waiting.
        let t = Instant::now();
        s.next(900).unwrap();
        assert!(t.elapsed() < Duration::from_secs(2));
        s.stop();
        assert!(!s.active() && s.next(0).is_err() && !s.active());
    }
}
