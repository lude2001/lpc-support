pub(in crate::mcp) mod debug;
mod process;
mod protocol;
#[cfg(test)]
mod tests;
#[cfg(not(windows))]
mod unix;
#[cfg(windows)]
mod windows;

use super::project::relative_path;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Action {
    Compile,
    Test,
    Reload,
}

impl Action {
    fn name(self) -> &'static str {
        match self {
            Self::Compile => "lpc_compile",
            Self::Test => "lpc_test",
            Self::Reload => "lpc_reload",
        }
    }

    fn flags(self) -> &'static [&'static str] {
        match self {
            Self::Compile => &["--compile-only"],
            Self::Test => &["--dev-test", "--compile-only"],
            Self::Reload => &["--reload-loaded"],
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Arguments {
    instance: String,
    file: String,
}

pub(super) struct Call {
    action: Action,
    args: Arguments,
}

impl Call {
    pub fn parse(params: &Value) -> Option<Self> {
        let action = [Action::Compile, Action::Test, Action::Reload]
            .into_iter()
            .find(|a| params["name"] == a.name())?;
        let args: Arguments = serde_json::from_value(params["arguments"].clone()).ok()?;
        if !alias(&args.instance) || args.file.is_empty() || args.file.len() > 1024 {
            return None;
        }
        Some(Self { action, args })
    }
}

fn alias(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

#[derive(Deserialize, PartialEq, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Grant {
    #[serde(default)]
    direct: bool,
    project: PathBuf,
    lpccp: Option<PathBuf>,
    debug: Option<debug::Config>,
    config: PathBuf,
    driver: PathBuf,
    pid: u32,
    started: String,
    directories: Vec<String>,
    allow: Vec<Action>,
    timeout_ms: Option<u64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Policy {
    instances: BTreeMap<String, Grant>,
}

#[derive(Clone)]
pub(super) struct Runtime {
    root: PathBuf,
}

fn outside(root: &Path, path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() {
        return None;
    }
    let path = path.canonicalize().ok()?;
    (path.is_file() && !path.starts_with(root)).then_some(path)
}

fn safe_name(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['\\', ':', '#', '"', '*', '?', '<', '>', '|'])
        && path
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.' | '/' | ' '))
        && path.split('/').all(|part| {
            !part.is_empty() && !part.starts_with(['-', '.']) && !part.ends_with([' ', '.'])
        })
}

impl Grant {
    fn matches(&self, root: &Path) -> bool {
        self.project.is_absolute() && self.project.canonicalize().is_ok_and(|p| p == root)
    }

    fn prepare(&self, root: &Path, call: &Call) -> Result<Launch, &'static str> {
        if !self.matches(root) || !self.allow.contains(&call.action) {
            return Err("not_authorized");
        }
        let file = &call.args.file;
        if !safe_name(file) || !(file.ends_with(".c") || file.ends_with(".lpc")) {
            return Err("invalid_target");
        }
        let path = relative_path(root, file)?;
        if !self.direct {
            if path != root.join(file)
                || !self.directories.iter().any(|d| {
                    safe_name(d)
                        && Path::new(file).starts_with(d)
                        && Path::new(file) != Path::new(d)
                })
            {
                return Err("outside_allowed_directory");
            }
        }
        // FluffOS may select the other suffix during object lookup.
        if path
            .with_extension(if file.ends_with(".c") { "lpc" } else { "c" })
            .exists()
        {
            return Err("ambiguous_target");
        }
        let executable = if self.direct && self.lpccp.as_deref() == Some(Path::new("lpccp")) {
            PathBuf::from("lpccp")
        } else {
            outside(root, self.lpccp.as_deref().ok_or("invalid_lpccp")?)
                .filter(|p| {
                    p.file_name().is_some_and(|s| {
                        if cfg!(windows) {
                            s == "lpccp.exe"
                        } else {
                            s == "lpccp"
                        }
                    })
                })
                .ok_or("invalid_lpccp")?
        };
        let (driver, started, config) = self.identity(root)?;
        let timeout = self.timeout_ms.unwrap_or(15000);
        if !(100..=120000).contains(&timeout) {
            return Err("invalid_timeout");
        }
        let config = config.to_str().ok_or("invalid_config")?;
        let normalized = normalized_service_path(config)?;
        Ok(Launch {
            executable,
            driver,
            pid: self.pid,
            started,
            id: service_id(&normalized),
            request_config: normalized,
            timeout: Duration::from_millis(timeout),
            verify_identity: !self.direct,
        })
    }

    fn identity(&self, root: &Path) -> Result<(PathBuf, u64, PathBuf), &'static str> {
        let driver = if self.direct {
            PathBuf::new()
        } else {
            outside(root, &self.driver).ok_or("invalid_driver")?
        };
        if !self.config.is_absolute() {
            return Err("invalid_config");
        }
        let config = self.config.canonicalize().map_err(|_| "invalid_config")?;
        if !config.is_file() {
            return Err("invalid_config");
        }
        let text = fs::read_to_string(&config).map_err(|_| "invalid_config")?;
        let roots = text
            .lines()
            .filter_map(|line| line.split('#').next()?.split_once(':'))
            .filter(|(key, _)| key.trim().eq_ignore_ascii_case("mudlib directory"))
            .map(|(_, dir)| {
                let path = PathBuf::from(dir.trim());
                if path.is_absolute() {
                    path
                } else {
                    config.parent().unwrap_or(root).join(path)
                }
            })
            .collect::<Vec<_>>();
        let [mudlib] = roots.as_slice() else {
            return Err("invalid_config");
        };
        if !mudlib.is_absolute() || mudlib.canonicalize().ok().as_deref() != Some(root) {
            return Err("project_mismatch");
        }

        let started = if self.direct {
            0
        } else {
            let started = self
                .started
                .parse::<u64>()
                .map_err(|_| "invalid_identity")?;
            if self.pid == 0 || started == 0 {
                return Err("invalid_identity");
            }
            started
        };
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if !self.direct
                && config
                    .metadata()
                    .map_err(|_| "invalid_config")?
                    .last_write_time()
                    > started
            {
                return Err("config_changed_since_start");
            }
        }
        Ok((driver, started, config))
    }
}

