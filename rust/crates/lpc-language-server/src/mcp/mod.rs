//! Line-delimited MCP stdio. Protocol I/O remains responsive while the single
//! analysis worker builds or queries the saved-file snapshot.
mod project;
mod query;
mod runtime;
use runtime::debug;
pub use runtime::debug::session::editor::run as run_editor;
mod watch;

use std::{
    collections::HashMap,
    io::{self, BufRead, Read, Write},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    thread,
};

use anyhow::Result;
use project::Project;
use query::{Query, tools};
use serde_json::{Value, json};

const VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_FRAME: u64 = 1024 * 1024;

fn write(value: Value) -> io::Result<()> {
    let mut out = io::stdout().lock();
    writeln!(out, "{value}")?;
    out.flush()
}

fn error(id: &Value, code: i32, message: &str) -> io::Result<()> {
    write(json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}}))
}

fn response(id: &Value, result: Value) -> io::Result<()> {
    write(json!({"jsonrpc":"2.0","id":id,"result":result}))
}

enum Operation {
    Static(Query),
    Runtime(runtime::Call),
    Debug(debug::Call),
}

struct Job {
    id: Value,
    args: Operation,
    cancel: Arc<AtomicU64>,
    progress: Option<Value>,
}

struct Request {
    token: Arc<AtomicU64>,
    runtime: bool,
}
type Pending = Arc<Mutex<HashMap<String, Request>>>;

fn worker(
    root: PathBuf,
    runtime: runtime::Runtime,
    debug: debug::Controller,
    jobs: mpsc::Receiver<Job>,
    pending: Pending,
) {
    let mut project = Project::new(root);
    for job in jobs {
        if job.cancel.load(Ordering::Acquire) != 0 {
            continue;
        }
        let result = match job.args {
            Operation::Runtime(call) => Ok(debug.run(&runtime, call, &job.cancel)),
            Operation::Debug(call) => Ok(debug.execute(&runtime, call, &job.cancel)),
            Operation::Static(query) => {
                project.execute(query, Arc::clone(&job.cancel), |step, state| {
                    if let Some(token) = &job.progress
                        && job.cancel.load(Ordering::Acquire) == 0
                    {
                        let _ = write(json!({"jsonrpc":"2.0","method":"notifications/progress",
                    "params":{"progressToken":token,"progress":step,"total":3,"message":state}}));
                    }
                })
            }
        };
        let mut active = pending.lock().unwrap();
        if job.cancel.load(Ordering::Acquire) != 0 {
            continue;
        }
        active.remove(&job.id.to_string());
        drop(active);
        let failed = result.as_ref().map_or(true, |value| value["ok"] == false);
        let data = result.unwrap_or_else(|reason| json!({"status":"error","reason":reason}));
        let reply = json!({"content":[{"type":"text","text":data.to_string()}],
            "structuredContent":data,"isError":failed});
        if response(&job.id, reply).is_err() {
            break;
        }
    }
}

#[derive(PartialEq)]
enum Phase {
    New,
    Initialized,
    Ready,
}

struct Session {
    phase: Phase,
    runtime: runtime::Runtime,
    pending: Pending,
    queue: mpsc::SyncSender<Job>,
    debug_queue: mpsc::SyncSender<Job>,
    debug: debug::Controller,
}

