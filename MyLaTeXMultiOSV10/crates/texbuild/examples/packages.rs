//! `cargo run -p texbuild --example packages -- <folder> refresh | search <words> | install <name> | remove <name> | list`
use std::sync::{atomic::AtomicBool, Arc};
use texbuild::{store::Store, trial};
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let s = Store::new(a[0].as_ref()); let stop = Arc::new(AtomicBool::new(false));
    let r: Result<String, String> = match a[1].as_str() {
        "refresh" => s.refresh(&stop, &|_, _| {}).map(|n| format!("{n} packages")),
        "search" => { let (v, n) = s.search(&a[2], 8); Ok(v.iter().map(|p| format!("{} {} {} kB: {} {:?}\n", p.name, p.version, p.size / 1024, p.about, p.needs)).collect::<String>() + &format!("{n} in all")) }
        "install" => trial::install(&s, &a[2], a.get(3).is_some_and(|n| n == "newest"), &trial::Ways { cache: None, temp: std::env::temp_dir() }, &stop, &|t| if t.starts_with("try") { println!("{t}") }).map(|o| format!("{o:?}")),
        "remove" => s.remove(&a[2]).map(|_| "removed".into()),
        _ => Ok(s.installed().iter().map(|p| format!("{} {}\n", p.name, p.version)).collect()),
    };
    println!("{r:?}");
}