fn normalized_service_path(config: &str) -> Result<String, &'static str> {
    let normalized = config
        .strip_prefix(r"\\?\")
        .unwrap_or(config)
        .replace('\\', "/");
    // Keep this aligned with FluffOS normalize_compile_service_path. Windows
    // paths are case-insensitive there. Unix paths retain their original case.
    let normalized = if cfg!(windows) {
        normalized.to_ascii_lowercase()
    } else {
        normalized
    };
    if !normalized.is_ascii() || normalized.starts_with("//") {
        return Err("invalid_config");
    }
    Ok(normalized)
}

// Same config-path identifier as FluffOS compile_service_protocol.h.
fn service_id(path: &str) -> String {
    let id = path.bytes().fold(14695981039346656037u64, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(1099511628211)
    });
    format!("{id:016x}")
}

struct Launch {
    executable: PathBuf,
    driver: PathBuf,
    pid: u32,
    started: u64,
    id: String,
    request_config: String,
    timeout: Duration,
    verify_identity: bool,
}

impl Launch {
    #[cfg(windows)]
    fn check(&self) -> Result<(), &'static str> {
        windows::check(self)
    }
    #[cfg(not(windows))]
    fn check(&self) -> Result<(), &'static str> {
        unix::check(self)
    }
}

impl Runtime {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    fn read(&self) -> Option<Policy> {
        self.direct_policy()
    }