impl Session {
    fn dispatch(&mut self, msg: Value) -> io::Result<()> {
        let id = &msg["id"];
        let params = &msg["params"];
        let Some(method) = msg["method"].as_str() else {
            return error(&Value::Null, -32600, "Invalid request");
        };
        if msg["jsonrpc"] != "2.0" {
            return error(&Value::Null, -32600, "Invalid request");
        }
        if msg.get("id").is_none() {
            match method {
                "notifications/initialized" if self.phase == Phase::Initialized => {
                    self.phase = Phase::Ready
                }
                "notifications/cancelled" => {
                    if let Some(request) = self
                        .pending
                        .lock()
                        .unwrap()
                        .remove(&params["requestId"].to_string())
                    {
                        request.token.store(1, Ordering::Release);
                        if request.runtime {
                            self.debug.cancel(false);
                        }
                    }
                }
                _ => {}
            }
            return Ok(());
        }
        if !(id.is_string() || id.is_i64() || id.is_u64()) {
            return error(&Value::Null, -32600, "Invalid request id");
        }
        if msg.get("params").is_some() && !params.is_object() {
            return error(id, -32602, "Expected an object");
        }
        match method {
            "ping" => response(id, json!({})),
            "initialize" if self.phase == Phase::New => {
                let Some(version) = params["protocolVersion"].as_str() else {
                    return error(id, -32602, "Missing protocolVersion");
                };
                if !params["capabilities"].is_object()
                    || !params["clientInfo"]["name"].is_string()
                    || !params["clientInfo"]["version"].is_string()
                {
                    return error(id, -32602, "Invalid client metadata");
                }
                let version = if VERSIONS.contains(&version) {
                    version
                } else {
                    VERSIONS[0]
                };
                self.phase = Phase::Initialized;
                response(
                    id,
                    json!({"protocolVersion":version,"capabilities":{"tools":{}},
                    "serverInfo":{"name":"lpc-language-server","version":env!("CARGO_PKG_VERSION")}}),
                )
            }
            "initialize" => error(id, -32600, "Already initialized"),
            _ if self.phase != Phase::Ready => error(id, -32002, "Server not initialized"),
            "tools/list" if params.get("cursor").is_none() => {
                let mut available = tools();
                available.extend(self.runtime.tools());
                response(id, json!({"tools":available}))
            }
            "tools/list" => error(id, -32602, "Invalid cursor"),
            "tools/call" => {
                let Some(args) = Query::parse(params)
                    .map(Operation::Static)
                    .or_else(|| runtime::Call::parse(params).map(Operation::Runtime))
                    .or_else(|| debug::parse(params).map(Operation::Debug))
                else {
                    return error(id, -32602, "Unknown tool or invalid arguments");
                };
                let mut active = self.pending.lock().unwrap();
                let key = id.to_string();
                if active.contains_key(&key) {
                    return error(id, -32600, "Duplicate request id");
                }
                let cancel = Arc::new(AtomicU64::new(0));
                active.insert(
                    key.clone(),
                    Request {
                        token: Arc::clone(&cancel),
                        runtime: !matches!(args, Operation::Static(_)),
                    },
                );
                let queue = if matches!(args, Operation::Debug(_)) {
                    &self.debug_queue
                } else {
                    &self.queue
                };
                if queue
                    .try_send(Job {
                        id: id.clone(),
                        args,
                        cancel,
                        progress: params
                            .pointer("/_meta/progressToken")
                            .filter(|v| v.is_number() || v.is_string())
                            .cloned(),
                    })
                    .is_err()
                {
                    active.remove(&key);
                    return error(id, -32000, "Analysis worker unavailable");
                }
                Ok(())
            }
            _ => error(id, -32601, "Method not found"),
        }
    }
}

pub fn run(root: PathBuf) -> Result<()> {
    let root = root
        .canonicalize()
        .map_err(|_| anyhow::anyhow!("Invalid project root"))?;
    anyhow::ensure!(
        root.is_dir() && root.to_str().is_some(),
        "Invalid project root"
    );
    let pending = Pending::default();
    let runtime = runtime::Runtime::new(root.clone());
    let (queue, jobs) = mpsc::sync_channel(32);
    let debug = debug::Controller::default();
    let supervisor = debug.supervise(runtime.clone());
    let (debug_queue, debug_jobs) = mpsc::sync_channel(16);
    let debug_worker = {
        let (root, runtime, debug, pending) = (
            root.clone(),
            runtime.clone(),
            debug.clone(),
            pending.clone(),
        );
        thread::Builder::new()
            .name("mcp-debug".into())
            .spawn(move || worker(root, runtime, debug, debug_jobs, pending))?
    };
    let mut session = Session {
        debug_queue,
        debug: debug.clone(),
        phase: Phase::New,
        runtime: runtime.clone(),
        pending: Arc::clone(&pending),
        queue,
    };
    let worker = thread::Builder::new()
        .name("mcp-analysis".into())
        .spawn(move || worker(root, runtime, debug, jobs, pending))?;
    let mut input = io::stdin().lock();
    let mut frame = Vec::new();
    loop {
        frame.clear();
        let size = input
            .by_ref()
            .take(MAX_FRAME + 1)
            .read_until(b'\n', &mut frame)?;
        if size == 0 {
            break;
        }
        if size as u64 > MAX_FRAME {
            if !frame.ends_with(b"\n") {
                input.skip_until(b'\n')?;
            }
            error(&Value::Null, -32700, "Message too large")?;
            continue;
        }
        match serde_json::from_slice(&frame) {
            Ok(msg) => session.dispatch(msg)?,
            Err(_) => error(&Value::Null, -32700, "Parse error")?,
        }
    }
    for request in session.pending.lock().unwrap().values() {
        request.token.store(1, Ordering::Release);
    }
    session.debug.cancel(true);
    drop(session);
    debug_worker
        .join()
        .map_err(|_| anyhow::anyhow!("MCP debug worker failed"))?;
    supervisor
        .join()
        .map_err(|_| anyhow::anyhow!("DAP watchdog failed"))?;
    worker
        .join()
        .map_err(|_| anyhow::anyhow!("MCP analysis worker failed"))?;
    Ok(())
}
