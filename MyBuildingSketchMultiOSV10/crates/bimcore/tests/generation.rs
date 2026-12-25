use bimcore::{ai, build, check, export, gen, geom::*, samples, views};
use std::collections::BTreeSet;

#[test]
fn examples_are_whole_buildings() {
    let all = samples::list();
    assert_eq!(all.len(), 65);
    assert_eq!(all.iter().map(|s| &s.id).collect::<BTreeSet<_>>().len(), 65);
    // The start page shows them five to a row: no group leaves a gap.
    for g in all.iter().map(|s| &s.group).collect::<BTreeSet<_>>() {
        assert_eq!(all.iter().filter(|s| &s.group == g).count() % 5, 0, "{g}");
    }
    // Each building is made and judged on its own; the slow ones do not hold up the rest.
    let next = std::sync::atomic::AtomicUsize::new(0);
    let workers = std::thread::available_parallelism().map_or(2, |n| (n.get() / 2).clamp(1, 8));
    let bad: Vec<String> = std::thread::scope(|t| {
        let run = || {
            let mut bad = vec![];
            while let Some(s) = all.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
                judge(s, &mut bad);
            }
            bad
        };
        let jobs: Vec<_> = (0..workers).map(|_| t.spawn(run)).collect();
        jobs.into_iter().flat_map(|j| j.join().unwrap()).collect()
    });
    assert!(bad.is_empty(), "\n{}", bad.join("\n"));
}

fn judge(s: &samples::Sample, bad: &mut Vec<String>) {
    {
        // Wings on the same storeys must keep apart.
        let foot = |w: &gen::Wing| [(0., 0.), (w.w, 0.), (w.w, w.d), (0., w.d)].map(|(x, y)| p2(w.x, w.y) + p2(x, y).rotated(w.rot.to_radians()));
        for (i, a) in s.scheme.wings.iter().enumerate() {
            for b in &s.scheme.wings[i + 1..] {
                let together = a.from < b.from + b.floors as i32 && b.from < a.from + a.floors as i32;
                if together && !clip_convex(&foot(a), &foot(b)).is_empty() {
                    bad.push(format!("{}: {} and {} overlap", s.id, a.usage, b.usage));
                }
            }
        }
        let d = samples::open(&s.id).unwrap();
        let count = |c: &str| d.elems.values().filter(|e| e.cat == c).count();
        let kinds = d.elems.values().map(|e| e.cat.as_str()).collect::<BTreeSet<_>>().len();
        println!("{} {:6} parts {:4} rooms {:5} pieces {:2} kinds  {}", s.id, d.elems.len(), count("room"), count("asset"), kinds, s.en);
        if d.elems.len() < 300 || count("room") < 8 || count("asset") < 80 || kinds < 11 {
            bad.push(format!("{}: too simple", s.id));
        }
        // Every stair's upper end stands free: what lies over it has a hole there.
        for e in d.elems.values().filter(|e| e.cat == "stair") {
            let z = d.base(e) + d.num(e, "height");
            let c = e.path[0] + (e.path[1] - e.path[0]).unit() * 1000.;
            for f in d.elems.values().filter(|f| matches!(f.cat.as_str(), "floor" | "roof") && (d.base(f) - z).abs() < 250. && contains(&f.path, c) && !f.holes.iter().any(|h| contains(h, c))) {
                bad.push(format!("{}: {} {} closes stair {}", s.id, f.cat, f.id, e.id));
            }
        }
        let errors: Vec<_> = check::model(&d).into_iter().filter(|i| i.level != "hint").collect();
        if let Some(e) = errors.first() {
            bad.push(format!("{}: {} problems, first {} {:?} {}", s.id, errors.len(), e.rule, e.ids.iter().map(|i| d.elems[i].cat.clone()).collect::<Vec<_>>(), e.value));
        }
    }
}

