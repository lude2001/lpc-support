use super::ServiceIdentity;
use std::{
    fs::OpenOptions,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
};
use windows_sys::Win32::{
    Foundation::FILETIME,
    System::{
        Pipes::GetNamedPipeServerProcessId,
        Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    },
};

pub(super) fn check(service_id: &str) -> Result<ServiceIdentity, &'static str> {
    let name = format!(r"\\.\pipe\fluffos-lpccp-{service_id}");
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
    if unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut pid) } == 0 || pid == 0 {
        return Err("instance_mismatch");
    }
    let started = process_start_time(pid)?;
    Ok(ServiceIdentity { pid, started })
}

fn process_start_time(pid: u32) -> Result<u64, &'static str> {
    // SAFETY: a successful OpenProcess returns a unique owned handle.
    let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if raw.is_null() {
        return Err("identity_unavailable");
    }
    let process = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut times = [FILETIME::default(); 4];
    let [created, exit, kernel, user] = &mut times;
    // SAFETY: the handle remains owned and FILETIMEs are disjoint.
    unsafe {
        if GetProcessTimes(process.as_raw_handle(), created, exit, kernel, user) == 0 {
            return Err("identity_unavailable");
        }
    }
    Ok((u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime))
}

// Verify the server half of this exact loopback connection before sending credentials.
pub(super) fn peer(pid: u32, port: u16, client: u16) -> Result<(), &'static str> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_ALL,
    };
    let mut bytes = 0;
    // SAFETY: null buffer requests the required size for the IPv4 table.
    unsafe {
        GetExtendedTcpTable(
            std::ptr::null_mut(),
            &mut bytes,
            0,
            2,
            TCP_TABLE_OWNER_PID_ALL,
            0,
        )
    };
    if !(4..=16_777_216).contains(&bytes) {
        return Err("identity_unavailable");
    }
    let mut buf = vec![0u32; bytes.div_ceil(4) as usize + 1024];
    bytes = (buf.len() * 4) as u32;
    // SAFETY: buffer is DWORD-aligned and bytes covers only initialized storage.
    if unsafe {
        GetExtendedTcpTable(
            buf.as_mut_ptr().cast(),
            &mut bytes,
            0,
            2,
            TCP_TABLE_OWNER_PID_ALL,
            0,
        )
    } != 0
    {
        return Err("identity_unavailable");
    }
    let count = buf[0] as usize;
    if count > (buf.len() - 1) * 4 / size_of::<MIB_TCPROW_OWNER_PID>() {
        return Err("identity_unavailable");
    }
    // SAFETY: the IPv4 rows consist solely of DWORDs following the count. Bounds checked above.
    let rows = unsafe {
        std::slice::from_raw_parts(buf[1..].as_ptr().cast::<MIB_TCPROW_OWNER_PID>(), count)
    };
    let local = u32::from_ne_bytes([127, 0, 0, 1]);
    if rows.iter().any(|r| {
        r.dwState == 5
            && r.dwLocalAddr == local
            && r.dwRemoteAddr == local
            && r.dwLocalPort as u16 == port.to_be()
            && r.dwRemotePort as u16 == client.to_be()
            && r.dwOwningPid == pid
    }) {
        Ok(())
    } else {
        Err("dap_busy_or_instance_mismatch")
    }
}
