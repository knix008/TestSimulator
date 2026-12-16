//! Keeps a test run from taking the computer over (the same file in the client's and the server's xtask).
//!
//! A run starts many browsers, each ten processes and more. On Windows this process goes into a job
//! object and everything it starts stays in it: it all runs below the user's own programs in priority,
//! and it all ends with the run, also when the run itself is killed or its terminal is closed.

/// Puts this process, and all it starts from now on, under the guard. A failure costs only the guard.
#[cfg(windows)]
pub fn start() {
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Default)]
    struct BasicLimits {
        process_time: i64,
        job_time: i64,
        flags: u32,
        min_working_set: usize,
        max_working_set: usize,
        active_processes: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct ExtendedLimits {
        basic: BasicLimits,
        io: [u64; 6],
        process_memory: usize,
        job_memory: usize,
        peak_process_memory: usize,
        peak_job_memory: usize,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(attributes: *const c_void, name: *const u16) -> *mut c_void;
        fn SetInformationJobObject(job: *mut c_void, class: i32, info: *const c_void, length: u32) -> i32;
        fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
        fn GetCurrentProcess() -> *mut c_void;
    }
    const EXTENDED_LIMIT_INFORMATION: i32 = 9;
    const LIMIT_PRIORITY_CLASS: u32 = 0x20;
    const LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;
    const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x4000;

    let limits = ExtendedLimits {
        basic: BasicLimits { flags: LIMIT_PRIORITY_CLASS | LIMIT_KILL_ON_JOB_CLOSE, priority_class: BELOW_NORMAL_PRIORITY_CLASS, ..Default::default() },
        ..Default::default()
    };
    // SAFETY: plain Win32 calls; `limits` has the layout of JOBOBJECT_EXTENDED_LIMIT_INFORMATION and lives
    // through the call. The job's handle stays open on purpose: Windows closes it when this process
    // ends, and that ends what is still in the job.
    let ok = unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        !job.is_null()
            && SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, (&raw const limits).cast(), size_of::<ExtendedLimits>() as u32) != 0
            && AssignProcessToJobObject(job, GetCurrentProcess()) != 0
    };
    if !ok {
        eprintln!("The test run has no process guard: {}", std::io::Error::last_os_error());
    }
}

#[cfg(not(windows))]
pub fn start() {}
