//! Text written into a PDF in scripts that join their letters or run from right to left.
mod common;
use base64::Engine as _;
use common::*;
use serde_json::{json, Value};

/// A font file of this computer with Arabic and Hebrew, added as the browser adds one; None: there is none.
fn font() -> Option<String> {
    let files = ["C:/Windows/Fonts/arial.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"];
    let data = files.iter().find_map(|f| std::fs::read(f).ok())?;
    let faces = call("pdf.fontAdd", json!({ "data": base64::engine::general_purpose::STANDARD.encode(data), "text": "سש" }));
    faces["faces"][0].as_str().map(String::from)
}

fn shot(id: u32, name: &str) -> Img {
    let png = call("pdf.render", json!({ "id": id, "page": 0, "scale": 2 }));
    // (To look at: SHOTS=folder.)
    if let Ok(dir) = std::env::var("SHOTS") {
        std::fs::write(format!("{dir}/{name}.png"), unb64(&png["png"])).unwrap();
    }
    decode_png(&png)
}
fn read(id: u32) -> Value {
    call("pdf.text", json!({ "id": id, "page": 0 }))
}
fn all(items: &Value) -> Vec<&str> {
    items["items"].as_array().unwrap().iter().map(|i| i["str"].as_str().unwrap()).collect()
}

const ARABIC: &str = "السلام عليكم";
const MIXED: &str = "שלום world 123 עולם";
const MARKS: &str = "مُحَمَّد";

#[test]
fn a_text_box_is_written_from_the_right_and_read_back() {
    let Some(face) = font() else { return eprintln!("no font with Arabic here: skipped") };
    let (id, _) = open(&sample(1, false));
    let run = |t: &str| json!([{ "text": t, "font": face, "size": 24, "color": "#000000" }]);
    edit(
        id,
        json!([
            { "op": "setText", "page": 0, "rect": [100, 300, 300], "runs": run(ARABIC) },
            { "op": "setText", "page": 0, "rect": [100, 360, 300], "runs": run(MIXED) },
            { "op": "setText", "page": 0, "rect": [100, 420, 300], "runs": run(MARKS) },
            { "op": "setText", "page": 0, "rect": [100, 480, 300], "align": "left", "runs": [
                { "text": "שלום ", "font": face, "size": 24, "color": "#ff0000" }, { "text": "עולם", "font": face, "size": 24, "color": "#0000ff", "underline": true } ] },
        ]),
    );
    let img = shot(id, "textbox");
    let items = read(id);
    let got = all(&items).join("\n");
    for t in [ARABIC, MIXED, MARKS, "שלום עולם"] {
        assert!(got.contains(t), "{t} is not in: {got}");
    }
    // It stands at the right end of the box, and the second word of two stands to the left of the first.
    let a = item_rect(find_item(&items, ARABIC).unwrap());
    assert!((a[0] + a[2] - 400.0).abs() < 3.0, "{a:?}");
    let near = |p: [u8; 4], r: u8, b: u8| p[0].abs_diff(r) < 90 && p[2].abs_diff(b) < 90 && p[1] < 90;
    let mid = |r: u8, b: u8| {
        let xs: Vec<usize> = (200..800).filter(|x| (960..1030).any(|y| near(img.px(*x, y), r, b))).collect();
        xs.iter().sum::<usize>() as f64 / xs.len().max(1) as f64
    };
    assert!(mid(0, 255) + 40.0 < mid(255, 0), "blue {} red {}", mid(0, 255), mid(255, 0));
    // Found where it stands.
    for t in [ARABIC, "שלום", "world 123"] {
        let hits = call("pdf.search", json!({ "id": id, "query": t }));
        assert!(!hits.as_array().unwrap().is_empty(), "{t} is not found: {hits}");
    }
    // One line gets other words: it ends at the right where it did, and stands on the same line.
    let it = find_item(&items, MIXED).unwrap();
    assert_eq!(it["dir"], "rtl");
    edit(id, json!([{ "op": "editText", "page": 0, "old": MIXED, "new": "ירושלים 45", "x": it["x"], "y": it["y"], "w": it["w"], "h": it["h"], "size": it["size"] }]));
    shot(id, "edited");
    let after = read(id);
    let (was, now) = (item_rect(it), item_rect(find_item(&after, "ירושלים 45").unwrap_or_else(|| panic!("{after}"))));
    assert!((was[0] + was[2] - now[0] - now[2]).abs() < 2.0 && (was[1] - now[1]).abs() < 2.0 && find_item(&after, "world 123").is_none(), "{was:?} {now:?} {after}");
    let html = call("pdf.toHtml", json!({ "id": id })).to_string();
    assert!(html.contains("direction:rtl;") && html.contains(ARABIC), "{html}");
    // The paragraph can be taken up again as it was typed.
    let paras = call("pdf.paragraphs", json!({ "id": id, "page": 0 })).to_string();
    for t in [ARABIC, "ירושלים 45"] {
        assert!(paras.contains(t), "{t}: {paras}");
    }
}

#[test]
fn joined_letters_take_less_room_than_single_ones() {
    let Some(face) = font() else { return eprintln!("no font with Arabic here: skipped") };
    let width = |t: &str| {
        let (id, _) = open(&sample(1, false));
        edit(id, json!([{ "op": "setText", "page": 0, "rect": [50, 300, 500], "runs": [{ "text": t, "font": face, "size": 40, "color": "#ff0000" }] }]));
        let img = shot(id, "joined");
        let red = |x: usize| (560..720).any(|y| img.px(x, y)[0] > 200 && img.px(x, y)[1] < 120);
        let xs: Vec<usize> = (0..img.w).filter(|x| red(*x)).collect();
        // The white gaps inside the word.
        (xs.last().unwrap() - xs[0], xs.windows(2).filter(|w| w[1] > w[0] + 1).count())
    };
    let (joined, gaps) = width("سسسس");
    let (apart, holes) = width("س\u{200C}س\u{200C}س\u{200C}س");
    assert!(joined < apart && gaps == 0 && holes == 3, "joined {joined} ({gaps} gaps), apart {apart} ({holes})");
}

#[test]
fn notes_fields_and_stamped_text_are_joined_too() {
    let Some(_) = font() else { return eprintln!("no font with Arabic here: skipped") };
    let (id, _) = open(&sample(1, false));
    edit(
        id,
        json!([
            { "op": "addAnnot", "annot": { "id": "f", "page": 0, "type": "freeText", "rect": [100, 300, 220, 40], "contents": ARABIC, "fontSize": 20 } },
            { "op": "addField", "type": "text", "page": 0, "name": "name", "rect": [100, 400, 220, 30], "value": MIXED },
            { "op": "headerFooter", "footer": ["", ARABIC, ""], "size": 12 },
        ]),
    );
    edit(id, json!([{ "op": "flattenAnnots" }, { "op": "flatten" }]));
    shot(id, "notes");
    let items = read(id);
    let got = all(&items).join("\n");
    assert!(got.matches(ARABIC).count() >= 2 && got.contains(MIXED), "{got}");
}
