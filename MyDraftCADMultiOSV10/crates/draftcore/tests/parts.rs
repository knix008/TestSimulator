//! The library of parts: enough of each kind, each drawable, no two alike in name.
use draftcore::parts::{all, draw};
use std::collections::BTreeMap;

#[test]
fn every_group_has_at_least_a_hundred_parts() {
    let few: Vec<String> = all().iter().map(|g| (g.id, g.sets.iter().map(|s| s.items.len()).sum::<usize>())).inspect(|g| println!("{:<12}{}", g.0, g.1)).filter(|g| g.1 < 100).map(|g| format!("{} {}", g.0, g.1)).collect();
    println!("{} groups, {} parts", all().len(), all().iter().flat_map(|g| &g.sets).map(|s| s.items.len()).sum::<usize>());
    assert!(few.is_empty(), "{few:?}");
}

#[test]
fn every_part_draws() {
    let mut bad = vec![];
    for i in all().iter().flat_map(|g| &g.sets).flat_map(|s| &s.items) {
        match draw(&i.strokes) {
            None => bad.push(format!("{}: {}", i.id, i.strokes.split('/').find(|s| draw(s).is_none()).unwrap_or(""))),
            Some(d) => {
                let b = d.bounds();
                let size = (b.max.0 - b.min.0).max(b.max.1 - b.min.1);
                if !(size > 1.0 && size < 200000.0) { bad.push(format!("{}: {size} across", i.id)) }
            }
        }
    }
    assert!(bad.is_empty(), "{} parts\n{}", bad.len(), bad.join("\n"));
}

#[test]
fn names_and_ids_are_all_different() {
    let mut seen: BTreeMap<String, Vec<&str>> = BTreeMap::new();
    for i in all().iter().flat_map(|g| &g.sets).flat_map(|s| &s.items) {
        for n in [format!("id {}", i.id), format!("ko {}", i.ko), format!("en {}", i.en)] { seen.entry(n).or_default().push(&i.id); }
        assert!(!i.ko.contains('/') && !i.en.contains('/'), "{}", i.ko);
        assert!(i.en.chars().all(|c| !('가'..='힣').contains(&c)), "{}", i.en);
    }
    let twice: Vec<_> = seen.iter().filter(|s| s.1.len() > 1).collect();
    assert!(twice.is_empty(), "{twice:?}");
}
