//! Editor DAP endpoint. Never relay arbitrary requests or client-supplied credentials.
use super::super::grant;
use super::*;
use std::{
    io::{self, Write},
    path::Path,
    sync::mpsc,
};

fn relative(root: &Path, local: &str) -> Result<String> {
    let path = Path::new(local);
    if !path.is_absolute() {
        return Err("invalid_target");
    }
    let path = path.canonicalize().map_err(|_| "source_unavailable")?;
    let name = path
        .strip_prefix(root)
        .map_err(|_| "wrong_workspace")?
        .to_str()
        .ok_or("invalid_target")?
        .replace('\\', "/");
    source(root, &name)?;
    Ok(name)
}

fn source(root: &Path, driver: &str) -> Result<PathBuf> {
    let name = driver.strip_prefix('/').unwrap_or(driver);
    if !safe_name(name) || ![".c", ".lpc", ".h"].iter().any(|s| name.ends_with(s)) {
        return Err("invalid_target");
    }
    let file = relative_path(root, name).map_err(|_| "source_unavailable")?;
    if file != root.join(name) {
        return Err("invalid_target");
    }
    Ok(file)
}

fn display(path: &Path) -> String {
    let s = path.to_string_lossy();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_owned()
}

fn map_source(root: &Path, v: &mut Value) {
    if let Some(path) = v["source"]["path"].as_str() {
        match source(root, path) {
            Ok(local) => {
                v["source"]["path"] = json!(display(&local));
                v["source"]["sourceReference"] = json!(0);
            }
            Err(_) => {
                v["source"] =
                    json!({"name":"[LPC source unavailable]","presentationHint":"deemphasize"});
            }
        }
    }
}
fn caps(chinese: bool) -> Value {
    let (all, uncaught) = if chinese {
        ("全部 LPC 错误", "未捕获的 LPC 错误")
    } else {
        ("All LPC errors", "Uncaught LPC errors")
    };
    json!({"supportsConfigurationDoneRequest":true,"supportsConditionalBreakpoints":true,
        "supportsHitConditionalBreakpoints":true,"supportsLogPoints":true,"supportsEvaluateForHovers":true,
        "supportsExceptionInfoRequest":true,"supportsDelayedStackTraceLoading":true,
        "exceptionBreakpointFilters":[{"filter":"all","label":all},{"filter":"uncaught","label":uncaught}]})
}

fn message(reason: &str, zh: bool) -> String {
    let (en, cn) = match reason {
        "dap_busy_or_unsupported" | "dap_busy_or_instance_mismatch" => (
            "Driver busy or identity mismatch. Disconnect the previous debugger before attaching.",
            "调试器占用或实例身份不符。请先断开原调试器。",
        ),
        "debug_not_authorized" => (
            "Check the project's MCP debug declaration and the current driver configuration.",
            "请检查项目 MCP 调试声明和当前 driver 配置。",
        ),
        "unsupported_driver" | "dap_port_closed" | "debugger_disabled_or_unprotected" => (
            "Use a DAP-capable FluffOS build with a protected loopback debugger port.",
            "请使用支持 DAP 的 FluffOS 构建并启用带密码的回环调试端口。",
        ),
        "resume_unconfirmed" => (
            "Check the driver immediately. Heartbeat did not advance.",
            "心跳没有恢复，请立即检查开发服。",
        ),
        _ => ("LPC debugger request failed", "LPC 调试请求失败"),
    };
    format!("{} ({reason})", if zh { cn } else { en })
}