    fn direct_policy(&self) -> Option<Policy> {
        let manifest = self.root.join("lpc-support.json");
        let text = fs::read_to_string(manifest).ok()?;
        if text.len() > 65536 {
            return None;
        }
        let value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
        let mcp = value.get("mcp")?.as_object()?;
        if mcp.get("server")?.as_str()? != "lpc" || mcp.get("transport")?.as_str()? != "stdio" {
            return None;
        }
        let runtime = mcp.get("runtime")?.as_object()?;
        let mut allow = Vec::new();
        if runtime.get("compile").and_then(Value::as_str) == Some("opt-in") {
            allow.push(Action::Compile);
        }
        if runtime.get("test").and_then(Value::as_str) == Some("opt-in") {
            allow.push(Action::Test);
        }
        if runtime.get("reload").and_then(Value::as_str) == Some("explicit") {
            allow.push(Action::Reload);
        }
        if allow.is_empty() {
            return None;
        }
        let config = value
            .get("configHellPath")
            .and_then(Value::as_str)
            .unwrap_or("config.hell");
        let config = self.root.join(config);
        if !config.is_file() {
            return None;
        }
        let local = value.get("compile")?.get("local")?.as_object()?;
        if value.get("compile")?.get("mode")?.as_str()? != "local" {
            return None;
        }
        let lpccp = if local.get("useSystemCommand").and_then(Value::as_bool) == Some(true) {
            PathBuf::from("lpccp")
        } else {
            let path = local.get("lpccpPath")?.as_str()?;
            self.root.join(path)
        };
        let debug = if runtime.get("debug").and_then(Value::as_str) == Some("explicit") {
            mcp.get("debug")
                .and_then(Value::as_object)
                .and_then(|declaration| {
                    let heartbeat = declaration.get("heartbeat")?.as_str()?.to_owned();
                    if !safe_name(&heartbeat) {
                        return None;
                    }
                    let mut port = declaration
                        .get("port")
                        .and_then(Value::as_u64)
                        .map(|value| value as u16)
                        .unwrap_or(0);
                    let mut token = String::new();
                    let config_text = fs::read_to_string(&config).ok()?;
                    for line in config_text.lines() {
                        let Some((key, value)) =
                            line.split('#').next().unwrap_or("").split_once(':')
                        else {
                            continue;
                        };
                        match key.trim().to_ascii_lowercase().as_str() {
                            "debugger port" if port == 0 => {
                                port = value.trim().parse().unwrap_or(0)
                            }
                            "debugger password" => token = value.trim().to_owned(),
                            _ => {}
                        }
                    }
                    (port != 0 && !token.is_empty()).then_some(debug::Config {
                        port,
                        token,
                        heartbeat,
                        pause_seconds: declaration.get("pauseSeconds").and_then(Value::as_u64),
                    })
                })
        } else {
            None
        };
        Some(Policy {
            instances: BTreeMap::from([(
                "project".to_owned(),
                Grant {
                    direct: true,
                    project: self.root.clone(),
                    lpccp: Some(lpccp),
                    debug,
                    config,
                    driver: PathBuf::new(),
                    pid: 0,
                    started: "0".to_owned(),
                    directories: Vec::new(),
                    allow,
                    timeout_ms: Some(15000),
                },
            )]),
        })
    }

