//! Is it a person or a photo of one? The terminal asks for turns of the head, to a side nobody can
//! know before. On a photo the nose stays between the eyes however it is held: tilting it squeezes
//! both sides alike. A film of the person, a mask, or a screen that answers in time can still pass;
//! against those a camera that sees depth or infrared is needed.
use crate::Face;
use std::time::{Duration, Instant};

/// How far the nose moves for a turn, and how near the middle is straight; in widths between the eyes.
const TURNED: f32 = 0.2;
const STRAIGHT: f32 = 0.1;
/// Pictures of a turn that must agree.
const AGREE: u32 = 2;
/// A turned head looks less like the straight one, but strangers reach about 0.3.
const SAME: f32 = 0.33;
const TURNS: usize = 2;
const WAIT: Duration = Duration::from_secs(12);
/// Longer than this without the face, and somebody may have changed places.
const BLINK: Duration = Duration::from_millis(500);

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Side { Left, Right }
impl Side { pub fn name(self) -> &'static str { if self == Side::Left { "left" } else { "right" } } }

/// Where the nose is between the eyes, along the line from eye to eye: 0 the middle; more than 0 when
/// the head is turned to its own left, which is the right of the picture.
pub fn turn(f: &Face) -> f32 {
    let [a, b, nose, ..] = f.points;
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let long = (dx * dx + dy * dy).max(1.0);
    ((nose.0 - a.0) * dx + (nose.1 - a.1) * dy) / long - 0.5
}

#[derive(PartialEq, Debug)]
pub enum Now { /** Asks for this turn; None: straight again first. */ Asks(Option<Side>), Alive, Failed }

pub struct Alive { sides: Vec<Side>, done: usize, back: bool, agree: u32, begun: Instant, last: Instant, place: [f32; 4] }

impl Alive {
    pub fn begin(sides: Vec<Side>, f: &Face, now: Instant) -> Alive { Alive { sides, done: 0, back: false, agree: 0, begun: now, last: now, place: f.place } }
    /// Sides as chance has it.
    pub fn sides() -> Vec<Side> { net::random::<TURNS>().iter().map(|b| if b & 1 == 0 { Side::Left } else { Side::Right }).collect() }
    pub fn asks(&self) -> Now { Now::Asks(if self.back { None } else { self.sides.get(self.done).copied() }) }

