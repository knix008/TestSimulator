//! The icon and the names Windows shows for the program.

fn main() {
  println!("cargo:rerun-if-changed=assets/icon.ico");
  #[cfg(windows)]
  if std::env::var("CARGO_CFG_TARGET_OS").is_ok_and(|system| system == "windows") {
    let mut about = winresource::WindowsResource::new();
    about.set_icon("assets/icon.ico").set("ProductName", "MyFileExplorer").set("FileDescription", "MyFileExplorer").set("CompanyName", "SHKWON").set("LegalCopyright", "SHKWON");
    if let Err(error) = about.compile() {
      println!("cargo:warning=no icon in the program: {error}");
    }
  }
}
