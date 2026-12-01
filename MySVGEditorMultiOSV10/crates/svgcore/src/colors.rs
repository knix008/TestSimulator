//! Colours: CSS colour text ↔ { r, g, b, a } (0–255, alpha 0–1), hex, HSL, mixing, luminance and
//! the palette swatches. The page calls these through the WebAssembly core (src/editor/colors.js).
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Rgba {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    #[serde(default = "one")]
    pub a: f64,
}

fn one() -> f64 {
    1.0
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Hsl {
    pub h: f64,
    pub s: f64,
    pub l: f64,
}

const NAMED: &[(&str, &str)] = &[
    ("aliceblue", "f0f8ff"), ("antiquewhite", "faebd7"), ("aqua", "00ffff"), ("aquamarine", "7fffd4"), ("azure", "f0ffff"), ("beige", "f5f5dc"), ("bisque", "ffe4c4"), ("black", "000000"), ("blanchedalmond", "ffebcd"), ("blue", "0000ff"), ("blueviolet", "8a2be2"), ("brown", "a52a2a"), ("burlywood", "deb887"), ("cadetblue", "5f9ea0"), ("chartreuse", "7fff00"), ("chocolate", "d2691e"), ("coral", "ff7f50"), ("cornflowerblue", "6495ed"), ("cornsilk", "fff8dc"), ("crimson", "dc143c"), ("cyan", "00ffff"), ("darkblue", "00008b"), ("darkcyan", "008b8b"), ("darkgoldenrod", "b8860b"), ("darkgray", "a9a9a9"), ("darkgreen", "006400"), ("darkgrey", "a9a9a9"), ("darkkhaki", "bdb76b"), ("darkmagenta", "8b008b"), ("darkolivegreen", "556b2f"), ("darkorange", "ff8c00"), ("darkorchid", "9932cc"), ("darkred", "8b0000"), ("darksalmon", "e9967a"), ("darkseagreen", "8fbc8f"), ("darkslateblue", "483d8b"), ("darkslategray", "2f4f4f"), ("darkslategrey", "2f4f4f"), ("darkturquoise", "00ced1"), ("darkviolet", "9400d3"), ("deeppink", "ff1493"), ("deepskyblue", "00bfff"), ("dimgray", "696969"), ("dimgrey", "696969"), ("dodgerblue", "1e90ff"), ("firebrick", "b22222"), ("floralwhite", "fffaf0"), ("forestgreen", "228b22"), ("fuchsia", "ff00ff"), ("gainsboro", "dcdcdc"), ("ghostwhite", "f8f8ff"), ("gold", "ffd700"), ("goldenrod", "daa520"), ("gray", "808080"), ("green", "008000"), ("greenyellow", "adff2f"), ("grey", "808080"), ("honeydew", "f0fff0"), ("hotpink", "ff69b4"), ("indianred", "cd5c5c"), ("indigo", "4b0082"), ("ivory", "fffff0"), ("khaki", "f0e68c"), ("lavender", "e6e6fa"), ("lavenderblush", "fff0f5"), ("lawngreen", "7cfc00"), ("lemonchiffon", "fffacd"), ("lightblue", "add8e6"), ("lightcoral", "f08080"), ("lightcyan", "e0ffff"), ("lightgoldenrodyellow", "fafad2"), ("lightgray", "d3d3d3"), ("lightgreen", "90ee90"), ("lightgrey", "d3d3d3"), ("lightpink", "ffb6c1"), ("lightsalmon", "ffa07a"), ("lightseagreen", "20b2aa"), ("lightskyblue", "87cefa"), ("lightslategray", "778899"), ("lightslategrey", "778899"), ("lightsteelblue", "b0c4de"), ("lightyellow", "ffffe0"), ("lime", "00ff00"), ("limegreen", "32cd32"), ("linen", "faf0e6"), ("magenta", "ff00ff"), ("maroon", "800000"), ("mediumaquamarine", "66cdaa"), ("mediumblue", "0000cd"), ("mediumorchid", "ba55d3"), ("mediumpurple", "9370db"), ("mediumseagreen", "3cb371"), ("mediumslateblue", "7b68ee"), ("mediumspringgreen", "00fa9a"), ("mediumturquoise", "48d1cc"), ("mediumvioletred", "c71585"), ("midnightblue", "191970"), ("mintcream", "f5fffa"), ("mistyrose", "ffe4e1"), ("moccasin", "ffe4b5"), ("navajowhite", "ffdead"), ("navy", "000080"), ("oldlace", "fdf5e6"), ("olive", "808000"), ("olivedrab", "6b8e23"), ("orange", "ffa500"), ("orangered", "ff4500"), ("orchid", "da70d6"), ("palegoldenrod", "eee8aa"), ("palegreen", "98fb98"), ("paleturquoise", "afeeee"), ("palevioletred", "db7093"), ("papayawhip", "ffefd5"), ("peachpuff", "ffdab9"), ("peru", "cd853f"), ("pink", "ffc0cb"), ("plum", "dda0dd"), ("powderblue", "b0e0e6"), ("purple", "800080"), ("rebeccapurple", "663399"), ("red", "ff0000"), ("rosybrown", "bc8f8f"), ("royalblue", "4169e1"), ("saddlebrown", "8b4513"), ("salmon", "fa8072"), ("sandybrown", "f4a460"), ("seagreen", "2e8b57"), ("seashell", "fff5ee"), ("sienna", "a0522d"), ("silver", "c0c0c0"), ("skyblue", "87ceeb"), ("slateblue", "6a5acd"), ("slategray", "708090"), ("slategrey", "708090"), ("snow", "fffafa"), ("springgreen", "00ff7f"), ("steelblue", "4682b4"), ("tan", "d2b48c"), ("teal", "008080"), ("thistle", "d8bfd8"), ("tomato", "ff6347"), ("turquoise", "40e0d0"), ("violet", "ee82ee"), ("wheat", "f5deb3"), ("white", "ffffff"), ("whitesmoke", "f5f5f5"), ("yellow", "ffff00"), ("yellowgreen", "9acd32"),
];

/// Math.round: halves up.
fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

fn clamp255(v: f64) -> f64 {
    js_round(v).clamp(0.0, 255.0)
}

fn clamp01(v: f64) -> f64 {
    v.clamp(0.0, 1.0)
}

/// parseFloat: the longest number at the start of the text (after spaces); NaN when there is none.
pub fn parse_float(text: &str) -> f64 {
    let s = text.trim_start();
    let b = s.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let digits_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i < b.len() && b[i] == b'.' {
        i += 1;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
    }
    if i == digits_start || (i == digits_start + 1 && b[digits_start] == b'.') {
        return f64::NAN;
    }
    let mut end = i;
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let exp_start = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > exp_start {
            end = j;
        }
    }
    s[..end].parse().unwrap_or(f64::NAN)
}

