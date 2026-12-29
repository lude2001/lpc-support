//! Session ownership, independent pause supervision and asynchronous dev_test.
mod schema;
pub mod session;
mod wire;
use super::{
    Action, DebugConfig, INSTANCE_ALIAS, ProjectConfig, Runtime, alias, check_service,
    relative_path, validate_project_file,
};
use serde_json::{Value, json};
use session::Session;
use std::{
    fs,
    net::{Ipv4Addr, SocketAddr, TcpStream},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, &'static str>;
pub(in crate::mcp) struct Call {
    op: &'static str,
    args: Value,
}
pub(super) fn tools(aliases: &[&String]) -> Vec<Value> {
    schema::tools(aliases)
}
pub(in crate::mcp) fn parse(p: &Value) -> Option<Call> {
    if p["name"] == "lpc_test" && p["arguments"]["session"].is_string() {
        let mut params = p.clone();
        params["arguments"].as_object_mut()?.remove("session");
        super::Call::parse(&params)?;
        return Some(Call {
            op: "test",
            args: p["arguments"].clone(),
        });
    }
    schema::parse(p)
}

fn debug_project(rt: &Runtime, name: &str) -> Result<ProjectConfig> {
    if !alias(name) || name != INSTANCE_ALIAS {
        return Err("debug_not_authorized");
    }
    let project = rt.config().map_err(|_| "debug_not_authorized")?;
    if project.debug.is_none() {
        return Err("debug_not_authorized");
    }
    Ok(project)
}

fn connect(rt: &Runtime, project: &ProjectConfig) -> Result<(TcpStream, PathBuf, Duration)> {
    if !cfg!(windows) {
        return Err("unsupported_platform");
    }
    let cfg = project.debug.as_ref().ok_or("debug_not_authorized")?;
    if cfg.port == 0
        || cfg.token.trim().is_empty()
        || cfg.token.len() > 512
        || !(1..=30).contains(&cfg.pause_seconds)
    {
        return Err("invalid_debug_config");
    }
    let heartbeat = relative_path(&rt.root, &cfg.heartbeat)?;
    if heartbeat != rt.root.join(&cfg.heartbeat) {
        return Err("invalid_heartbeat");
    }
    let text = fs::read_to_string(&project.config).map_err(|_| "invalid_config")?;
    let mut port = None;
    let mut password = false;
    for line in text.lines() {
        let Some((k, v)) = line.split('#').next().unwrap_or("").split_once(':') else {
            continue;
        };
        match k.trim().to_ascii_lowercase().as_str() {
            "debugger address" if v.trim() != "127.0.0.1" => return Err("non_loopback"),
            "debugger port" => port = v.trim().parse::<u16>().ok(),
            "debugger password" => password = !v.trim().is_empty(),
            _ => {}
        }
    }
    if port != Some(cfg.port) || !password {
        return Err("debugger_disabled_or_unprotected");
    }
    // Bind the DAP peer check to the live driver serving this project's compile-service pipe.
    let identity = check_service(&project.service_id)?;
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, cfg.port));
    let socket = TcpStream::connect_timeout(&address, Duration::from_secs(1))
        .map_err(|_| "dap_port_closed")?;
    verify_peer(&socket, &identity, cfg.port)?;
    Ok((socket, heartbeat, Duration::from_secs(cfg.pause_seconds)))
}

#[cfg(windows)]
fn verify_peer(socket: &TcpStream, identity: &super::ServiceIdentity, port: u16) -> Result<()> {
    super::windows::peer(
        identity.pid,
        port,
        socket.local_addr().map_err(|_| "socket_error")?.port(),
    )
}
#[cfg(not(windows))]
fn verify_peer(_: &TcpStream, _: &super::ServiceIdentity, _: u16) -> Result<()> {
    Err("unsupported_platform")
}

#[derive(Default)]
struct State {
    current: Option<Session>,
    last: Value,
    checked: Option<Instant>,
}
impl State {
    fn close(&mut self, reason: &str) {
        if let Some(mut s) = self.current.take() {
            let verified = s.close();
            self.last = json!({
                "session": s.id,
                "attached": false,
                "reason": reason,
                "heartbeatVerified": verified,
                "ok": verified && reason == "disconnected"
            });
            if !verified {
                self.last["alarm"] = json!("resume_unconfirmed_check_driver");
                eprintln!(
                    "DAP disconnected: heartbeat did not advance. Check the development driver immediately."
                );
            }
        }
    }
    fn poll(&mut self, rt: &Runtime) {
        let Some(s) = &mut self.current else { return };
        let mut result = s.pump();
        if self
            .checked
            .is_none_or(|t| t.elapsed() >= Duration::from_millis(400))
        {
            self.checked = Some(Instant::now());
            if debug_project(rt, &s.name)
                .ok()
                .and_then(|p| p.debug)
                .as_ref()
                != Some(&s.debug_cfg)
            {
                result = Err("debug_permission_changed")
            }
        }
        if let Err(reason) = result {
            self.close(reason)
        }
    }
}

