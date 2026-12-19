//! A video on the web keeps its address and picture; date fields keep their format.
use slidecore::{export, import, Pres};

fn deck() -> Pres {
    serde_json::from_str(r##"{"width":960,"height":540,"slides":[{"id":"s1","layout":"blank","elements":[
      {"id":"v","type":"media","x":10,"y":20,"w":320,"h":180,"src":"https://video.example/watch?v=a&t=3","media":{"kind":"online"}},
      {"id":"d","type":"text","x":10,"y":300,"w":320,"h":40,"text":{"paragraphs":[{"runs":[{"text":"","field":"datetime8","size":14}]}]}}]}]}"##).unwrap()
}

#[test]
fn web_video_and_date_formats() {
    for f in ["pptx", "odp", "ppt"] {
        let back = import(&format!("a.{f}"), &export(&deck(), f).unwrap()).unwrap();
        let els = &back.slides[0].elements;
        let v = els.iter().find(|e| e.kind == "media").unwrap_or_else(|| panic!("{f}: no video"));
        assert_eq!(v.src.as_deref(), Some("https://video.example/watch?v=a&t=3"), "{f}");
        assert_eq!(v.media.as_ref().unwrap().kind, "online", "{f}");
        let t = els.iter().find_map(|e| e.text.as_ref()).unwrap();
        assert_eq!(t.paragraphs[0].runs[0].field.as_deref(), Some("datetime8"), "{f}");
    }
}