    pub fn tools(&self) -> Vec<Value> {
        let Some(policy) = self.read() else {
            return vec![];
        };
        let mut tools = vec![];
        for (action, description) in [
            (
                Action::Compile,
                "Compile a saved, unloaded file on a local development driver. May run initialization. Loaded files are unverified.",
            ),
            (
                Action::Test,
                "Run dev_test on the live object without reloading. The object may predate saved edits.",
            ),
            (
                Action::Reload,
                "Destruct and load a development object. State can be lost. Check behavior separately.",
            ),
        ] {
            let aliases = policy
                .instances
                .iter()
                .filter(|(name, g)| {
                    alias(name) && g.matches(&self.root) && g.allow.contains(&action)
                })
                .map(|(name, _)| name)
                .collect::<Vec<_>>();
            if aliases.is_empty() {
                continue;
            }
            tools.push(json!({"name":action.name(),"description":description,
                "annotations":{"readOnlyHint":false,"destructiveHint":true,"idempotentHint":false},
                "inputSchema":{"type":"object","required":["instance","file"],"additionalProperties":false,
                    "properties":{"instance":{"type":"string","enum":aliases},"file":{"type":"string","minLength":1,"maxLength":1024}}}}));
        }
        let aliases = policy
            .instances
            .iter()
            .filter(|(name, g)| alias(name) && g.matches(&self.root) && g.debug.is_some())
            .map(|(name, _)| name)
            .collect::<Vec<_>>();
        if !aliases.is_empty() {
            if let Some(t) = tools.iter_mut().find(|t| t["name"] == "lpc_test") {
                t["inputSchema"]["properties"]["session"] = json!({"type":"string","description":"Return immediately and poll lpc_debug_status for the result in this attached session."});
            }
            tools.extend(debug::tools(&aliases));
        }
        tools
    }

    pub fn execute(&self, call: Call, cancel: &AtomicU64) -> Value {
        self.timed(call, cancel, Duration::ZERO)
    }
    fn timed(&self, call: Call, cancel: &AtomicU64, extra: Duration) -> Value {
        let start = Instant::now();
        let mut result = json!({"ok":false,"operation":call.action.name(),"instance":call.args.instance,
            "target":null,"phase":"authorize","reason":"","exit_code":null,
            "compile_status":"unknown","test_status":"not_run","diagnostics":[],"runtime_errors":[],
            "state":"not_started","affected":[]});
        if safe_name(&call.args.file) {
            result["target"] = json!(call.args.file);
        }
        if let Err(reason) = self.invoke(&call, cancel, &mut result, extra) {
            result["ok"] = json!(false);
            result["reason"] = json!(reason);
        }
        result["elapsed_ms"] = json!(start.elapsed().as_millis());
        result["status"] = json!(if result["ok"] == true { "ok" } else { "error" });
        if result["state"] == "unknown" {
            result["verification"] = json!("check_state_before_retry");
        }
        result
    }

    fn invoke(
        &self,
        call: &Call,
        cancel: &AtomicU64,
        result: &mut Value,
        extra: Duration,
    ) -> Result<(), &'static str> {
        let policy = self.read().ok_or("not_authorized")?;
        let grant = policy
            .instances
            .get(&call.args.instance)
            .ok_or("not_authorized")?;
        let launch = grant.prepare(&self.root, call)?;
        result["phase"] = json!("connect");
        if launch.verify_identity {
            launch.check()?;
        }
        if cancel.load(Ordering::Acquire) != 0 {
            return Err("cancelled");
        }
        let target = format!("/{}", call.args.file);
        let mut cmd = std::process::Command::new(&launch.executable);
        if let Some(parent) = launch
            .executable
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
        {
            cmd.current_dir(parent);
        }
        cmd.args(call.action.flags());
        if launch.verify_identity {
            cmd.args(["--id", &launch.id, &target]);
        } else {
            cmd.args([&launch.request_config, &target]);
        }
        result["phase"] = json!("execute");
        result["state"] = json!("unknown");
        if call.action == Action::Reload {
            result["affected"] = json!([call.args.file]);
            result["verification"] = json!("behavior_check_required");
        }
        let output = process::run(cmd, launch.timeout + extra, cancel).inspect_err(|_| {
            result["instance_verified"] = json!(if launch.verify_identity {
                launch.check().is_ok()
            } else {
                true
            });
        })?;
        result["exit_code"] = json!(output.code);
        let decoded = protocol::decode(call.action, &target, output, result);
        // Recheck even on a failed reload. Never replay an ambiguous request.
        if launch.verify_identity && launch.check().is_err() {
            result["phase"] = json!("verify");
            result["state"] = json!("unknown");
            return Err("identity_lost");
        }
        result["instance_verified"] = json!(true);
        decoded
    }
}