fn hex_byte(s: &str) -> f64 {
    u8::from_str_radix(s, 16).map(f64::from).unwrap_or(0.0)
}

/// A CSS colour as { r, g, b, a }, or None ('none', 'url(#…)', gibberish).
pub fn parse_color(text: &str) -> Option<Rgba> {
    let s = text.trim().to_lowercase();
    if s.is_empty() || s == "none" || s.starts_with("url(") {
        return None;
    }
    if s == "transparent" {
        return Some(Rgba { r: 0.0, g: 0.0, b: 0.0, a: 0.0 });
    }
    let hex = if let Some(h) = s.strip_prefix('#') { Some(h.to_string()) } else { NAMED.iter().find(|(n, _)| *n == s).map(|(_, h)| h.to_string()) };
    if let Some(hex) = hex {
        if hex.is_empty() || !hex.bytes().all(|c| c.is_ascii_hexdigit()) {
            return None;
        }
        return match hex.len() {
            3 | 4 => {
                let d: Vec<String> = hex.chars().map(|c| format!("{c}{c}")).collect();
                let a = if d.len() == 4 { hex_byte(&d[3]) / 255.0 } else { 1.0 };
                Some(Rgba { r: hex_byte(&d[0]), g: hex_byte(&d[1]), b: hex_byte(&d[2]), a })
            }
            6 | 8 => {
                let a = if hex.len() == 8 { hex_byte(&hex[6..8]) / 255.0 } else { 1.0 };
                Some(Rgba { r: hex_byte(&hex[0..2]), g: hex_byte(&hex[2..4]), b: hex_byte(&hex[4..6]), a })
            }
            _ => None,
        };
    }
    let open = s.find('(')?;
    if !s.ends_with(')') {
        return None;
    }
    let name = &s[..open];
    if !matches!(name, "rgb" | "rgba" | "hsl" | "hsla") {
        return None;
    }
    let inner = &s[open + 1..s.len() - 1];
    if inner.contains(')') {
        return None;
    }
    let parts: Vec<&str> = inner.split(|c: char| c.is_whitespace() || c == ',' || c == '/').filter(|p| !p.is_empty()).collect();
    if parts.len() < 3 {
        return None;
    }
    let alpha = match parts.get(3) {
        None => 1.0,
        Some(p) if p.ends_with('%') => parse_float(p) / 100.0,
        Some(p) => parse_float(p),
    };
    if name.starts_with("rgb") {
        let ch = |p: &str| if p.ends_with('%') { parse_float(p) * 255.0 / 100.0 } else { parse_float(p) };
        let (r, g, b) = (ch(parts[0]), ch(parts[1]), ch(parts[2]));
        if [r, g, b, alpha].iter().any(|v| !v.is_finite()) {
            return None;
        }
        return Some(Rgba { r: clamp255(r), g: clamp255(g), b: clamp255(b), a: clamp01(alpha) });
    }
    let h = parse_float(parts[0]);
    let sat = parse_float(parts[1]) / 100.0;
    let l = parse_float(parts[2]) / 100.0;
    if [h, sat, l, alpha].iter().any(|v| !v.is_finite()) {
        return None;
    }
    let c = hsl_to_rgb(h, sat, l);
    Some(Rgba { a: clamp01(alpha), ..c })
}