impl Session {
    fn editor(&mut self, rt: &Runtime, cmd: &str, mut a: Value) -> Result<Value> {
        match cmd {
            "configurationDone" => Ok(json!({})),
            "setBreakpoints" => {
                let file = relative(
                    &rt.root,
                    a["source"]["path"].as_str().ok_or("invalid_target")?,
                )?;
                if !self
                    .grant
                    .directories
                    .iter()
                    .any(|d| safe_name(d) && Path::new(&file).starts_with(d))
                {
                    return Err("outside_allowed_directory");
                }
                let items = a["breakpoints"].as_array().ok_or("invalid_breakpoints")?;
                if items.len() > 100 {
                    return Err("breakpoint_limit");
                }
                for item in items {
                    if !item["line"]
                        .as_u64()
                        .is_some_and(|n| n > 0 && n <= i32::MAX as u64)
                    {
                        return Err("invalid_breakpoints");
                    }
                    for (key, cap) in [
                        ("condition", "supportsConditionalBreakpoints"),
                        ("hitCondition", "supportsHitConditionalBreakpoints"),
                        ("logMessage", "supportsLogPoints"),
                    ] {
                        if let Some(s) = item[key].as_str() {
                            if self.caps[cap] != true || s.len() > 512 {
                                return Err("unsupported_capability");
                            }
                            if key == "condition" {
                                schema::expression(s)?
                            }
                            if key == "logMessage" {
                                schema::log_template(s)?
                            }
                        }
                    }
                }
                self.dap(
                    cmd,
                    json!({"source":{"path":format!("/{file}")},"breakpoints":items}),
                )
            }
            "stackTrace" => {
                let mut body = self.dap(cmd, a)?;
                if let Some(frames) = body["stackFrames"].as_array_mut() {
                    for f in frames {
                        map_source(&rt.root, f)
                    }
                }
                Ok(body)
            }
            "evaluate" => {
                let expr = a["expression"].as_str().ok_or("unsafe_expression")?;
                if !self.paused() || expr.len() > 512 {
                    return Err("unsafe_expression");
                }
                schema::expression(expr)?;
                self.dap(cmd, a)
            }
            "variables" => {
                let mut body = self.dap(cmd, a)?;
                self.variables(&mut body);
                Ok(body)
            }
            "threads" | "scopes" | "pause" | "setExceptionBreakpoints" | "exceptionInfo" => {
                self.dap(cmd, a)
            }
            "continue" | "next" | "stepIn" | "stepOut" => {
                let prev = pulse(&self.heartbeat);
                let body = self.dap(cmd, a)?;
                self.invalidate();
                self.wait_progress(prev)?;
                Ok(body)
            }
            "lpc/objects" => {
                if !a.is_object() {
                    return Err("invalid_page");
                }
                a["count"] = json!(a["count"].as_u64().unwrap_or(50).clamp(1, 100));
                let mut body = self.dap("fluffos_objects", a)?;
                if let Some(objects) = body["objects"].as_array_mut() {
                    for obj in objects {
                        obj["localPath"] = json!(
                            obj["program"]
                                .as_str()
                                .and_then(|p| source(&rt.root, p).ok())
                                .map(|p| display(&p))
                        );
                    }
                }
                Ok(body)
            }
            _ => Err("unsupported_request"),
        }
    }
}

struct Output {
    seq: u64,
    tx: mpsc::SyncSender<Value>,
}
impl Output {
    fn send(&mut self, mut v: Value) -> Result<()> {
        self.seq += 1;
        v["seq"] = json!(self.seq);
        self.tx.try_send(v).map_err(|_| "editor_disconnected")
    }
    fn event(&mut self, name: &str, body: Value) -> Result<()> {
        self.send(json!({"type":"event","event":name,"body":body}))
    }
    fn reply(&mut self, req: &Value, result: Result<Value>, zh: bool) -> Result<()> {
        let mut v = json!({"type":"response","command":req["command"],"request_seq":req["seq"],"success":result.is_ok()});
        match result {
            Ok(body) => v["body"] = body,
            Err(reason) => v["message"] = json!(message(reason, zh)),
        }
        self.send(v)
    }
}

