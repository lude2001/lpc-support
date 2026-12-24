use super::{Action, process::Output};
use serde_json::{Value, json};

fn flag(value: &Value) -> Option<bool> {
    match value.as_u64() {
        Some(0) => Some(false),
        Some(1) => Some(true),
        _ => value.as_bool(),
    }
}

// A completed RPC only proves the entry point returned parseable JSON.
fn verdict(payload: &Value) -> Option<bool> {
    let mut result = None;
    for key in ["ok", "passed", "success"] {
        if let Some(value) = payload.get(key) {
            let pass = flag(value)?;
            result = Some(result.unwrap_or(true) && pass);
        }
    }
    if let Some(failures) = payload.get("failed") {
        let failed = failures
            .as_u64()
            .map(|v| v != 0)
            .or_else(|| failures.as_bool())?;
        if failed {
            return Some(false);
        }
    }
    result.or_else(|| flag(payload))
}

fn diagnostics(body: &Value, field: &str, target: &str) -> Value {
    let entries = body[field]
        .as_array()
        .into_iter()
        .flatten()
        .take(32)
        .map(|d| {
            let file = d["file"]
                .as_str()
                .or_else(|| d["program"].as_str())
                .filter(|path| *path == target);
            let severity = if d["severity"] == "warning" {
                "warning"
            } else {
                "error"
            };
            json!({"file":file.map(|f|f.trim_start_matches('/')),"line":d["line"].as_u64(),
            "column":d["column"].as_u64(),"severity":severity})
        })
        .collect::<Vec<_>>();
    Value::Array(entries)
}

pub(super) fn decode(
    action: Action,
    target: &str,
    output: Output,
    result: &mut Value,
) -> Result<(), &'static str> {
    result["phase"] = json!("protocol");
    if output.stdout.iter().all(u8::is_ascii_whitespace) {
        if !output.stderr.is_empty() {
            let stderr = String::from_utf8_lossy(&output.stderr).to_ascii_lowercase();
            if stderr.contains("cannot connect") || stderr.contains("connection refused") {
                result["phase"] = json!("connect");
                return Err("pipe_connect_failed");
            }
            if stderr.contains("syntax error") {
                result["phase"] = json!("compile");
                result["compile_status"] = json!("failed");
                return Err("syntax_error");
            }
        }
        return Err(if output.stderr.is_empty() {
            "empty_output"
        } else if output.code == 2 {
            "service_unavailable"
        } else {
            "stderr_only"
        });
    }
    let body: Value = serde_json::from_slice(&output.stdout).map_err(|_| "invalid_json")?;
    let ok = body["ok"].as_bool().ok_or("protocol_error")?;
    let connect = body["phase"] == "connect";
    let expected = if ok {
        0
    } else if connect && output.code == 2 {
        2
    } else {
        1
    };
    let kind = if action == Action::Test && output.code != 2 {
        "dev_test"
    } else {
        "file"
    };
    if body["version"] != 1
        || body["target"] != target
        || body["kind"] != kind
        || output.code != expected
        || (ok
            && (connect
                || body.get("compile_status").is_some_and(|v| v != "ok")
                || body.get("test_status").is_some_and(|v| v != "ok")
                || body.get("error").is_some_and(|v| !v.is_null())
                || body["files_failed"].as_u64().unwrap_or(0) > 0
                || body["runtime_errors"]
                    .as_array()
                    .is_some_and(|v| !v.is_empty())
                || body["diagnostics"]
                    .as_array()
                    .is_some_and(|d| d.iter().any(|v| v["severity"] == "error"))
                || body["reason"].as_str().is_some_and(|v| !v.is_empty())))
    {
        return Err("protocol_error");
    }
    result["diagnostics"] = diagnostics(&body, "diagnostics", target);
    result["runtime_errors"] = diagnostics(&body, "runtime_errors", target);
    const REASONS: &[&str] = &[
        "syntax_error",
        "target_not_found",
        "unsupported_target_kind",
        "reload_loaded_object_failed",
        "runtime_error",
        "service_error",
        "compile_timeout",
        "service_busy",
        "pipe_connect_failed",
        "timeout",
        "test_missing",
        "test_failed",
        "compile_failed",
    ];
    let reason = REASONS
        .iter()
        .copied()
        .find(|&reason| body["reason"] == reason)
        .unwrap_or("driver_error");
    if connect {
        result["phase"] = json!("connect");
        return Err(reason);
    }
    if action == Action::Test {
        if (ok
            && (body["compile_status"] != "ok"
                || body["test_status"] != "ok"
                || body.get("result").is_none()))
            || (!ok && body["test_status"] == "ok")
            || (reason == "test_missing"
                && (body["compile_status"] != "ok" || body["test_status"] != "missing"))
        {
            return Err("protocol_error");
        }
        result["phase"] = json!("dev_test");
        result["source"] = json!("runtime_object");
        result["compile_status"] = json!(if body["compile_status"] == "ok" {
            "ok"
        } else {
            "failed"
        });
        if !ok {
            result["test_status"] = json!(match body["test_status"].as_str() {
                Some("missing") => "missing",
                Some("failed") => "failed",
                _ => "not_run",
            });
            if reason == "runtime_error" {
                result["phase"] = json!("runtime")
            }
            if reason == "compile_failed" {
                result["phase"] = json!("compile")
            }
            result["state"] = json!("responded");
            return Err(reason);
        }
        let payload = &body["result"];
        // Echo only bounded scalar measurements, never log lines, traces or arbitrary payloads.
        for key in ["actual", "expected", "calls", "sentinel", "generation"] {
            if let Some(n) = payload[key].as_i64() {
                result["observations"][key] = json!(n)
            }
        }
        result["state"] = json!("responded");
        match verdict(payload) {
            Some(true) => result["test_status"] = json!("passed"),
            Some(false) => {
                result["test_status"] = json!("failed");
                return Err("assertion_failed");
            }
            None => {
                result["test_status"] = json!("unverified");
                return Err("missing_verdict");
            }
        }
    } else {
        result["phase"] = json!(if action == Action::Compile {
            "compile"
        } else {
            "reload"
        });
        if action == Action::Compile && reason == "reload_loaded_object_failed" && !ok {
            result["compile_status"] = json!("unverified");
            result["state"] = json!("already_loaded");
            return Err("already_loaded");
        }
        result["compile_status"] = json!(if ok { "ok" } else { "failed" });
        if !ok {
            return Err(reason);
        }
        result["state"] = json!("loaded");
    }
    result["ok"] = json!(true);
    Ok(())
}