#[derive(Clone, Default)]
pub(in crate::mcp) struct Controller {
    state: Arc<Mutex<State>>,
    busy: Arc<Mutex<()>>,
    cancel: Arc<AtomicU64>,
}
impl Controller {
    pub(in crate::mcp) fn supervise(&self, rt: Runtime) -> thread::JoinHandle<()> {
        let state = Arc::downgrade(&self.state);
        let cancel = self.cancel.clone();
        thread::spawn(move || {
            loop {
                thread::sleep(Duration::from_millis(20));
                let Some(state) = state.upgrade() else { break };
                let mut st = state.lock().unwrap();
                match cancel.swap(0, Ordering::AcqRel) {
                    2 => {
                        st.close("client_exit");
                        break;
                    }
                    1 => st.close("cancelled"),
                    _ => st.poll(&rt),
                }
            }
        })
    }
    pub(in crate::mcp) fn cancel(&self, exit: bool) {
        self.cancel
            .fetch_max(if exit { 2 } else { 1 }, Ordering::Release);
    }
    pub(in crate::mcp) fn run(&self, rt: &Runtime, call: super::Call, cancel: &AtomicU64) -> Value {
        let mut state = self.state.lock().unwrap();
        state.poll(rt);
        if let Some(s) = &state.current {
            if s.paused() {
                return failure("driver_paused");
            }
            if call.action == Action::Test && s.name == call.instance {
                return failure("use_async_test_with_session");
            }
        }
        let Ok(_guard) = self.busy.try_lock() else {
            return failure("runtime_busy");
        };
        drop(state);
        rt.execute(call, cancel)
    }
    pub(in crate::mcp) fn execute(&self, rt: &Runtime, call: Call, cancel: &AtomicU64) -> Value {
        let mut state = self.state.lock().unwrap();
        state.poll(rt);
        let result = self.invoke(&mut state, rt, call);
        if cancel.load(Ordering::Acquire) != 0 {
            state.close("cancelled")
        }
        match result {
            Ok(mut v) => {
                if v.get("ok").is_none() {
                    v["ok"] = json!(true)
                }
                v
            }
            Err(reason) => {
                if matches!(
                    reason,
                    "dap_disconnected"
                        | "dap_timeout"
                        | "dap_protocol_error"
                        | "heartbeat_timeout"
                        | "pause_timeout"
                ) {
                    state.close(reason);
                    if state.last["reason"] == reason {
                        return state.last.clone();
                    }
                }
                failure(reason)
            }
        }
    }
    fn invoke(&self, state: &mut State, rt: &Runtime, call: Call) -> Result<Value> {
        let a = &call.args;
        if call.op == "attach" {
            if state.current.is_some() {
                return Err("session_busy");
            }
            let _guard = self.busy.try_lock().map_err(|_| "runtime_busy")?;
            let name = a["instance"].as_str().ok_or("invalid_instance")?;
            let project = debug_project(rt, name)?;
            let s = Session::open(rt, name, project)?;
            let result = s.status();
            state.current = Some(s);
            return Ok(result);
        }
        if call.op == "debug_status" && a["session"] == state.last["session"] {
            return Ok(state.last.clone());
        }
        let s = state
            .current
            .as_mut()
            .filter(|s| a["session"] == s.id)
            .ok_or("invalid_session")?;
        if call.op == "disconnect" {
            state.close("disconnected");
            return Ok(state.last.clone());
        }
        let current_project = debug_project(rt, &s.name)?;
        if current_project.debug.as_ref() != Some(&s.debug_cfg) {
            state.close("debug_permission_changed");
            return Err("debug_permission_changed");
        }
        if call.op == "test" {
            if s.paused() {
                return Err("driver_paused");
            }
            if a["instance"] != s.name || !current_project.allow.contains(&Action::Test) {
                return Err("not_authorized");
            }
            let call = super::Call {
                action: Action::Test,
                instance: s.name.clone(),
                file: a["file"].as_str().unwrap().to_string(),
            };
            current_project.prepare_compile(&call)?;
            return s.start_test(rt.clone(), call, self.busy.clone());
        }
        s.request(rt, call)
    }
}
fn failure(reason: &str) -> Value {
    json!({"ok":false,"reason":reason})
}