#[test]
fn answers_become_buildings() {
    let s = ai::read("Here it is:\n```json\n{\"name\":\"A\",\"storey\":99999,\"wings\":[{\"use\":\"office\",\"w\":1,\"d\":1,\"floors\":3,\"roof\":\"dome\"}]}\n``` {").unwrap();
    assert_eq!((s.storey, s.wings[0].w, s.wings[0].roof.as_str()), (6000., 12000., "flat"));
    assert!(gen::build(&s).unwrap().elems.len() > 100);
    for bad in ["", "no", "{", "{\"wings\":[]}", "{\"wings\":[{\"use\":\"castle\"}]}"] {
        assert!(ai::read(bad).is_err(), "{bad}");
    }
    let s = ai::offline("벽돌로 된 지하 2층 지상 5층 병원, 옥상 정원");
    let w = &s.wings[0];
    assert_eq!((w.usage.as_str(), w.floors, w.wall.as_str(), w.roof.as_str()), ("hospital", 5, "brick", "green"));
    assert_eq!((s.wings[1].from, s.wings[1].floors), (-2, 2));
    let s = ai::offline("지상 6층 지하 1층 유리 커튼월 업무 시설");
    assert!(s.wings.iter().any(|w| w.from == -1 && w.floors == 1) && s.wings[0].floors == 6, "{s:?}");
    assert_eq!(ai::offline("A 7-storey office with 2 basement floors").wings.iter().map(|w| (w.from, w.floors)).collect::<Vec<_>>(), vec![(0, 7), (-2, 2)]);
    let s = ai::offline("a 12 storey glass office with parking");
    assert_eq!((s.wings[0].floors, s.wings[0].facade.as_str(), s.wings.len()), (12, "glass", 2));
    for u in gen::USES {
        assert!(ai::instructions(true).contains(u.0));
    }
}

#[test]
fn files_for_other_programs() {
    let d = samples::open("01").unwrap();
    let tris: usize = build::all(&d).iter().map(|m| m.1.count()).sum();
    assert_eq!(export::stl(&d).len(), 84 + tris * 50);
    let (o, m) = export::obj(&d);
    assert_eq!(o.lines().filter(|l| l.starts_with("f ")).count(), tris);
    for l in o.lines().filter_map(|l| l.strip_prefix("usemtl ")) {
        assert!(m.contains(&format!("newmtl {l}\n")), "{l} has no look");
    }
    let g = export::glb(&d);
    assert_eq!(u32::from_le_bytes(g[8..12].try_into().unwrap()) as usize, g.len());

    let i = export::ifc(&d);
    // Every reference leads to a line, every id is there once.
    let data = i.split("DATA;").nth(1).unwrap();
    let ids: BTreeSet<u32> = data.lines().filter_map(|l| l.strip_prefix('#')?.split('=').next()?.parse().ok()).collect();
    for r in data.split('#').skip(1) {
        let n: String = r.chars().take_while(char::is_ascii_digit).collect();
        assert!(ids.contains(&n.parse().unwrap()), "#{n}");
    }
    let guids: Vec<&str> = data.lines().filter_map(|l| l.split_once("('")).filter(|l| l.0.starts_with('#')).map(|l| l.1.split('\'').next().unwrap()).filter(|g| g.len() == 22).collect();
    assert_eq!(guids.iter().collect::<BTreeSet<_>>().len(), guids.len());
    assert_eq!(data.matches("=IFCWALL(").count(), d.elems.values().filter(|e| e.cat == "wall").count());

    let x = export::dxf(&views::plan(&d, d.levels[0].id));
    assert!(x.is_ascii() && x.lines().count() % 2 == 0 && x.contains("WALL-CUT"));
}

/// samples/*.mbs come from the schemes as they are today (`cargo xtask samples` writes them).
/// Every file carries the mark of its scheme; three are made anew from end to end.
#[test]
fn sample_files_are_current() {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples");
    let old: Vec<String> = samples::list().iter().filter(|s| {
        let file = std::fs::read_to_string(folder.join(&s.file)).unwrap_or_default();
        let Ok(d) = bimcore::model::Doc::parse(&file) else { return true };
        d.info.get("mark").and_then(|v| v.as_str()) != Some(samples::mark(&samples::open(&s.id).unwrap()).as_str())
            || ["01", "02", "03"].contains(&s.id.as_str()) && samples::finished(&s.id).unwrap().to_json() != file
    }).map(|s| s.file.clone()).collect();
    assert!(old.is_empty(), "run cargo xtask samples: {old:?}");
}

