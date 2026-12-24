use std::{
    io::Read,
    process::{Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::{Duration, Instant},
};

const LIMIT: u64 = 256 * 1024;

pub(super) struct Output {
    pub code: i32,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

fn drain(reader: impl Read) -> std::io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    reader.take(LIMIT + 1).read_to_end(&mut bytes)?;
    Ok(bytes)
}

pub(super) fn run(
    mut cmd: Command,
    timeout: Duration,
    cancel: &AtomicU64,
) -> Result<Output, &'static str> {
    let start = Instant::now();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "spawn_failed")?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let out = thread::spawn(move || drain(stdout));
    let err = thread::spawn(move || drain(stderr));
    let status = loop {
        if cancel.load(Ordering::Acquire) != 0 {
            break Err("cancelled");
        }
        if start.elapsed() >= timeout {
            break Err("timeout");
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Err(_) => break Err("wait_failed"),
            Ok(None) => thread::sleep(Duration::from_millis(10)),
        }
    };
    if status.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let stdout = out.join().ok().and_then(Result::ok);
    let stderr = err.join().ok().and_then(Result::ok);
    let code = status?.code().ok_or("abnormal_exit")?;
    let stdout = stdout.ok_or("read_failed")?;
    let stderr = stderr.ok_or("read_failed")?;
    if stdout.len() + stderr.len() > LIMIT as usize {
        return Err("output_limit");
    }
    Ok(Output {
        code,
        stdout,
        stderr,
    })
}
