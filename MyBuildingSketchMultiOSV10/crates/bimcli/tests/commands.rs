//! The program is run as a user runs it.
use std::path::PathBuf;
use std::process::Command;

struct Folder(PathBuf);
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
impl Folder {
    fn new(name: &str) -> Folder {
        let f = std::env::temp_dir().join(format!("mbs-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&f).unwrap();
        Folder(f)
    }
    fn mbs(&self, args: &[&str]) -> (i32, String, String) {
        let o = Command::new(env!("CARGO_BIN_EXE_mbs")).args(args).current_dir(&self.0).output().unwrap();
        (o.status.code().unwrap(), String::from_utf8_lossy(&o.stdout).into(), String::from_utf8_lossy(&o.stderr).into())
    }
    fn ok(&self, args: &[&str]) -> String {
        let (c, out, err) = self.mbs(args);
        assert_eq!(c, 0, "{args:?}: {err}");
        out
    }
    fn read(&self, f: &str) -> Vec<u8> {
        std::fs::read(self.0.join(f)).unwrap_or_else(|e| panic!("{f}: {e}"))
    }
}

#[test]
fn the_whole_way_from_a_wish_to_files() {
    let f = Folder::new("way");
    f.ok(&["generate", "벽돌로 된 3층 초등학교", "school.mbs"]);
    let info: serde_json::Value = serde_json::from_str(&f.ok(&["info", "school.mbs", "--json"])).unwrap();
    assert!(info["count"]["wall"].as_u64() > Some(20) && info["levels"].as_array().unwrap().len() >= 3, "{info}");
    for (to, start) in [("s.ifc", "ISO-10303-21"), ("s.glb", "glTF"), ("s.obj", ""), ("s.stl", ""), ("s.dxf", "")] {
        f.ok(&["convert", "school.mbs", to]);
        let b = f.read(to);
        assert!(b.len() > 1000 && b.starts_with(start.as_bytes()), "{to}");
    }
    assert!(f.read("s.mtl").starts_with(b"newmtl") || String::from_utf8_lossy(&f.read("s.mtl")).contains("newmtl"));
    // An IFC file comes back with the same walls and their doors.
    f.ok(&["convert", "s.ifc", "back.mbs"]);
    let back: serde_json::Value = serde_json::from_str(&f.ok(&["info", "back.mbs", "--json"])).unwrap();
    assert_eq!((&back["count"]["wall"], &back["count"]["window"]), (&info["count"]["wall"], &info["count"]["window"]));
}

#[test]
fn drawings_tables_and_checks() {
    let f = Folder::new("draw");
    f.ok(&["generate", "목조 2층 주택", "a.mbs"]);
    assert!(f.ok(&["drawing", "a.mbs", "plan.svg"]).contains("1:"));
    f.ok(&["drawing", "a.mbs", "south.svg", "--side", "south", "--size", "A1", "--scale", "1:50"]);
    assert!(f.read("plan.svg").starts_with(b"<svg") && String::from_utf8_lossy(&f.read("south.svg")).contains("1:50"));
    f.ok(&["schedule", "a.mbs", "door", "doors.csv"]);
    assert!(String::from_utf8_lossy(&f.read("doors.csv")).lines().count() > 2);
    // The whole review, or the parts of it that are asked for.
    let all = f.ok(&["check", "a.mbs"]);
    assert!(all.contains(" errors, ") && !all.contains("not worked out"), "{all}");
    // Without its footings the analysis has something to say.
    let strips: Vec<serde_json::Value> = serde_json::from_str(&f.ok(&["call", "a.mbs", r#"{"do": "of", "cat": "strip"}"#])).unwrap();
    let ids: Vec<&serde_json::Value> = strips.iter().map(|e| &e["id"]).collect();
    f.ok(&["call", "a.mbs", &serde_json::json!({"do": "remove", "ids": ids}).to_string(), "bare.mbs"]);
    let bare = f.ok(&["check", "bare.mbs"]);
    assert!(bare.contains("structure") && bare.contains("no-footing"), "{bare}");
    assert!(!f.ok(&["check", "bare.mbs", "--only", "model,clash"]).contains("structure"));
    f.ok(&["call", "a.mbs", r#"{"do": "info", "name": "Other"}"#, "b.mbs"]);
    assert!(f.ok(&["info", "b.mbs"]).starts_with("Other"));
    f.ok(&["merge", "a.mbs", "a.mbs", "b.mbs", "m.mbs"]);
    assert!(f.ok(&["info", "m.mbs"]).starts_with("Other"));
    f.ok(&["compare", "a.mbs", "b.mbs"]);
    f.ok(&["bcf", "a.mbs", "a.bcfzip"]);
    f.ok(&["bcf", "a.mbs", "a.bcfzip", "c.mbs"]);
}

#[test]
fn mistakes_are_told() {
    let f = Folder::new("wrong");
    std::fs::write(f.0.join("x.mbs"), "nonsense").unwrap();
    for (args, word) in [(&["info", "none.mbs"][..], "none.mbs"), (&["info", "x.mbs"], "x.mbs"), (&["fly"], "fly"), (&["info", "x.mbs", "--what"], "--what"), (&["convert", "x.mbs"], "missing")] {
        let (c, _, err) = f.mbs(args);
        assert!(c == 2 && err.contains(word), "{args:?}: {err}");
    }
    assert!(f.ok(&["help"]).contains("mbs convert"));
}
