//! Service mode (Windows): the server starts with the computer and also shares the sign-in screen,
//! the lock screen and the administrator prompts.
//!
//! The service itself runs in session 0, which has no screen. It starts an agent — the same program
//! with `--session-agent` — in the session that owns the console, under the service's own (SYSTEM)
//! account. Only that account may open the sign-in and prompt desktops. When the console moves to
//! another session (sign-out, switching users, a remote session taking over), the agent is replaced.
//!
//! Commands (both programs take them):
//!   service install | uninstall | start | stop | status
//!   --service                         (what the service manager starts)
//!   --session-agent --config FILE [--parent PID]

use std::path::PathBuf;

pub const NAME: &str = "MyVNCServer";
pub const DISPLAY_NAME: &str = "MyVNCServer";
pub const DESCRIPTION: &str = "Shares this computer's screen over VNC, including the sign-in screen and administrator prompts.";

/// The settings folder the service uses: shared by every user of the computer.
pub fn service_dir() -> PathBuf {
    #[cfg(windows)]
    {
        let base = std::env::var_os("ProgramData").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
        base.join("MyVNCServer")
    }
    #[cfg(not(windows))]
    {
        PathBuf::from("/etc/myvncserver")
    }
}

pub fn service_config() -> PathBuf {
    service_dir().join("config.json")
}

/// What the service looks like now, for the window and the command line.
#[derive(Clone, Debug, serde::Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The platform has a service mode.
    pub supported: bool,
    pub installed: bool,
    /// "running", "stopped", "starting", "stopping" or "" when not installed.
    pub state: String,
    pub config: String,
}

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

/// Handles the service commands when `args` (without the program name) holds one: Some(exit code).
pub fn handle(args: &[String]) -> Option<i32> {
    if args.first().map(|a| a == "service").unwrap_or(false) {
        let action = args.get(1).map(|s| s.as_str()).unwrap_or("status");
        let result_file = arg(args, "--result").map(PathBuf::from);
        let result = match action {
            "install" => install().map(|_| "The service is installed and started.".to_string()),
            "uninstall" | "remove" => uninstall().map(|_| "The service is removed.".to_string()),
            "start" => start().map(|_| "The service is started.".to_string()),
            "stop" => stop().map(|_| "The service is stopped.".to_string()),
            "copy-settings" => copy_settings().map(|_| "The service has the current settings now.".to_string()),
            "status" => Ok(serde_json::to_string_pretty(&status()).unwrap_or_default()),
            other => Err(format!("unknown service command {other} (install, uninstall, start, stop, copy-settings, status)")),
        };
        // An elevated copy has no console to print to: the window reads the answer from a file.
        if let Some(f) = result_file {
            let _ = std::fs::write(f, match &result {
                Ok(t) => format!("ok\n{t}"),
                Err(e) => format!("error\n{e}"),
            });
        }
        return Some(match result {
            Ok(text) => {
                println!("{text}");
                0
            }
            Err(e) => {
                eprintln!("{e}");
                1
            }
        });
    }
    if args.iter().any(|a| a == "--service") {
        return Some(run_service());
    }
    if args.iter().any(|a| a == "--session-agent") {
        let config = arg(args, "--config").map(PathBuf::from).unwrap_or_else(service_config);
        let parent = arg(args, "--parent").and_then(|p| p.parse().ok());
        return Some(run_agent(config, parent));
    }
    None
}

/// The agent: a server with the service's settings that follows the input desktop, until stopped or
/// until the service that started it is gone.
pub fn run_agent(config: PathBuf, parent: Option<u32>) -> i32 {
    use crate::config::Config;
    use crate::identity::Identity;
    use crate::server::Server;
    crate::platform::set_follow_input_desktop(true);
    let cfg = Config::load(&config);
    let identity = match Identity::load_or_create(config.parent().unwrap_or(&service_dir())) {
        Ok(id) => id,
        Err(e) => {
            eprintln!("Could not create the server identity: {e}");
            return 1;
        }
    };
    let server = Server::new(Some(config.clone()), cfg, identity, None);
    if let Err(e) = server.start() {
        eprintln!("Could not start: {e}");
        return 1;
    }
    loop {
        std::thread::sleep(std::time::Duration::from_millis(500));
        if !server.is_running() {
            return 0;
        }
        if let Some(pid) = parent {
            if !imp::process_alive(pid) {
                server.stop();
                return 0;
            }
        }
    }
}

