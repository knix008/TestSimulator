//! Colours and letters, as the settings ask for them.

use crate::settings::Settings;
use crate::themes::{Theme, THEMES};
use egui::{Color32, FontData, FontDefinitions, FontFamily, Stroke};
use std::sync::{Arc, OnceLock};

pub const CUSTOM: &str = "custom";
/// Even a fully transparent window keeps this much of its ground, so that text stays readable.
const MIN_ALPHA: f32 = 0.25;

#[derive(Clone, PartialEq)]
pub struct Look {
  pub dark: bool,
  /// The ground of a window from top to bottom, as clear as the reader wants it.
  pub ground: [Color32; 2],
  /// The same, with nothing shining through: for menus and dialogs.
  pub solid: [Color32; 2],
  pub surface: Color32,
  pub strong: Color32,
  pub text: Color32,
  pub muted: Color32,
  pub accent: Color32,
  /// Text on the accent colour.
  pub ink: Color32,
  pub line: Color32,
  pub danger: Color32,
  /// Size of the letters in the file area.
  pub font: f32,
}

pub fn hex(text: &str) -> Color32 {
  let part = |at: usize| text.get(at..at + 2).and_then(|two| u8::from_str_radix(two, 16).ok()).unwrap_or(0);
  Color32::from_rgb(part(1), part(3), part(5))
}

pub fn fade(color: Color32, alpha: f32) -> Color32 {
  Color32::from_rgba_unmultiplied(color.r(), color.g(), color.b(), (alpha * 255.0).round() as u8)
}

fn mix(a: Color32, b: Color32, amount: f32) -> Color32 {
  let part = |i: usize| (a[i] as f32 + (b[i] as f32 - a[i] as f32) * amount).round() as u8;
  Color32::from_rgb(part(0), part(1), part(2))
}

pub fn theme(id: &str) -> &'static Theme {
  let find = |id: &str| THEMES.iter().find(|theme| theme.id == id);
  find(id).or_else(|| find("dark-ink")).unwrap_or(&THEMES[0])
}

pub fn alpha(transparency: u32) -> f32 {
  1.0 - transparency.min(100) as f32 / 100.0 * (1.0 - MIN_ALPHA)
}

impl Look {
  pub fn new(settings: &Settings) -> Look {
    let own = &settings.custom_theme;
    let (dark, bg, top, surface, text, muted, accent) = if settings.theme == CUSTOM {
      let (dark, bg, text) = (own.mode == "dark", hex(&own.bg), hex(&own.text));
      (dark, bg, mix(bg, Color32::WHITE, if dark { 0.06 } else { 0.5 }), mix(bg, text, 0.1), text, mix(text, bg, 0.35), hex(&own.accent))
    } else {
      let theme = theme(&settings.theme);
      (theme.dark, hex(theme.bg), hex(theme.top), hex(theme.surface), hex(theme.text), hex(theme.muted), hex(theme.accent))
    };
    let clear = alpha(settings.transparency);
    let white = |alpha: f32| fade(Color32::WHITE, alpha);
    let bright = 0.299 * accent.r() as f32 + 0.587 * accent.g() as f32 + 0.114 * accent.b() as f32;
    Look {
      dark,
      ground: [fade(top, (clear + 0.08).min(1.0)), fade(bg, clear)],
      solid: [top, bg],
      surface: if dark { white(0.09) } else { fade(surface, 0.72) },
      strong: if dark { white(0.16) } else { surface },
      text,
      muted,
      accent,
      ink: if bright / 255.0 > 0.64 { hex("#17202a") } else { Color32::WHITE },
      line: if dark { white(0.22) } else { fade(hex("#1d2a3a"), 0.18) },
      danger: hex(if dark { "#ff9b9b" } else { "#c4473a" }),
      font: settings.font_size as f32,
    }
  }

  /// For the few things egui draws by itself: text boxes, tooltips and the colour picker.
  pub fn dress(&self, ctx: &egui::Context) {
    ctx.set_theme(if self.dark { egui::Theme::Dark } else { egui::Theme::Light });
    ctx.all_styles_mut(|style| {
      style.animation_time = 0.0;
      style.interaction.tooltip_delay = 0.5;
      style.interaction.selectable_labels = false;
      style.text_styles.values_mut().for_each(|font| font.size = 12.0);
      let v = &mut style.visuals;
      v.override_text_color = Some(self.text);
      v.window_fill = self.solid[0];
      v.panel_fill = self.solid[1];
      v.window_stroke = Stroke::new(1.0, self.line);
      v.window_corner_radius = 8.into();
      v.menu_corner_radius = 8.into();
      v.popup_shadow = egui::Shadow::NONE;
      v.window_shadow = egui::Shadow::NONE;
      v.extreme_bg_color = self.solid[1];
      v.selection.bg_fill = fade(self.accent, 0.4);
      v.selection.stroke = Stroke::new(1.0, self.accent);
      v.text_cursor.stroke = Stroke::new(1.5, self.text);
      v.text_cursor.blink = false;
    });
  }
}

// ---------------------------------------------------------------------------------------
// Letters

