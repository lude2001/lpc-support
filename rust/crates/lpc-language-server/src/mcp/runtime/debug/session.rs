pub mod editor;
use super::*;
use std::{
    collections::{BTreeMap, HashSet, VecDeque},
    io::Read,
    thread::JoinHandle,
};

fn require_adapter(caps: &Value) -> Result<()> {
    if caps["supportsConfigurationDoneRequest"] != true {
        return Err("unsupported_driver");
    }
    Ok(())
}

static NEXT: AtomicU64 = AtomicU64::new(1);
struct Test {
    cancel: Arc<AtomicU64>,
    worker: JoinHandle<Value>,
    waited: Duration,
}
pub(super) struct Session {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) grant: Grant,
    wire: wire::Wire,
    heartbeat: PathBuf,
    limit: Duration,
    initialized: bool,
    caps: Value,
    stop: Value,
    since: Option<Instant>,
    waited: Duration,
    generation: u64,
    frames: HashSet<u64>,
    refs: HashSet<u64>,
    points: BTreeMap<String, BTreeMap<u64, Value>>,
    events: VecDeque<Value>,
    test: Option<Test>,
    result: Value,
}

fn pulse(path: &PathBuf) -> Option<u64> {
    let mut s = String::new();
    fs::File::open(path)
        .ok()?
        .take(32)
        .read_to_string(&mut s)
        .ok()?;
    s.trim().parse().ok()
}
fn advanced(path: &PathBuf, prev: Option<u64>) -> bool {
    prev.zip(pulse(path)).is_some_and(|(a, b)| b > a)
}
impl Session {
    pub(super) fn open(rt: &Runtime, name: &str, g: Grant) -> Result<Self> {
        let (socket, heartbeat, limit) = connect(rt, &g)?;
        let token = g.debug.as_ref().unwrap().token.clone();
        let mut s = Self {
            id: format!(
                "{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ),
            name: name.to_owned(),
            grant: g,
            wire: wire::Wire::new(socket)?,
            heartbeat,
            limit,
            initialized: false,
            caps: Value::Null,
            stop: Value::Null,
            since: None,
            waited: Duration::ZERO,
            generation: 0,
            frames: HashSet::new(),
            refs: HashSet::new(),
            points: BTreeMap::new(),
            events: VecDeque::new(),
            test: None,
            result: Value::Null,
        };
        s.caps = s
            .dap(
                "initialize",
                json!({"adapterID":"fluffos","linesStartAt1":true,"supportsVariablePaging":true}),
            )
            .map_err(|e| {
                if e == "dap_disconnected" {
                    "dap_busy_or_unsupported"
                } else {
                    e
                }
            })?;
        require_adapter(&s.caps)?;
        s.dap("attach", json!({"token":token}))?;
        s.wait_for(|s| s.initialized)?;
        s.dap("configurationDone", json!({}))?;
        let prev = pulse(&s.heartbeat);
        s.wait_progress(prev)?;
        Ok(s)
    }
    pub(super) fn paused(&self) -> bool {
        self.since.is_some()
    }
    fn invalidate(&mut self) {
        self.refs.clear();
        self.frames.clear();
        self.stop = Value::Null;
        if let Some(t) = self.since.take() {
            self.waited += t.elapsed();
        }
    }
    fn event(&mut self, v: Value) {
        let b = &v["body"];
        match v["event"].as_str() {
            Some("initialized") => self.initialized = true,
            Some("stopped") => {
                self.invalidate();
                self.since = Some(Instant::now());
                self.generation += 1;
                self.stop = json!({"reason":b["reason"],"threadId":b["threadId"],"hitBreakpointIds":b["hitBreakpointIds"]});
            }
            Some("continued") => self.invalidate(),
            Some("output") if b["source"].is_object() => {
                if let Some(text) = b["output"].as_str().filter(|s| !schema::sensitive(s)) {
                    self.events.push_back(
                        json!({"line":b["line"],"log":text.chars().take(512).collect::<String>()}),
                    )
                }
            }
            Some("breakpoint") => self.events.push_back(json!({"binding":b["breakpoint"]})),
            _ => {}
        }
        if self.events.len() > 32 {
            self.events.pop_front();
        }
    }
    fn check_time(&self) -> Result<()> {
        if self.since.is_some_and(|t| t.elapsed() >= self.limit) {
            Err("pause_timeout")
        } else {
            Ok(())
        }
    }
    fn dap(&mut self, cmd: &str, args: Value) -> Result<Value> {
        self.check_time()?;
        self.wire.send(cmd, args)?;
        let start = Instant::now();
        loop {
            self.check_time()?;
            if start.elapsed() > Duration::from_secs(2) {
                return Err("dap_timeout");
            }
            let Some(v) = self.wire.receive(Duration::from_millis(25))? else {
                continue;
            };
            if v["type"] == "event" {
                self.event(v);
                continue;
            }
            if v["command"] != cmd {
                return Err("dap_protocol_error");
            }
            if v["success"] != true {
                return Err(match (cmd, v["message"].as_str()) {
                    ("attach", Some("authentication failed")) => "authentication_failed",
                    ("attach", _) => "master_denied",
                    ("initialize", _) => "unsupported_driver",
                    _ => "dap_rejected",
                });
            }
            return Ok(v["body"].clone());
        }
    }
    fn wait_for(&mut self, done: impl Fn(&Self) -> bool) -> Result<()> {
        let start = Instant::now();
        while !done(self) {
            self.check_time()?;
            if start.elapsed() > Duration::from_secs(3) {
                return Err("dap_timeout");
            }
            if let Some(v) = self.wire.receive(Duration::from_millis(20))? {
                if v["type"] != "event" {
                    return Err("dap_protocol_error");
                }
                self.event(v)
            }
        }
        Ok(())
    }
    fn wait_progress(&mut self, prev: Option<u64>) -> Result<()> {
        self.wait_for(|s| s.paused() || advanced(&s.heartbeat, prev))
            .map_err(|e| {
                if e == "dap_timeout" {
                    "heartbeat_timeout"
                } else {
                    e
                }
            })
    }
    pub(super) fn pump(&mut self) -> Result<()> {
        for _ in 0..64 {
            let Some(v) = self.wire.receive(Duration::ZERO)? else {
                break;
            };
            if v["type"] != "event" {
                return Err("dap_protocol_error");
            }
            self.event(v)
        }
        self.check_time()?;
        if self.test.as_ref().is_some_and(|t| t.worker.is_finished()) {
            let test = self.test.take().unwrap();
            self.result = test.worker.join().map_err(|_| "test_worker_failed")?;
            let total = self.result["elapsed_ms"].as_u64().unwrap_or(0);
            let wait = (self.waited.saturating_sub(test.waited).as_millis() as u64).min(total);
            self.result["debug_wait_ms"] = json!(wait);
            self.result["execution_ms"] = json!(total - wait);
            if self.result["reason"] == "timeout" {
                return Err("test_timeout");
            }
        }
        Ok(())
    }
    pub(super) fn start_test(
        &mut self,
        rt: Runtime,
        call: super::super::Call,
        busy: Arc<Mutex<()>>,
    ) -> Result<Value> {
        if self.test.is_some() {
            return Err("test_running");
        }
        let cancel = Arc::new(AtomicU64::new(0));
        let token = cancel.clone();
        let extra = self.limit + Duration::from_secs(5);
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let worker = thread::spawn(move || {
            let Ok(_lock) = busy.try_lock() else {
                return failure("runtime_busy");
            };
            if tx.send(()).is_err() {
                return failure("cancelled");
            }
            rt.timed(call, &token, extra)
        });
        rx.recv().map_err(|_| "runtime_busy")?;
        self.test = Some(Test {
            worker,
            cancel,
            waited: self.waited,
        });
        self.result = Value::Null;
        Ok(json!({"session":self.id,"testRunning":true}))
    }
    pub(super) fn status(&self) -> Value {
        json!({"instance":self.name,"session":self.id,"attached":true,"paused":self.paused(),"generation":self.generation,"stop":self.stop,
            "pauseSeconds":self.limit.as_secs(),"events":self.events,"testRunning":self.test.is_some(),"test":self.result,
            "capabilities":{"condition":self.caps["supportsConditionalBreakpoints"]==true,"hitCondition":self.caps["supportsHitConditionalBreakpoints"]==true,"logpoint":self.caps["supportsLogPoints"]==true,"paging":self.caps["supportsVariablePaging"]==true}})
    }
    pub(super) fn close(&mut self) -> bool {
        let pending = self.test.take();
        if let Some(test) = &pending {
            test.cancel.store(1, Ordering::Release);
        }
        let prev = pulse(&self.heartbeat);
        // FluffOS detach atomically clears all owned breakpoints, cancels steps and resumes.
        // A hard close also covers a lost acknowledgement or a stuck transport.
        let _ = self
            .wire
            .send("disconnect", json!({"terminateDebuggee":false}));
        let _ = self.wire.receive(Duration::from_millis(150));
        self.wire.shutdown();
        if let Some(test) = pending {
            let _ = test.worker.join();
        }
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(4) {
            thread::sleep(Duration::from_millis(40));
            if advanced(&self.heartbeat, prev) {
                return true;
            }
        }
        false
    }

    fn set(&mut self, file: &str, points: BTreeMap<u64, Value>) -> Result<Value> {
        let result=self.dap("setBreakpoints",json!({"source":{"path":format!("/{file}")},"breakpoints":points.values().collect::<Vec<_>>()}))?;
        if points.is_empty() {
            self.points.remove(file);
        } else {
            self.points.insert(file.to_string(), points);
        }
        Ok(result)
    }
    fn breakpoint(&mut self, rt: &Runtime, op: &str, a: &Value) -> Result<Value> {
        let Some(file) = a["file"].as_str() else {
            if a.get("line").is_some() {
                return Err("file_required");
            }
            for f in self.points.keys().cloned().collect::<Vec<_>>() {
                self.set(&f, BTreeMap::new())?;
            }
            return Ok(json!({"cleared":true}));
        };
        let mut points = self.points.get(file).cloned().unwrap_or_default();
        if op == "clear_breakpoints" {
            if let Some(line) = a["line"].as_u64() {
                points.remove(&line);
            } else {
                points.clear()
            }
        } else {
            if !safe_name(file)
                || ![".c", ".lpc", ".h"].iter().any(|ext| file.ends_with(ext))
                || !self
                    .grant
                    .directories
                    .iter()
                    .any(|d| safe_name(d) && std::path::Path::new(file).starts_with(d))
                || relative_path(&rt.root, file)? != rt.root.join(file)
            {
                return Err("invalid_target");
            }
            if let Some(cond) = a["condition"].as_str() {
                schema::expression(cond)?
            }
            if let Some(log) = a["logMessage"].as_str() {
                schema::log_template(log)?
            }
            let mut point = json!({"line":a["line"]});
            for (key, cap) in [
                ("condition", "supportsConditionalBreakpoints"),
                ("hitCondition", "supportsHitConditionalBreakpoints"),
                ("logMessage", "supportsLogPoints"),
            ] {
                if let Some(value) = a.get(key) {
                    if self.caps[cap] != true {
                        return Err("unsupported_capability");
                    }
                    point[key] = value.clone();
                }
            }
            points.insert(a["line"].as_u64().unwrap(), point);
            if points.len() > 100 || (!self.points.contains_key(file) && self.points.len() >= 64) {
                return Err("breakpoint_limit");
            }
        }
        self.set(file, points)
    }
    fn variables(&mut self, body: &mut Value) {
        if let Some(vars) = body["variables"].as_array_mut() {
            for v in vars {
                if schema::sensitive(v["name"].as_str().unwrap_or("")) {
                    *v = json!({"name":v["name"],"value":"[redacted]","variablesReference":0});
                } else if let Some(id) = v["variablesReference"].as_u64().filter(|n| *n > 0) {
                    self.refs.insert(id);
                }
            }
        }
    }
    pub(super) fn request(&mut self, rt: &Runtime, call: Call) -> Result<Value> {
        let a = &call.args;
        let start = a["start"].as_u64().unwrap_or(0);
        let count = a["count"].as_u64().unwrap_or(30);
        let tid = a["threadId"].as_u64().unwrap_or(1);
        match call.op {
            "debug_status" => return Ok(self.status()),
            "objects" => return self.dap(
                "fluffos_objects",
                json!({"filter":a["filter"].as_str().unwrap_or(""),"start":start,"count":count}),
            ),
            "inspect" => {
                let mut body = self.dap("fluffos_object", json!({"name":a["name"]}))?;
                if let Some(vars) = body["variables"].as_array_mut() {
                    let total = vars.len();
                    *vars = vars
                        .drain(..)
                        .skip(start as usize)
                        .take(count as usize)
                        .collect();
                    body["totalVariables"] = json!(total);
                }
                self.variables(&mut body);
                return Ok(body);
            }
            "breakpoint" | "logpoint" | "clear_breakpoints" => {
                return self.breakpoint(rt, call.op, a);
            }
            _ => {}
        }
        if !self.paused() || a["generation"] != self.generation {
            return Err("stale_pause");
        }
        match call.op {
            "stack" => {
                let threads = self.dap("threads", json!({}))?;
                let mut body = self.dap(
                    "stackTrace",
                    json!({"threadId":tid,"startFrame":start,"levels":count}),
                )?;
                body["threads"] = threads["threads"].clone();
                let frames = body["stackFrames"].as_array().ok_or("dap_protocol_error")?;
                self.frames
                    .extend(frames.iter().filter_map(|f| f["id"].as_u64()));
                if let Some(id) = a["frameId"]
                    .as_u64()
                    .or_else(|| frames.first()?.get("id")?.as_u64())
                {
                    if !self.frames.contains(&id) {
                        return Err("unknown_frame");
                    }
                    let scopes = self.dap("scopes", json!({"frameId":id}))?;
                    if let Some(items) = scopes["scopes"].as_array() {
                        self.refs.extend(
                            items
                                .iter()
                                .filter_map(|v| v["variablesReference"].as_u64()),
                        );
                    }
                    body["scopes"] = scopes["scopes"].clone();
                    body["frameId"] = json!(id);
                }
                Ok(body)
            }
            "variables" => {
                let id = a["variablesReference"].as_u64().unwrap();
                if !self.refs.contains(&id) {
                    return Err("unknown_reference");
                }
                if self.caps["supportsVariablePaging"] != true {
                    return Err("unsupported_capability");
                }
                let mut body = self.dap(
                    "variables",
                    json!({"variablesReference":id,"start":start,"count":count}),
                )?;
                self.variables(&mut body);
                Ok(body)
            }
            "evaluate" => {
                if !self.frames.contains(&a["frameId"].as_u64().unwrap()) {
                    return Err("unknown_frame");
                }
                schema::expression(a["expression"].as_str().unwrap())?;
                let body = self.dap(
                    "evaluate",
                    json!({"expression":a["expression"],"frameId":a["frameId"],"context":"watch"}),
                )?;
                if let Some(id) = body["variablesReference"].as_u64().filter(|n| *n > 0) {
                    self.refs.insert(id);
                }
                Ok(body)
            }
            "step" | "continue" => {
                let cmd = match a["kind"].as_str() {
                    Some("in") => "stepIn",
                    Some("over") => "next",
                    Some("out") => "stepOut",
                    _ => "continue",
                };
                let prev = pulse(&self.heartbeat);
                self.dap(cmd, json!({"threadId":1}))?;
                self.invalidate();
                self.wait_progress(prev)?;
                Ok(self.status())
            }
            _ => Err("unsupported_operation"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unsupported_adapter_fails_before_attach() {
        for caps in [
            Value::Null,
            json!({}),
            json!({"supportsConfigurationDoneRequest":false}),
        ] {
            assert_eq!(require_adapter(&caps), Err("unsupported_driver"));
        }
    }
}
