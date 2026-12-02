//! Developer tool: `cargo run --example pptrecs -- <file.ppt> [min-depth-filter]` — the record tree
//! of the PowerPoint Document stream (type, instance, length; atoms with their first bytes).
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1]).expect("read");
    let c = myspeech_core::cfb::read(&data).expect("cfb");
    let d = c.get("PowerPoint Document").expect("stream").to_vec();
    fn walk(d: &[u8], depth: usize) {
        let mut p = 0;
        while p + 8 <= d.len() {
            let vi = u16::from_le_bytes([d[p], d[p + 1]]);
            let ty = u16::from_le_bytes([d[p + 2], d[p + 3]]);
            let len = u32::from_le_bytes([d[p + 4], d[p + 5], d[p + 6], d[p + 7]]) as usize;
            let body = &d[p + 8..(p + 8 + len).min(d.len())];
            let (ver, inst) = (vi & 0xF, vi >> 4);
            let hex: String = body.iter().take(48).map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ");
            if ver == 0xF || ty == 0x138B {
                println!("{}{:04X} v{:X} i{} len{}", "  ".repeat(depth), ty, ver, inst, len);
                walk(body, depth + 1);
            } else {
                println!("{}{:04X} v{:X} i{} len{} | {}", "  ".repeat(depth), ty, ver, inst, len, hex);
            }
            p += 8 + len;
        }
    }
    walk(&d, 0);
}
