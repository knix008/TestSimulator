//! cargo run -p face --release --example compare a.jpg b.jpg …: how alike the largest faces are.
fn main() {
    let t = std::time::Instant::now();
    let e = face::Engine::new().unwrap();
    println!("ready after {} ms", t.elapsed().as_millis());
    let all: Vec<_> = std::env::args().skip(1).map(|f| {
        let p = image::open(&f).unwrap().to_rgb8();
        let t = std::time::Instant::now();
        let faces = e.faces(&p).unwrap();
        let found = t.elapsed().as_millis();
        let x = faces.first().map(|x| e.print(&p, x).unwrap());
        println!("{f}: {} faces, {:?}, found in {found} ms, print in {} ms", faces.len(), faces.first().map(|f| (f.score, f.place, f.points)), t.elapsed().as_millis() - found);
        x
    }).collect();
    for a in &all { println!("{}", all.iter().map(|b| match (a, b) { (Some(a), Some(b)) => format!("{:6.2}", face::alike(a, b)), _ => "     -".into() }).collect::<String>()) }
}
