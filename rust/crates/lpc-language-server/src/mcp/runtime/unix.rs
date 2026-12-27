use super::Launch;
use std::{
    fs,
    os::unix::fs::{FileTypeExt, MetadataExt},
    os::unix::net::UnixStream,
    path::PathBuf,
};

fn endpoint(id: &str) -> PathBuf {
    let root = std::env::var_os("XDG_RUNTIME_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    root.join(format!("fluffos-lpccp-{}", unsafe { libc::geteuid() }))
        .join(format!("{id}.sock"))
}

fn process_path(pid: u32) -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        return fs::canonicalize(format!("/proc/{pid}/exe")).ok();
    }
    #[cfg(target_os = "macos")]
    {
        let mut buffer = vec![0u8; 4096];
        let length = unsafe {
            libc::proc_pidpath(
                pid as libc::c_int,
                buffer.as_mut_ptr().cast(),
                buffer.len() as libc::uint32_t,
            )
        };
        if length <= 0 || length as usize >= buffer.len() {
            return None;
        }
        buffer.truncate(length as usize);
        return PathBuf::from(String::from_utf8(buffer).ok()?)
            .canonicalize()
            .ok();
    }
    #[allow(unreachable_code)]
    None
}

fn verify_process(grant: &Launch) -> Result<(), &'static str> {
    if grant.pid == 0 || unsafe { libc::kill(grant.pid as libc::pid_t, 0) } != 0 {
        return Err("instance_mismatch");
    }
    if process_path(grant.pid).as_deref() != Some(grant.driver.as_path()) {
        return Err("instance_mismatch");
    }
    let _ = grant.started;
    Ok(())
}

pub(super) fn check(grant: &Launch) -> Result<(), &'static str> {
    if grant.verify_identity {
        verify_process(grant)?;
    }
    let path = endpoint(&grant.id);
    let metadata = fs::metadata(&path).map_err(|_| "service_unavailable")?;
    if !metadata.file_type().is_socket() || metadata.uid() != unsafe { libc::geteuid() } {
        return Err("instance_mismatch");
    }
    UnixStream::connect(&path).map_err(|_| "service_unavailable")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::endpoint;

    #[test]
    fn endpoint_is_per_user_and_uses_socket_suffix() {
        let value = endpoint("0123456789abcdef");
        assert!(value.to_string_lossy().contains("fluffos-lpccp-"));
        assert!(value.to_string_lossy().ends_with("0123456789abcdef.sock"));
    }
}
