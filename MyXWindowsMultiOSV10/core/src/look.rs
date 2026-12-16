//! The colours of the theme, told to the programs the ways they ask for them: X resources (Xt, Motif, Tk,
//! terminals) when they start, XSETTINGS (GTK) also while they run; and to the host, for the title bars.
use crate::event::Ev;
use crate::host::{HostCmd, Look};
use crate::server::*;

/// RESOURCE_MANAGER.
const RESOURCES: u32 = 23;

#[derive(Default)]
pub struct Looks {
    now: Option<Look>,
    /// What we wrote last: when a program (xrdb) has written something else, that stays.
    ours: Vec<u8>,
    serial: u32,
}

/// `f` 0 is `a`, 1 is `b`.
fn mix(a: u32, b: u32, f: f32) -> u32 {
    [16, 8, 0].iter().fold(0, |c, s| {
        let (x, y) = ((a >> s & 255) as f32, (b >> s & 255) as f32);
        c | ((x + (y - x) * f).round() as u32) << s
    })
}

fn resources(l: &Look) -> String {
    let rows = [
        ("*background", l.surface),
        ("*foreground", l.text),
        ("*borderColor", l.border),
        ("*cursorColor", l.accent),
        ("*highlightColor", mix(l.surface, l.accent, 0.35)),
        ("*activeBackground", mix(l.surface, l.accent, 0.2)),
        ("*activeForeground", l.text),
        ("*selectBackground", mix(l.surface, l.accent, 0.35)),
        ("*selectForeground", l.text),
        ("*troughColor", l.bg),
        ("*insertBackground", l.text),
        ("*disabledForeground", mix(l.surface, l.text, 0.5)),
        // Hands and marks that are black or dark red by themselves.
        ("XClock*hourColor", l.text),
        ("XClock*minuteColor", l.text),
        ("XClock*secondColor", l.accent),
        ("XClock*majorColor", l.text),
        ("XClock*minorColor", mix(l.surface, l.text, 0.6)),
        // Eyes stay white, with a pupil to be seen on it.
        ("XEyes*center", 0xffffff),
        ("XEyes*foreground", 0x1d2433),
        ("XEyes*outline", mix(l.surface, l.text, if l.dark { 0.6 } else { 1.0 })),
        ("XEyes*background", l.bg),
        // A black frame around the display, thin above and thick beside it, looks cut off.
        ("XCalc*bevel.background", l.border),
        ("XCalc*bevel.screen.background", l.bg),
        ("XCalc*bevel.screen*background", l.bg),
    ];
    let colours: String = rows.iter().map(|(name, c)| format!("{name}:\t#{c:06x}\n")).collect();
    colours + "XCalc*bevel.vertDistance:\t4\nXCalc*bevel.screen.vertDistance:\t4\nXCalc*bevel.screen.horizDistance:\t4\n"
}

/// The XSETTINGS property with one setting: the name of GTK's theme.
fn settings(l: &Look, serial: u32) -> Vec<u8> {
    let (name, value): (&[u8], &[u8]) = (b"Net/ThemeName", if l.dark { b"Adwaita-dark" } else { b"Adwaita" });
    let pad = |b: &mut Vec<u8>| b.resize(b.len().div_ceil(4) * 4, 0);
    // Little-endian; serial; one setting, of the kind string.
    let mut b = vec![0, 0, 0, 0];
    b.extend(serial.to_le_bytes());
    b.extend(1u32.to_le_bytes());
    b.extend([1, 0]);
    b.extend((name.len() as u16).to_le_bytes());
    b.extend(name);
    pad(&mut b);
    b.extend(serial.to_le_bytes());
    b.extend((value.len() as u32).to_le_bytes());
    b.extend(value);
    pad(&mut b);
    b
}

impl Server {
    /// New colours; None: every program keeps its own.
    pub fn set_look(&mut self, l: Option<Look>) {
        if l == self.looks.now {
            return;
        }
        self.looks.now = l.clone();
        self.host.send(HostCmd::Look(l.clone()));
        // A whole desktop has colours and settings of its own.
        if self.rooted {
            return;
        }
        self.write_resources();
        let (sel, prop) = (self.atom("_XSETTINGS_S0"), self.atom("_XSETTINGS_SETTINGS"));
        let owner = self.selections.get(&sel).map(|s| s.0);
        self.looks.serial += 1;
        match l {
            // A settings program that runs here keeps its place.
            _ if owner.is_some_and(|o| o != CHECK) => {}
            Some(l) => {
                let data = settings(&l, self.looks.serial);
                self.set_property(CHECK, Property { name: prop, typ: prop, format: 8, data });
                if owner.is_none() {
                    self.own(sel);
                    let (manager, now) = (self.atom("MANAGER"), self.now());
                    let mut e = Ev::new(33, 32).u32(ROOT).u32(manager);
                    for v in [now, sel, CHECK, 0, 0] {
                        e = e.u32(v);
                    }
                    self.deliver(ROOT, crate::event::STRUCTURE, &e);
                }
            }
            None if owner.is_some() => {
                let now = self.now();
                self.selections.remove(&sel);
                self.selection_changed(sel, 0, 0, now);
                self.wins.get_mut(&CHECK).unwrap().props.retain(|p| p.name != prop);
                self.property_event(CHECK, prop, true);
            }
            None => {}
        }
    }

    /// Settings that programs read when they start: letters as large as everywhere on this computer, and
    /// the colours.
    pub fn write_resources(&mut self) {
        let there = self.wins[&ROOT].props.iter().find(|p| p.name == RESOURCES).map(|p| &p.data[..]);
        if there.is_some_and(|d| d != self.looks.ours) {
            return;
        }
        let dpi = self.screen.dpi;
        let mut text = format!("Xft.dpi:\t{dpi}\nXft.antialias:\t1\nXft.hinting:\t1\nXft.hintstyle:\thintslight\nXft.rgba:\tnone\nXcursor.size:\t{}\n", 24 * dpi / 96);
        if let Some(l) = &self.looks.now {
            text += &resources(l);
        }
        self.looks.ours = text.into_bytes();
        let data = self.looks.ours.clone();
        self.set_property(ROOT, Property { name: RESOURCES, typ: crate::manager::STRING, format: 8, data });
    }
}
