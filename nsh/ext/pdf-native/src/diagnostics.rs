//! Samples for the developer console (Electron's `developer-monitor.mjs`): the app's and the
//! backend's memory and CPU time, which Electron reads from `app.getAppMetrics()`, and the
//! system's total and free memory, which it reads from Node's `os.totalmem()` and `os.freemem()`.

use nsh_core::prelude::*;

/// Process and system samples, imported from TSX as `Diagnostics`.
#[module]
pub struct Diagnostics;

#[module]
impl Diagnostics {
    /// This app's process id.
    pub fn app_pid() -> u32 {
        std::process::id()
    }

    /// For each of `pids`: `[pid, resident bytes, CPU time in nanoseconds]`, left out for a
    /// process that cannot be read (gone, or another user's).
    pub fn processes(pids: Vec<u32>) -> Vec<Vec<f64>> {
        pids.into_iter()
            .filter_map(|pid| {
                platform::process(pid)
                    .map(|(rss, cpu)| vec![f64::from(pid), rss as f64, cpu as f64])
            })
            .collect()
    }

    /// `[total, free]` memory of the machine in bytes (free as Node's `os.freemem()` counts it
    /// on macOS: free pages only).
    pub fn system_memory() -> Vec<f64> {
        let (total, free) = platform::memory();
        vec![total as f64, free as f64]
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::{c_char, c_int, c_void};

    unsafe extern "C" {
        fn proc_pidinfo(
            pid: c_int,
            flavor: c_int,
            arg: u64,
            buffer: *mut c_void,
            size: c_int,
        ) -> c_int;
        fn mach_timebase_info(info: *mut [u32; 2]) -> c_int;
        fn mach_host_self() -> u32;
        fn host_statistics64(host: u32, flavor: c_int, info: *mut c_int, count: *mut u32) -> c_int;
        fn host_page_size(host: u32, size: *mut usize) -> c_int;
        fn sysctlbyname(
            name: *const c_char,
            old: *mut c_void,
            old_len: *mut usize,
            new: *mut c_void,
            new_len: usize,
        ) -> c_int;
    }

    /// `PROC_PIDTASKINFO`: a `struct proc_taskinfo` of 96 bytes, whose second field is the
    /// resident size and third and fourth the user and system time in Mach time units.
    const PROC_PIDTASKINFO: c_int = 4;
    const HOST_VM_INFO64: c_int = 4;
    /// `HOST_VM_INFO64_COUNT`: `vm_statistics64` in `integer_t`s.
    const HOST_VM_INFO64_COUNT: u32 = 38;

    pub fn process(pid: u32) -> Option<(u64, u64)> {
        let mut info = [0u64; 12];
        // SAFETY: the buffer is the 96 bytes PROC_PIDTASKINFO writes.
        let size = unsafe {
            proc_pidinfo(
                pid as c_int,
                PROC_PIDTASKINFO,
                0,
                info.as_mut_ptr().cast(),
                std::mem::size_of_val(&info) as c_int,
            )
        };
        if size as usize != std::mem::size_of_val(&info) {
            return None;
        }
        let mut timebase = [0u32; 2];
        // SAFETY: mach_timebase_info fills a numer/denom pair.
        unsafe { mach_timebase_info(&mut timebase) };
        let (numer, denom) = (u64::from(timebase[0].max(1)), u64::from(timebase[1].max(1)));
        let ticks = info[2].saturating_add(info[3]);
        Some((
            info[1],
            (u128::from(ticks) * u128::from(numer) / u128::from(denom)) as u64,
        ))
    }

    pub fn memory() -> (u64, u64) {
        let mut total = 0u64;
        let mut length = std::mem::size_of::<u64>();
        // SAFETY: hw.memsize is a 64-bit integer.
        unsafe {
            sysctlbyname(
                c"hw.memsize".as_ptr(),
                (&mut total as *mut u64).cast(),
                &mut length,
                std::ptr::null_mut(),
                0,
            )
        };
        let mut stats = [0 as c_int; 64];
        let mut count = HOST_VM_INFO64_COUNT;
        let mut page = 0usize;
        // SAFETY: the buffer is larger than vm_statistics64; its first field is free_count.
        let free = unsafe {
            let host = mach_host_self();
            if host_statistics64(host, HOST_VM_INFO64, stats.as_mut_ptr(), &mut count) != 0
                || host_page_size(host, &mut page) != 0
            {
                0
            } else {
                u64::from(stats[0] as u32) * page as u64
            }
        };
        (total, free)
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    pub fn process(_pid: u32) -> Option<(u64, u64)> {
        None
    }
    pub fn memory() -> (u64, u64) {
        (0, 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn samples_this_process_and_the_machine() {
        let rows = Diagnostics::processes(vec![Diagnostics::app_pid()]);
        if cfg!(target_os = "macos") {
            assert_eq!(rows.len(), 1);
            assert!(rows[0][1] > 0.0);
            let memory = Diagnostics::system_memory();
            assert!(memory[0] > memory[1] && memory[1] > 0.0);
        }
    }
}