#[test]
fn rooms_speak_english_when_asked() {
    use bimcore::api::{Answer, App};
    let mut a = App::default();
    let Ok(Answer::Json(_)) = a.call(&serde_json::json!({ "do": "sample", "id": "20", "names": "en" })) else { panic!() };
    let Ok(Answer::Bytes(b)) = a.call(&serde_json::json!({ "do": "save" })) else { panic!() };
    let d = bimcore::model::Doc::parse(std::str::from_utf8(&b).unwrap()).unwrap();
    for e in d.elems.values().filter(|e| e.cat == "room") {
        assert!(d.text(e, "name").is_ascii(), "{}", d.text(e, "name"));
    }
}

#[test]
fn storeys_are_read_as_words_too() {
    let of = |t: &str| {
        let s = ai::offline(t);
        (s.wings[0].floors, s.wings.iter().filter(|w| w.from < 0).map(|w| w.floors).sum::<u32>())
    };
    assert_eq!(of("A six-storey office with a glass curtain wall, one basement and a roof garden"), (6, 1));
    assert_eq!(of("twenty-four storey hotel"), (24, 0));
    assert_eq!(of("다섯 층 사무실, 지하 두 층"), (5, 2));
    assert_eq!(of("지상 7층 지하 2층 업무 시설"), (7, 2));
}

/// What the generator builds can be left, is served and is warm: hall over hall, a basement alone, wings that jut out.
#[test]
fn generated_buildings_pass_their_review() {
    let wing = |usage: &str, x: f64, y: f64, w: f64, d: f64, from: i32, floors: u32| gen::Wing { usage: usage.into(), x: x * 1e3, y: y * 1e3, w: w * 1e3, d: d * 1e3, rot: 0., from, floors, facade: "window".into(), roof: "flat".into(), wall: "brick".into() };
    let all = [
        ("shops over parking", vec![wing("shop", 0., 0., 36., 24., 0, 3), wing("parking", 0., 0., 36., 24., -2, 2)]),
        ("a basement beside the house", vec![wing("apartment", 0., 0., 40., 14., 0, 3), wing("parking", 0., -16., 40., 14., -1, 1)]),
        ("offices with a shallow plan", vec![wing("office", 0., 0., 50., 14., 0, 4)]),
        ("a small tower of machines", vec![wing("plant", 0., 0., 8., 8., 0, 5)]),
    ];
    let bad: Vec<String> = std::thread::scope(|t| {
        let jobs: Vec<_> = all.iter().map(|(name, wings)| t.spawn(move || {
            let s = gen::Scheme { name: name.to_string(), storey: 4600., wings: wings.clone(), ..Default::default() };
            let d = gen::build(&s).unwrap();
            ["model", "services", "exits", "energy"].iter().flat_map(|p| bimcore::review::part(&d, p, 2.5).unwrap().0).filter(|p| ["no-exit", "shut-in", "not-served", "thin-insulation", "window-u", "open-top"].contains(&p.issue.rule) || p.issue.level == "error").map(|p| format!("{name}: {} {:?}", p.issue.rule, &p.issue.ids[..p.issue.ids.len().min(3)])).collect::<Vec<_>>()
        })).collect();
        jobs.into_iter().flat_map(|j| j.join().unwrap()).collect()
    });
    assert!(bad.is_empty(), "\n{}", bad.join("\n"));
}

#[test]
fn towers_may_be_set_back() {
    // The core of the building above ends earlier than the one it stands on; there is one core, not two in one place.
    let s = serde_json::from_value(serde_json::json!({ "name": "set back", "storey": 4200, "wings": [
        { "x": 0, "y": 0, "w": 70000, "d": 44000, "from": 0, "floors": 3, "usage": "shop", "facade": "fin", "roof": "green", "wall": "stone" },
        { "x": 8000, "y": 6000, "w": 54000, "d": 32000, "from": 3, "floors": 3, "usage": "shop", "facade": "glass", "roof": "flat", "wall": "white" }
    ] }));
    let d = gen::build(&s.unwrap()).unwrap();
    let bad: Vec<_> = check::model(&d).into_iter().filter(|i| i.rule.starts_with("openings") || i.rule.starts_with("double")).map(|i| (i.rule, i.ids)).collect();
    assert!(bad.is_empty(), "{bad:?}");
}