fn serve(
    rt: Runtime,
    name: &str,
    zh: bool,
    out: &mut Output,
    rx: mpsc::Receiver<Value>,
) -> Result<()> {
    let mut active: Option<Session> = None;
    let mut generation = 0;
    let mut checked = Instant::now();
    let mut closing = None;
    let status = (|| -> Result<()> {
        loop {
            if let Some(s) = active.as_mut() {
                s.pump()?;
                if checked.elapsed() >= Duration::from_millis(400) {
                    if grant(&rt, name).as_ref() != Ok(&s.grant) {
                        return Err("debug_permission_changed");
                    }
                    checked = Instant::now();
                }
                while let Some(v) = s.events.pop_front() {
                    if let Some(log) = v.get("log") {
                        out.event("output", json!({"category":"console","output":log}))?
                    }
                    if let Some(bp) = v.get("binding") {
                        let mut bp = bp.clone();
                        map_source(&rt.root, &mut bp);
                        out.event("breakpoint", json!({"reason":"changed","breakpoint":bp}))?
                    }
                }
                if s.paused() && generation != s.generation {
                    generation = s.generation;
                    let mut stop = s.stop.clone();
                    stop["allThreadsStopped"] = json!(true);
                    out.event("stopped", stop)?;
                }
            }
            let req = match rx.recv_timeout(Duration::from_millis(20)) {
                Ok(req) => req,
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(_) => break,
            };
            let cmd = req["command"].as_str().ok_or("invalid_request")?;
            match cmd {
                "initialize" if active.is_none() => out.reply(&req, Ok(caps(zh)), zh)?,
                "attach" if active.is_none() => {
                    match grant(&rt, name).and_then(|g| Session::open(&rt, name, g)) {
                        Ok(s) => active = Some(s),
                        Err(e) => {
                            out.reply(&req, Err(e), zh)?;
                            break;
                        }
                    }
                    out.reply(&req, Ok(json!({})), zh)?;
                    out.event("initialized", json!({}))?;
                    let info = if zh {
                        "已连接。交接时先断开，下一会话需要重新设置断点。"
                    } else {
                        "Attached. Disconnect before handoff and reapply breakpoints in the next session."
                    };
                    out.event(
                        "output",
                        json!({"category":"console","output":format!("{info}\n")}),
                    )?;
                }
                "disconnect" | "terminate" => {
                    closing = Some(req);
                    break;
                }
                _ => {
                    let result = active
                        .as_mut()
                        .ok_or("not_attached")
                        .and_then(|s| s.editor(&rt, cmd, req["arguments"].clone()));
                    if matches!(
                        result,
                        Err("dap_disconnected"
                            | "dap_protocol_error"
                            | "dap_timeout"
                            | "pause_timeout"
                            | "heartbeat_timeout")
                    ) {
                        out.reply(&req, result.clone(), zh)?;
                        result?;
                    } else {
                        out.reply(&req, result, zh)?;
                    }
                }
            }
        }
        Ok(())
    })();
    let verified = active.as_mut().is_none_or(Session::close);
    if let Some(req) = closing {
        out.reply(
            &req,
            if verified {
                Ok(json!({}))
            } else {
                Err("resume_unconfirmed")
            },
            zh,
        )?;
    }
    if !verified {
        return Err("resume_unconfirmed");
    }
    status
}

pub fn run(root: PathBuf, name: String, zh: bool) -> anyhow::Result<()> {
    let runtime = Runtime::new(root.canonicalize()?);
    let (tx, rx) = mpsc::sync_channel(32);
    thread::spawn(move || {
        let mut input = io::stdin().lock();
        while let Some(req) = wire::frame(&mut input) {
            if tx.send(req).is_err() {
                break;
            }
        }
    });
    let (tx, output) = mpsc::sync_channel::<Value>(64);
    let writer = thread::spawn(move || {
        let mut stdout = io::stdout().lock();
        for msg in output {
            let data = msg.to_string();
            if write!(stdout, "Content-Length: {}\r\n\r\n{}", data.len(), data)
                .and_then(|_| stdout.flush())
                .is_err()
            {
                break;
            }
        }
    });
    let mut out = Output { seq: 0, tx };
    if let Err(reason) = serve(runtime, &name, zh, &mut out, rx) {
        let error = message(reason, zh);
        eprintln!("{error}");
        let _ = out.event(
            "output",
            json!({"category":"stderr","output":format!("{error}\n")}),
        );
    }
    let _ = out.event("terminated", json!({}));
    drop(out);
    let _ = writer.join();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bidirectional_mapping_is_bound_to_the_authorized_root() {
        let dir = std::env::temp_dir().join(format!(
            "lpc-editor-path-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        for name in ["first", "second"] {
            fs::create_dir_all(dir.join(name)).unwrap();
        }
        let root = dir.join("first");
        for name in ["中文 a.c", "other.lpc", "inc.h"] {
            let here = root.join(name);
            let other = dir.join("second").join(name);
            fs::write(&here, "").unwrap();
            fs::write(&other, "").unwrap();
            assert_eq!(relative(&root, &display(&here)).unwrap(), name);
            assert_eq!(source(&root, &format!("/{name}")).unwrap(), here);
            assert!(relative(&root, &display(&other)).is_err());
        }
        for name in [
            "../second/inc.h",
            "C:/other/inc.h",
            "//other/inc.h",
            "/missing.c",
        ] {
            assert!(source(&root, name).is_err());
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