    /// One picture more. `alike`: how much the face looks like the person who was recognized.
    pub fn feed(&mut self, seen: Option<(&Face, f32)>, now: Instant) -> Now {
        if now - self.begun > WAIT || now - self.last > BLINK { return Now::Failed }
        let Some((f, alike)) = seen else { return self.asks() };
        // Another face at another place is another person.
        let middle = |p: &[f32; 4]| (p[0] + p[2] / 2.0, p[1] + p[3] / 2.0);
        let (a, b) = (middle(&self.place), middle(&f.place));
        if (a.0 - b.0).abs().max((a.1 - b.1).abs()) > self.place[2] * 0.6 { return Now::Failed }
        (self.last, self.place) = (now, f.place);
        let t = turn(f);
        if self.back {
            if t.abs() > STRAIGHT { return self.asks() }
            if alike < SAME { self.agree = 0; return self.asks() }
            self.agree += 1;
            if self.agree >= AGREE { (self.back, self.agree) = (false, 0); if self.done == self.sides.len() { return Now::Alive } }
            return self.asks();
        }
        let right_way = match self.sides[self.done] { Side::Left => t > TURNED, Side::Right => t < -TURNED };
        // The other side: a film that runs, or a misunderstanding. Either way not this time.
        if !right_way && t.abs() > TURNED * 1.4 { self.agree = 0; return if self.done > 0 || now - self.begun > Duration::from_secs(5) { Now::Failed } else { self.asks() } }
        if right_way && alike >= SAME { self.agree += 1 } else { self.agree = 0 }
        if self.agree >= AGREE { (self.done, self.back, self.agree) = (self.done + 1, true, 0) }
        self.asks()
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    /// A face whose nose is that far from the middle, tilted in the picture, squeezed as a photo that is turned.
    pub fn face(t: f32, tilt: f32, squeeze: f32) -> Face {
        let p = |x: f32, y: f32| { let x = x * squeeze; (320.0 + x * tilt.cos() - y * tilt.sin(), 240.0 + x * tilt.sin() + y * tilt.cos()) };
        Face { score: 0.9, place: [240.0, 160.0, 160.0, 180.0], points: [p(-35.0, -20.0), p(35.0, -20.0), p(t * 70.0, 5.0), p(-28.0, 35.0), p(28.0, 35.0)] }
    }
    fn run(sides: &[Side], turns: &[(f32, f32)]) -> Now {
        let t = Instant::now();
        let mut a = Alive::begin(sides.to_vec(), &face(0.0, 0.0, 1.0), t);
        let mut last = a.asks();
        for (i, (yaw, alike)) in turns.iter().enumerate() { last = a.feed(Some((&face(*yaw, 0.0, 1.0), *alike)), t + Duration::from_millis(100 * (i as u64 + 1))); if !matches!(last, Now::Asks(_)) { break } }
        last
    }
    const GOOD: [(f32, f32); 8] = [(0.3, 0.5), (0.3, 0.5), (0.0, 0.7), (0.0, 0.7), (-0.3, 0.5), (-0.3, 0.5), (0.0, 0.7), (0.0, 0.7)];
    use Side::{Left, Right};

    #[test]
    fn turns_as_asked_are_alive() {
        assert_eq!(run(&[Left, Right], &GOOD), Now::Alive);
        assert_eq!(run(&[Left, Right], &GOOD[..7]), Now::Asks(None));
        assert_eq!(run(&[Left, Right], &GOOD[..2]), Now::Asks(None), "first straight again");
        assert_eq!(run(&[Left, Right], &GOOD[..4]), Now::Asks(Some(Right)));
    }
    #[test]
    fn a_photo_cannot_turn() {
        for tilt in [-0.5f32, 0.0, 0.4] { for squeeze in [1.0f32, 0.7, 0.4] { assert!(turn(&face(0.0, tilt, squeeze)).abs() < 0.02, "{tilt} {squeeze}") } }
        assert!((turn(&face(0.3, 0.4, 1.0)) - 0.3).abs() < 0.02);
        let t = Instant::now();
        let mut a = Alive::begin(vec![Left], &face(0.0, 0.0, 1.0), t);
        let all: Vec<Now> = (1..140).map(|i| a.feed(Some((&face(0.0, (i as f32 / 9.0).sin() * 0.5, 0.7), 0.8)), t + Duration::from_millis(100 * i))).collect();
        assert!(all.contains(&Now::Failed) && !all.contains(&Now::Alive));
    }
    #[test]
    fn tricks_fail() {
        assert_ne!(run(&[Right, Right], &GOOD), Now::Alive, "a film that turns the other way");
        assert_eq!(run(&[Left, Left], &GOOD), Now::Failed);
        assert_ne!(run(&[Left, Right], &GOOD.map(|g| (g.0, if g.0 == 0.0 { 0.7 } else { 0.2 }))), Now::Alive, "somebody else turns behind the photo");
        assert_ne!(run(&[Left, Right], &GOOD.map(|g| (g.0, if g.0 == 0.0 { 0.2 } else { 0.7 }))), Now::Alive, "somebody else is there afterwards");
        let t = Instant::now();
        let at = |ms| t + Duration::from_millis(ms);
        let mut a = Alive::begin(vec![Left], &face(0.0, 0.0, 1.0), t);
        assert_eq!(a.feed(None, at(300)), Now::Asks(Some(Left)));
        assert_eq!(a.feed(Some((&face(0.3, 0.0, 1.0), 0.8)), at(700)), Now::Failed, "gone in between");
        let mut a = Alive::begin(vec![Left], &face(0.0, 0.0, 1.0), t);
        let mut f = face(0.3, 0.0, 1.0);
        f.place[0] += 200.0;
        assert_eq!(a.feed(Some((&f, 0.8)), at(100)), Now::Failed, "elsewhere");
    }
}
