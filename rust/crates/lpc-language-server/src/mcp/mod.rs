//! Line-delimited MCP stdio. Protocol I/O remains responsive while the single
//! analysis worker builds or queries the saved-file snapshot.
mod project;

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
use project::{Definition, Project};
use serde_json::{Value, json};

const VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_FRAME: u64 = 1024 * 1024;

fn tool() -> Value {
    json!({
        "name":"lpc_definition",
        "description":"Find static LPC definitions in the saved project snapshot. Paths are project-relative with / separators. Lines and UTF-16 columns start at 1. Restart after editing files.",
        "annotations":{"readOnlyHint":true,"openWorldHint":false},
        "inputSchema":{"type":"object","additionalProperties":false,
            "required":["file","line","column"],
            "properties":{
                "file":{"type":"string","minLength":1},
                "line":{"type":"integer","minimum":1},
                "column":{"type":"integer","minimum":1},
                "cursor":{"type":"string"}
            }}
    })
}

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

struct Job {
    id: Value,
    args: Definition,
    cancel: Arc<AtomicU64>,
}

type Pending = Arc<Mutex<HashMap<String, Arc<AtomicU64>>>>;

fn worker(mut project: Project, jobs: mpsc::Receiver<Job>, pending: Pending) {
    for job in jobs {
        if job.cancel.load(Ordering::Acquire) != 0 {
            continue;
        }
        let result = project.definition(job.args, Arc::clone(&job.cancel));
        let mut active = pending.lock().unwrap();
        if job.cancel.load(Ordering::Acquire) != 0 {
            continue;
        }
        active.remove(&job.id.to_string());
        drop(active);
        let failed = result.is_err();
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
    pending: Pending,
    queue: mpsc::SyncSender<Job>,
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
                    if let Some(token) = self
                        .pending
                        .lock()
                        .unwrap()
                        .remove(&params["requestId"].to_string())
                    {
                        token.store(1, Ordering::Release);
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
                response(id, json!({"tools":[tool()]}))
            }
            "tools/list" => error(id, -32602, "Invalid cursor"),
            "tools/call" => {
                if params["name"] != "lpc_definition" {
                    return error(id, -32602, "Unknown tool");
                }
                let Ok(args) = serde_json::from_value(params["arguments"].clone()) else {
                    return error(id, -32602, "Invalid definition arguments");
                };
                let mut active = self.pending.lock().unwrap();
                let key = id.to_string();
                if active.contains_key(&key) {
                    return error(id, -32600, "Duplicate request id");
                }
                let cancel = Arc::new(AtomicU64::new(0));
                active.insert(key.clone(), Arc::clone(&cancel));
                if self
                    .queue
                    .try_send(Job {
                        id: id.clone(),
                        args,
                        cancel,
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
    let (queue, jobs) = mpsc::sync_channel(32);
    let mut session = Session {
        phase: Phase::New,
        pending: Arc::clone(&pending),
        queue,
    };
    let worker = thread::Builder::new()
        .name("mcp-analysis".into())
        .spawn(move || worker(Project::new(root), jobs, pending))?;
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
    for token in session.pending.lock().unwrap().values() {
        token.store(1, Ordering::Release);
    }
    drop(session);
    worker
        .join()
        .map_err(|_| anyhow::anyhow!("MCP analysis worker failed"))?;
    Ok(())
}
