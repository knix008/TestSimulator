//! What the server, the camera and the page server share: HTTP both ways, Digest sign-in, ONVIF.
pub mod client;
pub mod digest;
pub mod http;
pub mod logfile;
pub mod onvif;
pub mod search;
pub mod tls;
pub mod vault;

pub fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("the system gives random numbers");
    b
}
/// Where the camera program keeps its settings; the desktop program looks there too.
pub fn camera_folder() -> std::path::PathBuf {
    let at = |k: &str| std::env::var_os(k).map(std::path::PathBuf::from);
    if cfg!(windows) { at("LOCALAPPDATA").unwrap_or_default() }
    else if cfg!(target_os = "macos") { at("HOME").unwrap_or_default().join("Library/Application Support") }
    else { at("XDG_DATA_HOME").unwrap_or_else(|| at("HOME").unwrap_or_default().join(".local/share")) }.join("MyOfficeStationCamera")
}
pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
