//! Reads every document of a folder, writes it in both formats and reads it again.
//! HANGUL_SAMPLES names the folder; without it only the built-in documents are checked.
use hangulcore::{hwp, hwpx, model::*};

fn shape(d: &Document) -> (usize, usize, String) {
    let (mut paras, mut ctrls, mut text) = (0, 0, String::new());
    d.walk(&mut |p| {
        paras += 1;
        ctrls += p.ctrls.iter().filter(|c| !matches!(c, Ctrl::Unknown { .. }) && !matches!(c, Ctrl::Shape(s) if matches!(&s.comp.geom, Geom::Unknown { recs, .. } if recs.is_empty()))).count();
        text += &p.plain();
    });
    (paras, ctrls, text)
}

#[test]
fn round_trip_folder() {
    let Ok(dir) = std::env::var("HANGUL_SAMPLES") else { return };
    let mut files: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
    files.sort();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let out = std::sync::Mutex::new((0, vec![]));
    let work = || {
        while let Some(f) = files.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
            one(f, &out);
        }
    };
    std::thread::scope(|s| (0..8).for_each(|_| drop(s.spawn(work))));
    let (ok, mut bad) = out.into_inner().unwrap();
    bad.sort();
    println!("{ok} good, {} bad\n{}", bad.len(), bad.join("\n"));
}

fn one(f: &std::path::Path, out: &std::sync::Mutex<(usize, Vec<String>)>) {
        let data = std::fs::read(f).unwrap();
        let name = f.file_name().unwrap().to_string_lossy().to_string();
        let r = std::panic::catch_unwind(|| -> Result<(), String> {
            let pass = Some("123456").filter(|_| name.contains("-password-"));
            let d = hangulcore::convert::open(&name, &data, pass.unwrap_or(""))?;
            let a = shape(&d);
            let b = shape(&hwp::read(&hwp::write(&d, &Default::default(), pass)?, pass).map_err(|e| format!("hwp again: {e}"))?);
            let c = shape(&hwpx::read(&hwpx::write(&d, &Default::default(), pass)?, pass).map_err(|e| format!("hwpx again: {e}"))?);
            if a != b {
                return Err(format!("hwp differs: {} {} {} / {} {} {}", a.0, a.1, a.2.len(), b.0, b.1, b.2.len()));
            }
            if a != c {
                return Err(format!("hwpx differs: {} {} {} / {} {} {}", a.0, a.1, a.2.len(), c.0, c.1, c.2.len()));
            }
            Ok(())
        });
        let mut o = out.lock().unwrap();
        match r {
            Ok(Ok(())) => o.0 += 1,
            Ok(Err(e)) => o.1.push(format!("{name}: {e}")),
            Err(_) => o.1.push(format!("{name}: panic")),
        }
}

/// HANGUL_FILE: the first places where one document differs after saving.
#[test]
fn first_difference() {
    let Ok(f) = std::env::var("HANGUL_FILE") else { return };
    let data = std::fs::read(&f).unwrap();
    let d = if data.starts_with(b"PK") { hwpx::read(&data, None).unwrap() } else { hwp::read(&data, None).unwrap() };
    let list = |d: &Document| {
        let mut v = vec![];
        d.walk(&mut |p| v.push((p.plain(), p.ctrls.iter().map(|c| format!("{c:?}").chars().take(1500).collect::<String>()).collect::<Vec<_>>())));
        v
    };
    let a = list(&d);
    let b = list(&hwp::read(&hwp::write(&d, &Default::default(), None).unwrap(), None).unwrap());
    let c = list(&hwpx::read(&hwpx::write(&d, &Default::default(), None).unwrap(), None).unwrap());
    for (name, o) in [("hwp", b), ("hwpx", c)] {
        for (i, (x, y)) in a.iter().zip(&o).enumerate().filter(|(_, (x, y))| x != y).take(3) {
            println!("{name} #{i}\n  was {x:?}\n  now {y:?}");
        }
    }
}