/// The first of these that the system has, for each purpose: Latin, then Korean.
#[cfg(windows)]
const PLAIN: [&[&str]; 2] = [&["segoeui.ttf"], &["malgun.ttf"]];
#[cfg(windows)]
const BOLD: [&[&str]; 2] = [&["seguisb.ttf", "segoeuib.ttf"], &["malgunbd.ttf"]];
#[cfg(target_os = "macos")]
const PLAIN: [&[&str]; 2] = [&["/System/Library/Fonts/HelveticaNeue.ttc", "/System/Library/Fonts/Helvetica.ttc"], &["/System/Library/Fonts/AppleSDGothicNeo.ttc"]];
#[cfg(target_os = "macos")]
const BOLD: [&[&str]; 2] = [&["/System/Library/Fonts/Supplemental/Arial Bold.ttf"], &["/System/Library/Fonts/AppleSDGothicNeo.ttc"]];
#[cfg(target_os = "linux")]
const PLAIN: [&[&str]; 2] = [&["NotoSans-Regular.ttf", "DejaVuSans.ttf", "LiberationSans-Regular.ttf", "Ubuntu-R.ttf", "Ubuntu[wdth,wght].ttf", "Cantarell-VF.otf"], &["NotoSansCJK-Regular.ttc", "NotoSansKR-Regular.otf", "NanumGothic.ttf"]];
#[cfg(target_os = "linux")]
const BOLD: [&[&str]; 2] = [&["NotoSans-Bold.ttf", "DejaVuSans-Bold.ttf", "LiberationSans-Bold.ttf", "Ubuntu-B.ttf"], &["NotoSansCJK-Bold.ttc", "NotoSansKR-Bold.otf", "NanumGothicBold.ttf"]];

pub fn bold() -> FontFamily {
  FontFamily::Name("bold".into())
}

/// The system's own fonts. They are mapped, not read, so they take none of this program's
/// memory, and stay mapped while it runs because every window needs them.
pub fn fonts() -> FontDefinitions {
  static FONTS: OnceLock<FontDefinitions> = OnceLock::new();
  FONTS.get_or_init(find_fonts).clone()
}

fn find_fonts() -> FontDefinitions {
  let mut fonts = FontDefinitions::empty();
  let files = Files::new();
  for (family, lists) in [(FontFamily::Proportional, PLAIN), (bold(), BOLD)] {
    let mut names: Vec<String> = Vec::new();
    for list in lists {
      let Some((name, data)) = list.iter().find_map(|name| Some((*name, files.map(name)?))) else { continue };
      let korean = std::ptr::eq(list, lists[1]);
      let mut font = FontData::from_static(data);
      font.index = if name.contains("CJK") { 1 } else { 0 };
      let key = format!("{name}{}", if korean { "" } else { "*" });
      fonts.font_data.insert(key.clone(), Arc::new(font));
      names.push(key);
    }
    if names.is_empty() {
      // No bold letters on this system: plain ones.
      names = fonts.families.get(&FontFamily::Proportional).cloned().unwrap_or_default();
    }
    fonts.families.insert(family, names);
  }
  let plain = fonts.families.get(&FontFamily::Proportional).cloned().unwrap_or_default();
  fonts.families.insert(FontFamily::Monospace, plain);
  fonts
}

struct Files {
  #[cfg(target_os = "linux")]
  all: Vec<std::path::PathBuf>,
}

impl Files {
  #[cfg(not(target_os = "linux"))]
  fn new() -> Self {
    Files {}
  }

  #[cfg(target_os = "linux")]
  fn new() -> Self {
    let mut all = Vec::new();
    let mut folders = vec!["/usr/share/fonts".into(), "/usr/local/share/fonts".into()];
    folders.extend(dirs::font_dir());
    while let Some(folder) = folders.pop() {
      for item in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path: std::path::PathBuf = item.path();
        if path.is_dir() { folders.push(path) } else { all.push(path) }
      }
    }
    Files { all }
  }

  fn find(&self, name: &str) -> Option<std::path::PathBuf> {
    #[cfg(windows)]
    return Some(std::path::Path::new(&std::env::var_os("SystemRoot")?).join("Fonts").join(name));
    #[cfg(target_os = "macos")]
    return Some(name.into());
    #[cfg(target_os = "linux")]
    self.all.iter().find(|path| path.file_name().is_some_and(|own| own == name)).cloned()
  }

  fn map(&self, name: &str) -> Option<&'static [u8]> {
    let file = std::fs::File::open(self.find(name)?).ok()?;
    // SAFETY: the system's font files are not changed while programs use them.
    let map = unsafe { memmap2::Mmap::map(&file) }.ok()?;
    Some(Box::leak(Box::new(map)))
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;

  fn light(hex_text: &str) -> f64 {
    let color = hex(hex_text);
    let part = |i: usize| {
      let v = color[i] as f64 / 255.0;
      if v <= 0.03928 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
    };
    0.2126 * part(0) + 0.7152 * part(1) + 0.0722 * part(2)
  }

  fn contrast(a: &str, b: &str) -> f64 {
    let (a, b) = (light(a), light(b));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
  }

  #[test]
  fn text_is_readable_on_all_40_themes() {
    assert_eq!((THEMES.len(), THEMES.iter().filter(|t| t.dark).count()), (40, 20));
    let bad: Vec<_> = THEMES.iter().filter(|t| contrast(t.text, t.bg) < 7.0 || contrast(t.muted, t.bg) < 3.5).map(|t| t.id).collect();
    assert!(bad.is_empty(), "{bad:?}");
  }

  #[test]
  fn a_clear_window_keeps_a_quarter_of_its_ground() {
    let settings = Settings::default().with(&json!({ "theme": "custom", "transparency": 100, "customTheme": { "mode": "light", "bg": "#ffffff" } }));
    let look = Look::new(&settings);
    assert!(!look.dark && look.ground[1].a() == 64 && look.solid[1].a() == 255);
    assert_eq!(theme("no-such-theme").id, "dark-ink");
  }

  #[test]
  fn letters_are_found_on_this_system() {
    let fonts = fonts();
    assert!(!fonts.families[&FontFamily::Proportional].is_empty() && !fonts.families[&bold()].is_empty());
  }
}
