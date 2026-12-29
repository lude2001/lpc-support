pub(in crate::mcp) mod debug;
mod process;
mod protocol;
#[cfg(test)]
mod tests;
#[cfg(not(windows))]
mod unix;
#[cfg(windows)]
mod windows;

use super::project::{relative_path, validate_path};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};

pub(super) const INSTANCE_ALIAS: &str = "project";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Action {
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

#[derive(Debug, Clone)]
pub(super) struct Call {
    action: Action,
    instance: String,
    file: String,
}

impl Call {
    pub fn parse(params: &Value) -> Option<Self> {
        let action = [Action::Compile, Action::Test, Action::Reload]
            .into_iter()
            .find(|a| params["name"] == a.name())?;
        let args = params["arguments"].as_object()?;
        if args.len() != 2 {
            return None;
        }
        let instance = args.get("instance")?.as_str()?;
        let file = args.get("file")?.as_str()?;
        if !alias(instance) || file.is_empty() || file.len() > 1024 {
            return None;
        }
        Some(Self {
            action,
            instance: instance.to_owned(),
            file: file.to_owned(),
        })
    }
}

pub(super) fn alias(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub(super) fn safe_name(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['\\', ':', '#', '"', '*', '?', '<', '>', '|'])
        && path
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.' | '/' | ' '))
        && path.split('/').all(|part| {
            !part.is_empty() && !part.starts_with(['-', '.']) && !part.ends_with([' ', '.'])
        })
}

/// Shared boundary for all project-relative runtime targets (compile, reload,
/// test, MCP breakpoints/logpoints, and editor DAP breakpoints).
pub(super) fn validate_project_file(
    root: &Path,
    file: &str,
    extensions: &[&str],
) -> Result<PathBuf, &'static str> {
    if !safe_name(file) || !extensions.iter().any(|ext| file.ends_with(ext)) {
        return Err("invalid_target");
    }
    let path = relative_path(root, file).map_err(|_| "invalid_target")?;
    if path != root.join(file) {
        return Err("invalid_target");
    }
    Ok(path)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct DebugConfig {
    pub(super) port: u16,
    pub(super) token: String,
    pub(super) heartbeat: String,
    pub(super) pause_seconds: u64,
}

#[derive(Clone, Debug)]
pub(super) struct ProjectConfig {
    pub(super) root: PathBuf,
    pub(super) config: PathBuf,
    pub(super) request_config: String,
    pub(super) service_id: String,
    pub(super) lpccp: PathBuf,
    pub(super) allow: Vec<Action>,
    pub(super) timeout: Duration,
    pub(super) debug: Option<DebugConfig>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct ServiceIdentity {
    #[cfg(windows)]
    pub(super) pid: u32,
    #[cfg(windows)]
    pub(super) started: u64,
    #[cfg(not(windows))]
    pub(super) dev: u64,
    #[cfg(not(windows))]
    pub(super) ino: u64,
}

pub(super) fn check_service(service_id: &str) -> Result<ServiceIdentity, &'static str> {
    #[cfg(windows)]
    {
        windows::check(service_id)
    }
    #[cfg(not(windows))]
    {
        unix::check(service_id)
    }
}

pub(super) fn check_service_same(
    service_id: &str,
    expected: &ServiceIdentity,
) -> Result<(), &'static str> {
    let current = check_service(service_id)?;
    if current == *expected {
        Ok(())
    } else {
        Err("instance_mismatch")
    }
}

fn normalized_service_path(config: &str) -> Result<String, &'static str> {
    let normalized = config
        .strip_prefix(r"\\?\")
        .unwrap_or(config)
        .replace('\\', "/");
    // Keep this aligned with FluffOS normalize_compile_service_path. Windows
    // paths are case-insensitive there; Unix paths retain their original case.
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

fn resolve_mudlib_config(root: &Path, raw_config: &str) -> Result<(PathBuf, String), &'static str> {
    let normalized_rel = raw_config.replace('\\', "/");
    let rel = normalized_rel.trim_start_matches("./");
    validate_path(rel).map_err(|_| "invalid_config")?;
    let config = relative_path(root, rel).map_err(|_| "invalid_config")?;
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
    Ok((config, text))
}

