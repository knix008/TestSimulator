//! A theme kept as a file of its own, and what follows a theme.
use serde_json::json;
use slidecore::api::call;

#[test]
fn a_theme_goes_to_a_file_and_back() {
    let mut theme = call("slide.themes", &json!({ "lang": "en" })).unwrap()[3].clone();
    theme["id"] = json!("custom");
    theme["name"] = json!("Ours & theirs");
    theme["colors"]["accent1"] = json!("#123456");
    theme["background"] = json!({ "type": "solid", "color": "#fafaf0" });
    let data = call("slide.themeFile", &json!({ "theme": theme })).unwrap();
    let back = call("slide.readTheme", &json!({ "name": "ours.thmx", "data": data })).unwrap();
    assert_eq!(back, theme);
    // Without our extension (another program's file): colours and fonts.
    let bytes = slidecore::util::b64_decode(data.as_str().unwrap()).unwrap();
    let mut zip = slidecore::util::ZipIn::open(&bytes).unwrap();
    let xml = zip.text("theme/theme/theme1.xml").unwrap();
    let cut = format!("{}</a:theme>", &xml[..xml.find("<a:extLst><a:ext uri=\"urn:myomnidocs").unwrap()]);
    let mut out = slidecore::util::ZipOut::new();
    out.text("theme/theme/theme1.xml", &cut).unwrap();
    let data = slidecore::util::b64_encode(&out.finish().unwrap());
    let plain = call("slide.readTheme", &json!({ "name": "x.thmx", "data": data })).unwrap();
    assert_eq!(plain["colors"], theme["colors"]);
    assert_eq!(plain["fonts"], theme["fonts"]);
}

#[test]
fn a_presentation_gives_its_theme_and_accents_follow() {
    let mut pres = call("slide.new", &json!({ "lang": "en" })).unwrap();
    let accent = pres["theme"]["colors"]["accent2"].clone();
    pres["slides"][0]["elements"] = json!([{ "type": "shape", "shape": "rect", "x": 10, "y": 10, "w": 50, "h": 50, "fill": { "type": "solid", "color": accent } }, { "type": "shape", "shape": "rect", "x": 80, "y": 10, "w": 50, "h": 50, "fill": { "type": "solid", "color": "#010203" } }]);
    let data = call("slide.export", &json!({ "pres": pres, "format": "pptx" })).unwrap();
    let theme = call("slide.readTheme", &json!({ "name": "a.pptx", "data": data })).unwrap();
    assert_eq!(theme["colors"], pres["theme"]["colors"]);
    let mut mine = theme.clone();
    mine["colors"]["accent2"] = json!("#00aa77");
    let after = call("slide.applyTheme", &json!({ "pres": pres, "theme": mine })).unwrap();
    assert_eq!(after["slides"][0]["elements"][0]["fill"]["color"], "#00aa77");
    assert_eq!(after["slides"][0]["elements"][1]["fill"]["color"], "#010203");
}
