use super::ServiceIdentity;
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

pub(super) fn check(service_id: &str) -> Result<ServiceIdentity, &'static str> {
    let path = endpoint(service_id);
    let metadata = fs::metadata(&path).map_err(|_| "service_unavailable")?;
    if !metadata.file_type().is_socket() || metadata.uid() != unsafe { libc::geteuid() } {
        return Err("instance_mismatch");
    }
    UnixStream::connect(&path).map_err(|_| "service_unavailable")?;
    Ok(ServiceIdentity {
        dev: metadata.dev(),
        ino: metadata.ino(),
    })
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