fn hex2(v: f64) -> String {
    format!("{:02x}", clamp255(v) as u8)
}

/// #rrggbb (the alpha is dropped: SVG keeps it in fill-opacity / stroke-opacity).
pub fn to_hex(c: &Rgba) -> String {
    format!("#{}{}{}", hex2(c.r), hex2(c.g), hex2(c.b))
}

/// #rrggbb, or #rrggbbaa when the colour is see-through.
pub fn to_hex_a(c: &Rgba) -> String {
    if c.a < 1.0 {
        format!("{}{}", to_hex(c), hex2(c.a * 255.0))
    } else {
        to_hex(c)
    }
}

/// Any CSS colour as #rrggbb (None when it is not a colour).
pub fn normalize_hex(text: &str) -> Option<String> {
    parse_color(text).map(|c| to_hex(&c))
}

pub fn rgb_to_hsl(c: &Rgba) -> Hsl {
    let (r, g, b) = (c.r / 255.0, c.g / 255.0, c.b / 255.0);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    if max == min {
        return Hsl { h: 0.0, s: 0.0, l };
    }
    let d = max - min;
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if max == r {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    Hsl { h: h * 60.0, s, l }
}

pub fn hsl_to_rgb(h: f64, s: f64, l: f64) -> Rgba {
    let hh = ((h % 360.0) + 360.0) % 360.0 / 360.0;
    if s == 0.0 {
        let v = clamp255(l * 255.0);
        return Rgba { r: v, g: v, b: v, a: 1.0 };
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let ch = |t: f64| {
        let mut x = t;
        if x < 0.0 {
            x += 1.0;
        }
        if x > 1.0 {
            x -= 1.0;
        }
        if x < 1.0 / 6.0 {
            p + (q - p) * 6.0 * x
        } else if x < 0.5 {
            q
        } else if x < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - x) * 6.0
        } else {
            p
        }
    };
    Rgba { r: clamp255(ch(hh + 1.0 / 3.0) * 255.0), g: clamp255(ch(hh) * 255.0), b: clamp255(ch(hh - 1.0 / 3.0) * 255.0), a: 1.0 }
}

