//! What the app around the editors needs of the system: another window of the program, and a page
//! from the scanner.
use std::path::PathBuf;
use std::process::Command;

/// Another window: the program once more (its own process, with the same settings), with a document or empty.
#[tauri::command]
pub fn new_window(path: Option<PathBuf>) -> Result<bool, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut command = Command::new(exe);
    if let Some(path) = path.filter(|p| p.is_file()) {
        command.arg(crate::handover::OWN_WINDOW).arg(path);
    }
    command.spawn().map(|_| true).map_err(|e| e.to_string())
}

/// The system's scanning window (Windows), the `scanimage` program (Linux). → PNG in base64, "" when cancelled
#[tauri::command]
pub async fn scan_page() -> Result<String, String> {
    crate::blocking(|| {
        let Some(bytes) = scan()? else { return Ok(String::new()) };
        Ok(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes))
    })
    .await
}

#[cfg(windows)]
fn scan() -> Result<Option<Vec<u8>>, String> {
    use std::os::windows::process::CommandExt;
    // Windows Image Acquisition through its automation objects; the file is a temporary one.
    const SCRIPT: &str = "$ErrorActionPreference='Stop'; $m=New-Object -ComObject WIA.DeviceManager; $n=0; foreach($d in $m.DeviceInfos){ if($d.Type -eq 1){$n++} }; if($n -eq 0){ exit 3 }; $c=New-Object -ComObject WIA.CommonDialog; $i=$c.ShowAcquireImage(1,0,131072,'{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}',$false,$true,$false); if($null -eq $i){ exit 4 }; $i.SaveFile($env:MYOMNIDOCS_SCAN)";
    const NO_WINDOW: u32 = 0x0800_0000;
    let file = std::env::temp_dir().join(format!("myomnidocs-scan-{}.png", std::process::id()));
    let _ = std::fs::remove_file(&file);
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let output = Command::new(PathBuf::from(root).join("System32\\WindowsPowerShell\\v1.0\\powershell.exe"))
        .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", SCRIPT])
        .env("MYOMNIDOCS_SCAN", &file)
        .creation_flags(NO_WINDOW)
        .output()
        .map_err(|e| e.to_string())?;
    match output.status.code() {
        Some(0) => {
            let bytes = std::fs::read(&file).map_err(|e| e.to_string());
            let _ = std::fs::remove_file(&file);
            bytes.map(Some)
        }
        Some(3) => Err(crate::tr!("연결된 스캐너가 없습니다.", "No scanner is connected.")),
        Some(4) => Ok(None),
        _ => Err(String::from_utf8_lossy(&output.stderr).trim().to_string()),
    }
}

#[cfg(target_os = "linux")]
fn scan() -> Result<Option<Vec<u8>>, String> {
    let output = Command::new("scanimage").args(["--format=png", "--resolution", "300"]).output().map_err(|_| crate::tr!("scanimage 프로그램(SANE)이 필요합니다.", "The scanimage program (SANE) is needed."))?;
    if output.status.success() && !output.stdout.is_empty() {
        return Ok(Some(output.stdout));
    }
    Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn scan() -> Result<Option<Vec<u8>>, String> {
    Err(crate::tr!("이 시스템에서는 스캐너 프로그램으로 스캔한 파일을 그림으로 넣으세요.", "On this system, scan with the scanner's program and insert the file as a picture."))
}