fn parse_debug_config(
    declaration: &serde_json::Map<String, Value>,
    config_text: &str,
) -> Option<DebugConfig> {
    let heartbeat = declaration.get("heartbeat")?.as_str()?.to_owned();
    if !safe_name(&heartbeat) {
        return None;
    }
    let pause_seconds = declaration
        .get("pauseSeconds")
        .and_then(Value::as_u64)
        .unwrap_or(30);
    if !(1..=30).contains(&pause_seconds) {
        return None;
    }
    let mut port = declaration
        .get("port")
        .and_then(Value::as_u64)
        .and_then(|value| u16::try_from(value).ok())
        .unwrap_or(0);
    let mut token = String::new();
    for line in config_text.lines() {
        let Some((key, value)) = line.split('#').next().unwrap_or("").split_once(':') else {
            continue;
        };
        match key.trim().to_ascii_lowercase().as_str() {
            "debugger port" if port == 0 => port = value.trim().parse().unwrap_or(0),
            "debugger password" => token = value.trim().to_owned(),
            _ => {}
        }
    }
    (port != 0 && !token.trim().is_empty() && token.len() <= 512).then_some(DebugConfig {
        port,
        token,
        heartbeat,
        pause_seconds,
    })
}

fn expected_lpccp_name() -> &'static str {
    if cfg!(windows) { "lpccp.exe" } else { "lpccp" }
}

impl ProjectConfig {
    pub(super) fn load(root: &Path) -> Result<Self, &'static str> {
        let manifest = root.join("lpc-support.json");
        let text = fs::read_to_string(manifest).map_err(|_| "not_configured")?;
        if text.len() > 65536 {
            return Err("invalid_config");
        }
        let value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
            .map_err(|_| "invalid_config")?;
        let mcp = value.get("mcp").and_then(Value::as_object).ok_or("not_configured")?;
        if mcp.get("server").and_then(Value::as_str) != Some("lpc")
            || mcp.get("transport").and_then(Value::as_str) != Some("stdio")
        {
            return Err("invalid_config");
        }
        let runtime = mcp
            .get("runtime")
            .and_then(Value::as_object)
            .ok_or("not_configured")?;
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
        let debug_enabled = runtime.get("debug").and_then(Value::as_str) == Some("explicit");
        if allow.is_empty() && !debug_enabled {
            return Err("not_configured");
        }
        let raw_config = value
            .get("configHellPath")
            .and_then(Value::as_str)
            .unwrap_or("config.hell");
        let (config, config_text) = resolve_mudlib_config(root, raw_config)?;
        let config_str = config.to_str().ok_or("invalid_config")?;
        let request_config = normalized_service_path(config_str)?;
        let service_id = service_id(&request_config);
        let compile = value.get("compile").ok_or("not_configured")?;
        if compile.get("mode").and_then(Value::as_str) != Some("local") {
            return Err("invalid_config");
        }
        let local = compile
            .get("local")
            .and_then(Value::as_object)
            .ok_or("invalid_config")?;
        let lpccp = if local.get("useSystemCommand").and_then(Value::as_bool) == Some(true) {
            PathBuf::from("lpccp")
        } else {
            let raw = local
                .get("lpccpPath")
                .and_then(Value::as_str)
                .ok_or("invalid_lpccp")?;
            let candidate = Path::new(raw);
            let resolved = if candidate.is_absolute() {
                candidate.to_path_buf()
            } else {
                root.join(candidate)
            };
            let canonical = resolved.canonicalize().map_err(|_| "invalid_lpccp")?;
            if !canonical.is_file()
                || canonical
                    .file_name()
                    .and_then(|s| s.to_str())
                    != Some(expected_lpccp_name())
            {
                return Err("invalid_lpccp");
            }
            canonical
        };
        let debug = if debug_enabled {
            mcp.get("debug")
                .and_then(Value::as_object)
                .and_then(|decl| parse_debug_config(decl, &config_text))
        } else {
            None
        };
        Ok(Self {
            root: root.to_path_buf(),
            config,
            request_config,
            service_id,
            lpccp,
            allow,
            timeout: Duration::from_millis(15000),
            debug,
        })
    }

    pub(super) fn prepare_compile(&self, call: &Call) -> Result<PathBuf, &'static str> {
        if call.instance != INSTANCE_ALIAS || !self.allow.contains(&call.action) {
            return Err("not_authorized");
        }
        let path = validate_project_file(&self.root, &call.file, &[".c", ".lpc"])?;
        // FluffOS may select the other suffix during object lookup.
        if path
            .with_extension(if call.file.ends_with(".c") { "lpc" } else { "c" })
            .exists()
        {
            return Err("ambiguous_target");
        }
        Ok(path)
    }
}

