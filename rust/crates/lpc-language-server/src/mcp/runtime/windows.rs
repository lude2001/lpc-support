use super::Launch;
use std::{
    ffi::OsString,
    fs::OpenOptions,
    os::windows::{
        ffi::OsStringExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::PathBuf,
};
use windows_sys::Win32::{
    Foundation::FILETIME,
    System::{
        Pipes::GetNamedPipeServerProcessId,
        Threading::{
            GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
            QueryFullProcessImageNameW,
        },
    },
};

pub(super) fn check(grant: &Launch) -> Result<(), &'static str> {
    let name = format!(r"\\.\pipe\fluffos-lpccp-{}", grant.id);
    // Close without a payload. The compile service dispatches only nonempty requests.
    let pipe = OpenOptions::new()
        .read(true)
        .write(true)
        .open(name)
        .map_err(|e| {
            if e.raw_os_error() == Some(231) {
                "service_busy"
            } else {
                "service_unavailable"
            }
        })?;
    let mut pid = 0;
    // SAFETY: pipe owns the live handle; the PID output is writable.
    if unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut pid) } == 0
        || pid != grant.pid
    {
        return Err("instance_mismatch");
    }
    // SAFETY: a successful OpenProcess returns a unique owned handle.
    let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if raw.is_null() {
        return Err("identity_unavailable");
    }
    let process = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut times = [FILETIME::default(); 4];
    let [created, exit, kernel, user] = &mut times;
    let mut buffer = vec![0u16; 32768];
    let mut len = buffer.len() as u32;
    // SAFETY: the handle remains owned, FILETIMEs are disjoint, and len is the buffer capacity.
    unsafe {
        if GetProcessTimes(process.as_raw_handle(), created, exit, kernel, user) == 0
            || QueryFullProcessImageNameW(process.as_raw_handle(), 0, buffer.as_mut_ptr(), &mut len)
                == 0
        {
            return Err("identity_unavailable");
        }
    }
    let start = (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
    let image = PathBuf::from(OsString::from_wide(&buffer[..len as usize]));
    if start != grant.started || image.canonicalize().ok().as_ref() != Some(&grant.driver) {
        return Err("instance_mismatch");
    }
    Ok(())
}
