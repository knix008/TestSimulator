//! MyXWindows' own X programs. Each is an ordinary X client that draws its picture itself and sends it
//! with PutImage, so it shows that the server works without any other computer.
mod calc;
mod clock;
mod desk;
mod draw;
mod eyes;
mod input;
mod play;
pub mod terminal;
mod theme;
mod tools;
mod ui;
mod when;

pub use draw::Pix;
pub use theme::{set_theme, Palette};
pub use terminal::{local, Pipe, Shell};

/// Where the server is, and its key when it asks for one.
#[derive(Clone)]
pub struct Server {
    pub display: u16,
    pub cookie: Option<Vec<u8>>,
}

pub type Failed = Box<dyn std::error::Error + Send + Sync>;

fn spawn(name: &str, run: impl FnOnce() -> Result<(), Failed> + Send + 'static) -> std::io::Result<()> {
    // A program whose server goes away ends with an error: that is its normal end.
    std::thread::Builder::new().name(name.into()).spawn(move || drop(run())).map(drop)
}

/// The small programs, by the names the page uses.
pub const NAMES: [&str; 17] = [
    "paint", "notes", "calc", "clock", "calendar", "watch", "load", "colours", "letters", "info", "puzzle", "mines", "gears", "solids", "logo", "eyes", "input",
];

fn make(name: &str, korean: bool) -> Option<Box<dyn ui::App>> {
    Some(match name {
        "paint" => Box::new(desk::Paint::new(korean)),
        "notes" => Box::new(desk::Notes::new(korean)),
        "calendar" => Box::new(desk::Calendar::new(korean)),
        "watch" => Box::new(desk::Watch::new(korean)),
        "calc" => Box::new(calc::Calc::new(korean)),
        "clock" => Box::new(clock::Clock::new(korean)),
        "load" => Box::new(tools::Load::new(korean)),
        "colours" => Box::new(tools::Colours::new(korean)),
        "letters" => Box::new(tools::Letters::new(korean)),
        "info" => Box::new(tools::Info::new(korean)),
        "puzzle" => Box::new(play::Puzzle::new(korean)),
        "mines" => Box::new(play::Mines::new(korean)),
        "gears" => Box::new(play::Gears::new(korean)),
        "solids" => Box::new(play::Solid::new(korean)),
        "logo" => Box::new(play::Logo),
        "eyes" => Box::new(eyes::Eyes::new(korean)),
        "input" => Box::new(input::Input::new(korean)),
        _ => return None,
    })
}

/// Opens one of the small programs (`NAMES`); None when there is none of that name. An error is one of the
/// connection; afterwards the program lives on its own.
pub fn open(server: &Server, name: &str, korean: bool) -> Option<Result<(), Failed>> {
    let mut a = make(name, korean)?;
    let run = || {
        let u = ui::Ui::open(server, &a.look())?;
        spawn(&format!("x-{name}"), move || u.run(&mut *a))?;
        Ok(())
    };
    Some(run())
}

/// Opens a terminal window on `pipe` (a shell of this computer, or one at the end of an SSH connection).
pub fn open_terminal(server: &Server, pipe: Pipe, title: &str) -> Result<(), Failed> {
    let (mut t, reader) = terminal::Terminal::new(pipe, title);
    let u = ui::Ui::open(server, &ui::App::look(&t))?;
    let wake = u.waker();
    spawn("x-terminal-read", move || reader.run(wake))?;
    spawn("x-terminal", move || u.run(&mut t))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui::In;
    /// Every program draws itself in any size and in the colours it is given. With MYX_PICTURES (a folder)
    /// the pictures are kept to be looked at.
    #[test]
    fn every_program_draws_in_the_theme() {
        let dark = Palette { dark: true, bg: 0x15181e, surface: 0x1f232c, text: 0xe6e9ef, muted: 0x98a1b3, border: 0x343b49, accent: 0x6e9bff, accent_text: 0x0b1020, hover: 0x2c3342 };
        for name in NAMES {
            for (n, t) in [("light", Palette::default()), ("dark", dark)] {
                let mut a = make(name, true).unwrap();
                let (look, at) = (a.look(), || (70, 60));
                a.facts(&ui::Facts {
                    display: 0,
                    vendor: "MyXWindows".into(),
                    release: 1,
                    protocol: "X11.0".into(),
                    size: (1920, 1080),
                    depth: 24,
                    longest: 4 << 20,
                    extensions: ["RENDER", "RANDR", "GLX", "XKEYBOARD", "SHAPE", "Present"].map(String::from).to_vec(),
                });
                let mut seen = vec![];
                for (w, h) in [look.min, (1200, 160), (90, 900), look.size] {
                    let mut p = Pix::new(w as u32, h as u32);
                    p.t = t;
                    a.on(In::Resize, &mut p, &at);
                    a.on(In::Tick, &mut p, &at);
                    let kinds: std::collections::HashSet<&[u8]> = p.map.data().chunks(4).collect();
                    assert!(kinds.len() > 1, "{name} {n} {w}x{h} is empty");
                    assert!(p.map.data().chunks(4).all(|c| c[3] == 255), "{name} {n} {w}x{h} has holes");
                    seen = p.map.data().to_vec();
                    if let (Some(dir), true) = (std::env::var_os("MYX_PICTURES"), (w, h) == look.size) {
                        p.map.save_png(std::path::Path::new(&dir).join(format!("app-{name}-{n}.png"))).unwrap();
                    }
                }
                for size in [16u32, 20, 24, 32, 40, 48, 64, 96, 128, 256] {
                    let mut icon = Pix::new(size, size);
                    a.icon(&mut icon);
                    assert!(icon.map.data().chunks(4).filter(|c| c[3] > 0).count() as u32 > size * size / 10, "{name} has no icon of {size}");
                }
                // The paper of the paint program and the whites of the eyes stay white.
                if n == "dark" && !["paint", "eyes"].contains(&name) {
                    let light = seen.chunks(4).map(|c| c[0] as u64 + c[1] as u64 + c[2] as u64).sum::<u64>() / (seen.len() as u64 / 4 * 3);
                    assert!(light < 110, "{name} is bright ({light}) in a dark theme");
                }
            }
        }
        assert!(make("nothing", true).is_none());
    }
}