#[derive(Clone)]
pub(super) struct Runtime {
    pub(super) root: PathBuf,
}

impl Runtime {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub(super) fn config(&self) -> Result<ProjectConfig, &'static str> {
        ProjectConfig::load(&self.root)
    }

    pub fn tools(&self) -> Vec<Value> {
        let Ok(project) = self.config() else {
            return vec![];
        };
        let aliases = vec![INSTANCE_ALIAS.to_owned()];
        let mut tools = vec![];
        for (action, description) in [
            (
                Action::Compile,
                "Compile a saved, unloaded file on the local development driver. May run initialization. Loaded files are unverified.",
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
            if !project.allow.contains(&action) {
                continue;
            }
            tools.push(json!({
                "name": action.name(),
                "description": description,
                "annotations": {"readOnlyHint": false, "destructiveHint": true, "idempotentHint": false},
                "inputSchema": {
                    "type": "object",
                    "required": ["instance", "file"],
                    "additionalProperties": false,
                    "properties": {
                        "instance": {"type": "string", "enum": aliases},
                        "file": {"type": "string", "minLength": 1, "maxLength": 1024}
                    }
                }
            }));
        }
        if project.debug.is_some() {
            if let Some(t) = tools.iter_mut().find(|t| t["name"] == "lpc_test") {
                t["inputSchema"]["properties"]["session"] = json!({
                    "type": "string",
                    "description": "Return immediately and poll lpc_debug_status for the result in this attached session."
                });
            }
            let alias_refs = aliases.iter().collect::<Vec<_>>();
            tools.extend(debug::tools(&alias_refs));
        }
        tools
    }

    pub fn execute(&self, call: Call, cancel: &AtomicU64) -> Value {
        self.timed(call, cancel, Duration::ZERO)
    }

    fn timed(&self, call: Call, cancel: &AtomicU64, extra: Duration) -> Value {
        let start = Instant::now();
        let mut result = json!({
            "ok": false,
            "operation": call.action.name(),
            "instance": call.instance,
            "target": null,
            "phase": "authorize",
            "reason": "",
            "exit_code": null,
            "compile_status": "unknown",
            "test_status": "not_run",
            "diagnostics": [],
            "runtime_errors": [],
            "state": "not_started",
            "affected": [],
            "instance_verified": false
        });
        if safe_name(&call.file) {
            result["target"] = json!(call.file);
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
        let project = self.config().map_err(|_| "not_authorized")?;
        project.prepare_compile(call)?;
        result["phase"] = json!("connect");
        let identity = check_service(&project.service_id)?;
        result["instance_verified"] = json!(true);
        if cancel.load(Ordering::Acquire) != 0 {
            return Err("cancelled");
        }
        let target = format!("/{}", call.file);
        let mut cmd = std::process::Command::new(&project.lpccp);
        if let Some(parent) = project
            .lpccp
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
        {
            cmd.current_dir(parent);
        }
        cmd.args(call.action.flags());
        cmd.args([&project.request_config, &target]);
        result["phase"] = json!("execute");
        result["state"] = json!("unknown");
        if call.action == Action::Reload {
            result["affected"] = json!([call.file]);
            result["verification"] = json!("behavior_check_required");
        }
        let output = process::run(cmd, project.timeout + extra, cancel).inspect_err(|_| {
            result["instance_verified"] =
                json!(check_service_same(&project.service_id, &identity).is_ok());
        })?;
        result["exit_code"] = json!(output.code);
        let decoded = protocol::decode(call.action, &target, output, result);
        // Recheck identity even after a failed request; never claim verified if the driver changed or died.
        if check_service_same(&project.service_id, &identity).is_err() {
            result["instance_verified"] = json!(false);
            result["phase"] = json!("verify");
            result["state"] = json!("unknown");
            return Err("identity_lost");
        }
        result["instance_verified"] = json!(true);
        decoded
    }
}