pub use imp::{copy_settings, install, run_elevated, start, status, stop, uninstall};

fn run_service() -> i32 {
    imp::run_service()
}

/// Copies the user's settings and server identity to the service folder when it has none, so the
/// service keeps the passwords and the fingerprint the user already knows.
pub fn seed_service_dir(from: &std::path::Path) -> std::io::Result<()> {
    let dir = service_dir();
    std::fs::create_dir_all(&dir)?;
    for name in ["config.json", "server-cert.pem", "server-key.pem", "server-rsa.pem"] {
        let src = from.join(name);
        let dst = dir.join(name);
        if src.exists() && !dst.exists() {
            std::fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::OsString;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
    use windows::Win32::Security::{DuplicateTokenEx, SecurityImpersonation, SetTokenInformation, TokenPrimary, TokenSessionId, TOKEN_ALL_ACCESS, TOKEN_ACCESS_MASK};
    use windows::Win32::System::RemoteDesktop::WTSGetActiveConsoleSessionId;
    use windows::Win32::System::Threading::{
        CreateProcessAsUserW, GetCurrentProcess, OpenProcess, OpenProcessToken, TerminateProcess, WaitForSingleObject, CREATE_NO_WINDOW, CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION,
        PROCESS_SYNCHRONIZE, STARTUPINFOW,
    };
    use windows_service::service::{
        ServiceAccess, ServiceAction, ServiceActionType, ServiceControl, ServiceControlAccept, ServiceErrorControl, ServiceExitCode, ServiceFailureActions, ServiceFailureResetPeriod, ServiceInfo,
        ServiceStartType, ServiceState, ServiceStatus, ServiceType,
    };
    use windows_service::service_control_handler::{self, ServiceControlHandlerResult};
    use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};

    const SAS_POLICY_KEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System";
    const SAS_MARK: &str = "sas-policy-set";

    fn manager(access: ServiceManagerAccess) -> Result<ServiceManager, String> {
        ServiceManager::local_computer(None::<&str>, access).map_err(|e| explain(e, "open the service manager"))
    }

    fn explain(e: windows_service::Error, what: &str) -> String {
        if let windows_service::Error::Winapi(io) = &e {
            if io.raw_os_error() == Some(5) {
                return format!("Could not {what}: administrator rights are needed.");
            }
            if io.raw_os_error() == Some(1060) {
                return "The service is not installed.".into();
            }
            if io.raw_os_error() == Some(1073) {
                return "The service is installed already.".into();
            }
        }
        format!("Could not {what}: {e}")
    }

    pub fn status() -> Status {
        let mut s = Status { supported: true, installed: false, state: String::new(), config: service_config().to_string_lossy().into_owned() };
        let Ok(m) = manager(ServiceManagerAccess::CONNECT) else { return s };
        let Ok(service) = m.open_service(NAME, ServiceAccess::QUERY_STATUS) else { return s };
        s.installed = true;
        if let Ok(st) = service.query_status() {
            s.state = match st.current_state {
                ServiceState::Running => "running",
                ServiceState::Stopped => "stopped",
                ServiceState::StartPending | ServiceState::ContinuePending => "starting",
                ServiceState::StopPending | ServiceState::PausePending => "stopping",
                ServiceState::Paused => "stopped",
            }
            .into();
        }
        s
    }

    pub fn install() -> Result<(), String> {
        let m = manager(ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE)?;
        // A service runs as SYSTEM: its program must sit where only administrators can change it, not
        // in the user's own folders (where the per-user install puts this program).
        let exe = install_program()?;
        // The user's settings come along the first time.
        if let Some(dir) = crate::config::default_path().parent() {
            super::seed_service_dir(dir).map_err(|e| format!("Could not prepare {}: {e}", service_dir().display()))?;
        }
        protect_service_dir()?;
        let info = ServiceInfo {
            name: OsString::from(NAME),
            display_name: OsString::from(DISPLAY_NAME),
            service_type: ServiceType::OWN_PROCESS,
            start_type: ServiceStartType::AutoStart,
            error_control: ServiceErrorControl::Normal,
            executable_path: exe,
            launch_arguments: vec![OsString::from("--service")],
            dependencies: vec![],
            account_name: None, // LocalSystem
            account_password: None,
        };
        let service = m.create_service(&info, ServiceAccess::CHANGE_CONFIG | ServiceAccess::START).map_err(|e| explain(e, "install the service"))?;
        let _ = service.set_description(DESCRIPTION);
        // Come back after a crash.
        let actions = ServiceFailureActions {
            reset_period: ServiceFailureResetPeriod::After(Duration::from_secs(86400)),
            reboot_msg: None,
            command: None,
            actions: Some(vec![
                ServiceAction { action_type: ServiceActionType::Restart, delay: Duration::from_secs(5) },
                ServiceAction { action_type: ServiceActionType::Restart, delay: Duration::from_secs(30) },
            ]),
        };
        let _ = service.update_failure_actions(actions);
        allow_software_sas();
        service.start::<&str>(&[]).map_err(|e| explain(e, "start the service"))?;
        Ok(())
    }

    pub fn uninstall() -> Result<(), String> {
        let m = manager(ServiceManagerAccess::CONNECT)?;
        let service = m.open_service(NAME, ServiceAccess::QUERY_STATUS | ServiceAccess::STOP | ServiceAccess::DELETE).map_err(|e| explain(e, "open the service"))?;
        if let Ok(st) = service.query_status() {
            if st.current_state != ServiceState::Stopped {
                let _ = service.stop();
                for _ in 0..50 {
                    std::thread::sleep(Duration::from_millis(200));
                    if service.query_status().map(|s| s.current_state == ServiceState::Stopped).unwrap_or(true) {
                        break;
                    }
                }
            }
        }
        service.delete().map_err(|e| explain(e, "remove the service"))?;
        drop(service);
        restore_software_sas();
        // The copy in Program Files goes too (it may stay locked a moment after the service ends).
        let dir = program_dir();
        for _ in 0..20 {
            if !dir.exists() || std::fs::remove_dir_all(&dir).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        Ok(())
    }

    fn program_dir() -> PathBuf {
        std::env::var_os("ProgramFiles").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Program Files")).join("MyVNCServer Service")
    }

    /// Copies this program to Program Files for the service; returns the copy's path.
    fn install_program() -> Result<PathBuf, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let dir = program_dir();
        std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
        let dest = dir.join(exe.file_name().unwrap_or_else(|| std::ffi::OsStr::new("myvncserver.exe")));
        if dest != exe {
            std::fs::copy(&exe, &dest).map_err(|e| format!("Could not copy the program to {}: {e}", dest.display()))?;
        }
        Ok(dest)
    }

    /// Runs `<this program> service <action>` with administrator rights (the system asks the user),
    /// waits for it and returns its message.
    pub fn run_elevated(action: &str) -> Result<String, String> {
        use windows::Win32::System::Threading::{GetExitCodeProcess, INFINITE};
        use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
        use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
        if !matches!(action, "install" | "uninstall" | "start" | "stop" | "copy-settings") {
            return Err(format!("unknown service command {action}"));
        }
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let result = std::env::temp_dir().join(format!("myvnc-service-{}.txt", std::process::id()));
        let _ = std::fs::remove_file(&result);
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let verb = wide("runas");
        let file = wide(&exe.to_string_lossy());
        let params = wide(&format!("service {action} --result \"{}\"", result.display()));
        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
            lpVerb: PCWSTR(verb.as_ptr()),
            lpFile: PCWSTR(file.as_ptr()),
            lpParameters: PCWSTR(params.as_ptr()),
            nShow: SW_HIDE.0,
            ..Default::default()
        };
        unsafe {
            if let Err(e) = ShellExecuteExW(&mut info) {
                // 1223: the user said no to the administrator prompt.
                return Err(if e.code().0 as u32 & 0xffff == 1223 { "cancelled".into() } else { e.message() });
            }
            WaitForSingleObject(info.hProcess, INFINITE);
            let mut code = 1u32;
            let _ = GetExitCodeProcess(info.hProcess, &mut code);
            let _ = CloseHandle(info.hProcess);
            let text = std::fs::read_to_string(&result).unwrap_or_default();
            let _ = std::fs::remove_file(&result);
            let message = text.split_once('\n').map(|(_, m)| m.trim().to_string()).unwrap_or_default();
            if code == 0 && text.starts_with("ok") {
                Ok(message)
            } else {
                Err(if message.is_empty() { format!("the service command ended with code {code}") } else { message })
            }
        }
    }

    /// Only administrators and the system may change what the service reads (its settings name files
    /// it writes as SYSTEM, such as the log).
    fn protect_service_dir() -> Result<(), String> {
        let dir = service_dir();
        let path = dir.to_string_lossy().into_owned();
        let icacls = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows")).join("System32").join("icacls.exe");
        let run = |args: &[&str]| {
            use std::os::windows::process::CommandExt;
            std::process::Command::new(&icacls).arg(&path).args(args).creation_flags(0x0800_0000).output().map(|o| o.status.success()).unwrap_or(false)
        };
        // S-1-5-32-544: Administrators; S-1-5-18: SYSTEM.
        let owner = run(&["/setowner", "*S-1-5-32-544", "/T", "/C", "/Q"]);
        let acl = run(&["/inheritance:r", "/grant:r", "*S-1-5-32-544:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F", "/T", "/C", "/Q"]);
        if owner && acl {
            Ok(())
        } else {
            Err(format!("Could not limit {} to administrators", dir.display()))
        }
    }

    /// Gives the service this user's current settings and restarts it.
    pub fn copy_settings() -> Result<(), String> {
        let from = crate::config::default_path();
        if !from.exists() {
            return Err(format!("There are no settings at {} yet.", from.display()));
        }
        std::fs::create_dir_all(service_dir()).map_err(|e| e.to_string())?;
        std::fs::copy(&from, service_config()).map_err(|e| format!("Could not copy the settings: {e}"))?;
        protect_service_dir()?;
        if status().state == "running" {
            stop()?;
            for _ in 0..50 {
                std::thread::sleep(Duration::from_millis(200));
                if status().state == "stopped" {
                    break;
                }
            }
            start()?;
        }
        Ok(())
    }

    pub fn start() -> Result<(), String> {
        let m = manager(ServiceManagerAccess::CONNECT)?;
        let service = m.open_service(NAME, ServiceAccess::START).map_err(|e| explain(e, "open the service"))?;
        service.start::<&str>(&[]).map_err(|e| explain(e, "start the service"))
    }

    pub fn stop() -> Result<(), String> {
        let m = manager(ServiceManagerAccess::CONNECT)?;
        let service = m.open_service(NAME, ServiceAccess::STOP).map_err(|e| explain(e, "open the service"))?;
        service.stop().map(|_| ()).map_err(|e| explain(e, "stop the service"))
    }

    /// Lets services press Ctrl+Alt+Del (the SoftwareSASGeneration policy), when nothing set it before.
    fn allow_software_sas() {
        use windows::Win32::System::Registry::*;
        unsafe {
            let mut key = HKEY::default();
            let path: Vec<u16> = SAS_POLICY_KEY.encode_utf16().chain([0]).collect();
            if RegCreateKeyExW(HKEY_LOCAL_MACHINE, PCWSTR(path.as_ptr()), None, None, REG_OPTION_NON_VOLATILE, KEY_READ | KEY_WRITE, None, &mut key, None).is_err() {
                return;
            }
            let name: Vec<u16> = "SoftwareSASGeneration".encode_utf16().chain([0]).collect();
            let exists = RegQueryValueExW(key, PCWSTR(name.as_ptr()), None, None, None, None).is_ok();
            if !exists {
                let one = 1u32.to_le_bytes();
                if RegSetValueExW(key, PCWSTR(name.as_ptr()), None, REG_DWORD, Some(&one)).is_ok() {
                    let _ = std::fs::write(service_dir().join(SAS_MARK), b"1");
                }
            }
            let _ = RegCloseKey(key);
        }
    }

    /// Takes the policy back out, if this program put it there.
    fn restore_software_sas() {
        use windows::Win32::System::Registry::*;
        let mark = service_dir().join(SAS_MARK);
        if !mark.exists() {
            return;
        }
        unsafe {
            let path: Vec<u16> = SAS_POLICY_KEY.encode_utf16().chain([0]).collect();
            let name: Vec<u16> = "SoftwareSASGeneration".encode_utf16().chain([0]).collect();
            let _ = RegDeleteKeyValueW(HKEY_LOCAL_MACHINE, PCWSTR(path.as_ptr()), PCWSTR(name.as_ptr()));
        }
        let _ = std::fs::remove_file(mark);
    }

    pub fn process_alive(pid: u32) -> bool {
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) else { return false };
            let alive = WaitForSingleObject(h, 0) != WAIT_OBJECT_0;
            let _ = CloseHandle(h);
            alive
        }
    }

    windows_service::define_windows_service!(ffi_service_main, service_main);

    pub fn run_service() -> i32 {
        match windows_service::service_dispatcher::start(NAME, ffi_service_main) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("This is started by the service manager (myvncserver service install): {e}");
                1
            }
        }
    }

    fn service_main(_args: Vec<OsString>) {
        let stopping = Arc::new(AtomicBool::new(false));
        let flag = stopping.clone();
        let handler = move |control| match control {
            ServiceControl::Stop | ServiceControl::Shutdown => {
                flag.store(true, Ordering::SeqCst);
                ServiceControlHandlerResult::NoError
            }
            ServiceControl::Interrogate | ServiceControl::SessionChange(_) => ServiceControlHandlerResult::NoError,
            _ => ServiceControlHandlerResult::NotImplemented,
        };
        let Ok(handle) = service_control_handler::register(NAME, handler) else { return };
        let report = |state: ServiceState, accept: ServiceControlAccept| {
            let _ = handle.set_service_status(ServiceStatus {
                service_type: ServiceType::OWN_PROCESS,
                current_state: state,
                controls_accepted: accept,
                exit_code: ServiceExitCode::Win32(0),
                checkpoint: 0,
                wait_hint: Duration::from_secs(5),
                process_id: None,
            });
        };
        report(ServiceState::Running, ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN | ServiceControlAccept::SESSION_CHANGE);
        let _ = std::fs::create_dir_all(service_dir());
        let mut agent: Option<Agent> = None;
        let mut restarts = 0u32;
        while !stopping.load(Ordering::SeqCst) {
            let session = unsafe { WTSGetActiveConsoleSessionId() };
            let stale = match &agent {
                Some(a) => a.session != session || !a.alive(),
                None => true,
            };
            if stale {
                if let Some(a) = agent.take() {
                    a.end();
                }
                // 0xFFFFFFFF: the console is between sessions.
                if session != u32::MAX {
                    match Agent::spawn(session) {
                        Ok(a) => agent = Some(a),
                        Err(e) => log(&format!("could not start the agent in session {session}: {e}")),
                    }
                    restarts += 1;
                    // An agent that keeps dying (a port in use, say) is retried slowly.
                    if restarts > 3 {
                        std::thread::sleep(Duration::from_secs(10));
                    }
                }
            } else {
                restarts = 0;
            }
            std::thread::sleep(Duration::from_millis(700));
        }
        report(ServiceState::StopPending, ServiceControlAccept::empty());
        if let Some(a) = agent.take() {
            a.end();
        }
        report(ServiceState::Stopped, ServiceControlAccept::empty());
    }

    fn log(text: &str) {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(service_dir().join("service.log")) {
            let _ = writeln!(f, "{} {text}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0));
        }
    }

    struct Agent {
        process: HANDLE,
        session: u32,
    }

    impl Agent {
        /// Starts `--session-agent` in `session` with this service's account, on the user's desktop.
        fn spawn(session: u32) -> Result<Agent, String> {
            unsafe {
                let mut own = HANDLE::default();
                OpenProcessToken(GetCurrentProcess(), TOKEN_ALL_ACCESS, &mut own).map_err(|e| format!("token: {e}"))?;
                let mut token = HANDLE::default();
                let dup = DuplicateTokenEx(own, TOKEN_ACCESS_MASK(TOKEN_ALL_ACCESS.0), None, SecurityImpersonation, TokenPrimary, &mut token);
                let _ = CloseHandle(own);
                dup.map_err(|e| format!("duplicate token: {e}"))?;
                let sid = session;
                if let Err(e) = SetTokenInformation(token, TokenSessionId, &sid as *const u32 as *const _, 4) {
                    let _ = CloseHandle(token);
                    return Err(format!("session: {e}"));
                }
                let exe = std::env::current_exe().map_err(|e| e.to_string())?;
                let cmd = format!("\"{}\" --session-agent --config \"{}\" --parent {}", exe.display(), service_config().display(), std::process::id());
                let mut cmd: Vec<u16> = cmd.encode_utf16().chain([0]).collect();
                let mut desktop: Vec<u16> = "winsta0\\default".encode_utf16().chain([0]).collect();
                let si = STARTUPINFOW { cb: std::mem::size_of::<STARTUPINFOW>() as u32, lpDesktop: PWSTR(desktop.as_mut_ptr()), ..Default::default() };
                let mut pi = PROCESS_INFORMATION::default();
                let made = CreateProcessAsUserW(Some(token), PCWSTR::null(), Some(PWSTR(cmd.as_mut_ptr())), None, None, false, CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT, None, PCWSTR::null(), &si, &mut pi);
                let _ = CloseHandle(token);
                made.map_err(|e| format!("start: {e}"))?;
                let _ = CloseHandle(pi.hThread);
                log(&format!("agent {} started in session {session}", pi.dwProcessId));
                Ok(Agent { process: pi.hProcess, session })
            }
        }

        fn alive(&self) -> bool {
            unsafe { WaitForSingleObject(self.process, 0) != WAIT_OBJECT_0 }
        }

        fn end(self) {
            unsafe {
                if self.alive() {
                    let _ = TerminateProcess(self.process, 0);
                    let _ = WaitForSingleObject(self.process, 3000);
                }
                let _ = CloseHandle(self.process);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    const NOT_HERE: &str = "Service mode is for Windows. On Linux use the systemd unit (myvncserver.service); on macOS a launch daemon.";
    pub fn status() -> Status {
        Status { supported: false, installed: false, state: String::new(), config: service_config().to_string_lossy().into_owned() }
    }
    pub fn install() -> Result<(), String> {
        Err(NOT_HERE.into())
    }
    pub fn uninstall() -> Result<(), String> {
        Err(NOT_HERE.into())
    }
    pub fn start() -> Result<(), String> {
        Err(NOT_HERE.into())
    }
    pub fn stop() -> Result<(), String> {
        Err(NOT_HERE.into())
    }
    pub fn copy_settings() -> Result<(), String> {
        Err(NOT_HERE.into())
    }
    pub fn run_elevated(_action: &str) -> Result<String, String> {
        Err(NOT_HERE.into())
    }
    pub fn run_service() -> i32 {
        eprintln!("{NOT_HERE}");
        1
    }
    pub fn process_alive(pid: u32) -> bool {
        std::path::Path::new(&format!("/proc/{pid}")).exists() || unsafe_kill_zero(pid)
    }
    fn unsafe_kill_zero(pid: u32) -> bool {
        std::process::Command::new("kill").args(["-0", &pid.to_string()]).status().map(|s| s.success()).unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_arguments_are_not_service_commands() {
        assert_eq!(handle(&["--port".into(), "5901".into()]), None);
        assert_eq!(handle(&[]), None);
    }

    #[test]
    fn the_service_keeps_its_settings_in_one_shared_folder() {
        let c = service_config();
        assert!(c.ends_with("config.json"));
        #[cfg(windows)]
        assert!(c.to_string_lossy().contains("MyVNCServer"));
    }

    #[test]
    fn status_answers_without_administrator_rights() {
        let s = status();
        assert_eq!(s.supported, cfg!(windows));
        assert!(!s.config.is_empty());
    }
}
