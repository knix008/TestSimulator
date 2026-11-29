//! The test servers for the desktop E2E: `cargo run --example remote_servers --features test-servers -- <folder>`.
//! Prints one JSON line {"ftp":port,"ssh":port,"telnet":port} and serves 127.0.0.1 until stdin closes.
use mysourceeditor_lib::remote::testsrv;
use std::io::Read;

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    let root = std::env::args().nth(1).map(std::path::PathBuf::from).expect("a folder to serve");
    std::fs::create_dir_all(&root).expect("folder");
    let ssh = testsrv::start_ssh(root.clone(), 0).await;
    let ftp = testsrv::start_ftp(root, 0);
    let telnet = testsrv::start_telnet(0);
    println!("{{\"ftp\":{ftp},\"ssh\":{ssh},\"telnet\":{telnet}}}");
    // the test closes stdin (or kills us) when it is done
    tokio::task::spawn_blocking(|| {
        let mut sink = Vec::new();
        let _ = std::io::stdin().read_to_end(&mut sink);
    })
    .await
    .ok();
}