/// a → b by t (0..1).
pub fn mix(a: &Rgba, b: &Rgba, t: f64) -> Rgba {
    Rgba { r: clamp255(a.r + (b.r - a.r) * t), g: clamp255(a.g + (b.g - a.g) * t), b: clamp255(a.b + (b.b - a.b) * t), a: a.a + (b.a - a.a) * t }
}

/// Relative luminance (WCAG): picks black or white text on a swatch.
pub fn luminance(c: &Rgba) -> f64 {
    let ch = |v: f64| {
        let x = v / 255.0;
        if x <= 0.03928 {
            x / 12.92
        } else {
            ((x + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b)
}

/// Browns, beige and metals: they fill the palette's last row (with the "none" swatch it is 65
/// squares, five rows of 13).
const EARTH: [&str; 6] = ["#4e342e", "#795548", "#a1887f", "#d7ccc8", "#ffd700", "#cd7f32"];

/// The palette bar: greys, hues in three shades, then browns and metals.
pub fn palette() -> Vec<String> {
    let mut list: Vec<String> = ["#000000", "#1f1f1f", "#3d3d3d", "#5c5c5c", "#7a7a7a", "#999999", "#b8b8b8", "#d6d6d6", "#f0f0f0", "#ffffff"].iter().map(|s| s.to_string()).collect();
    let hues = [0.0, 15.0, 30.0, 45.0, 60.0, 90.0, 120.0, 150.0, 175.0, 195.0, 210.0, 230.0, 255.0, 275.0, 300.0, 330.0];
    for l in [0.35, 0.5, 0.7] {
        for h in hues {
            list.push(to_hex(&hsl_to_rgb(h, if l == 0.5 { 0.85 } else { 0.7 }, l)));
        }
    }
    list.extend(EARTH.iter().map(|s| s.to_string()));
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_every_css_form() {
        assert_eq!(parse_color("#f80"), Some(Rgba { r: 255.0, g: 136.0, b: 0.0, a: 1.0 }));
        assert_eq!(normalize_hex("rebeccapurple").as_deref(), Some("#663399"));
        assert_eq!(parse_color("rgba(10, 20, 30, 0.5)").map(|c| c.a), Some(0.5));
        assert_eq!(parse_color("rgb(100% 0% 0% / 50%)"), Some(Rgba { r: 255.0, g: 0.0, b: 0.0, a: 0.5 }));
        assert_eq!(normalize_hex("hsl(120, 100%, 25%)").as_deref(), Some("#008000"));
        assert_eq!(parse_color("transparent").map(|c| c.a), Some(0.0));
        assert_eq!(parse_color("#12345678").map(|c| to_hex_a(&c)).as_deref(), Some("#12345678"));
        for bad in ["none", "url(#g)", "", "#ggg", "#12345", "rgb(1,2)", "foo(1,2,3)", "rgb(a,b,c)"] {
            assert_eq!(parse_color(bad), None, "{bad}");
        }
    }

    #[test]
    fn hsl_round_trip_and_palette() {
        let c = Rgba { r: 51.0, g: 102.0, b: 204.0, a: 1.0 };
        let h = rgb_to_hsl(&c);
        assert_eq!(hsl_to_rgb(h.h, h.s, h.l), c);
        let p = palette();
        assert_eq!(p.len(), 64);
        assert_eq!(p.iter().collect::<std::collections::HashSet<_>>().len(), 64, "no colour twice");
        assert_eq!(p[0], "#000000");
        assert!(p.iter().all(|s| s.len() == 7));
        assert!(luminance(&Rgba { r: 255.0, g: 255.0, b: 255.0, a: 1.0 }) > 0.99);
        assert_eq!(mix(&Rgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 }, &Rgba { r: 255.0, g: 255.0, b: 255.0, a: 1.0 }, 0.5).r, 128.0);
        assert!(parse_float("12.5%").eq(&12.5) && parse_float("x").is_nan() && parse_float(".5") == 0.5);
    }
}
