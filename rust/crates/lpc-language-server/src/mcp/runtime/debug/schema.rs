use super::*;

const TOOLS: &[(&str, &str, &[&str], &[&str])] = &[
    (
        "attach",
        "Attach to an authorized loopback FluffOS development driver.",
        &["instance"],
        &[],
    ),
    (
        "debug_status",
        "Poll state, pause generation, recent logpoints, binding events and async test result.",
        &["session"],
        &[],
    ),
    (
        "disconnect",
        "Remove breakpoints, resume, detach and check the heartbeat.",
        &["session"],
        &[],
    ),
    (
        "objects",
        "Page loaded objects.",
        &["session"],
        &["filter", "start", "count"],
    ),
    (
        "inspect",
        "Inspect a loaded object by name, paging its globals.",
        &["session", "name"],
        &["start", "count"],
    ),
    (
        "breakpoint",
        "Upsert a line breakpoint. Stops the entire driver.",
        &["session", "file", "line"],
        &["condition", "hitCondition"],
    ),
    (
        "logpoint",
        "Upsert a non-stopping logpoint with {expression} substitutions.",
        &["session", "file", "line", "logMessage"],
        &["condition", "hitCondition"],
    ),
    (
        "clear_breakpoints",
        "Clear one line, one file or all owned breakpoints.",
        &["session"],
        &["file", "line"],
    ),
    (
        "stack",
        "List threads, frames and scopes at this pause.",
        &["session", "generation"],
        &["threadId", "frameId", "start", "count"],
    ),
    (
        "variables",
        "Page a scope or child reference at this pause.",
        &["session", "generation", "variablesReference"],
        &["start", "count"],
    ),
    (
        "evaluate",
        "Evaluate a read-only scalar expression at this pause.",
        &["session", "generation", "frameId", "expression"],
        &[],
    ),
    (
        "step",
        "Step the active thread and wait for a new stop or heartbeat.",
        &["session", "generation", "kind"],
        &[],
    ),
    (
        "continue",
        "Resume the driver and verify progress.",
        &["session", "generation"],
        &[],
    ),
];

fn field(key: &str) -> Value {
    match key {
        "line" | "generation" | "threadId" | "variablesReference" => {
            json!({"type":"integer","minimum":1,"maximum":2147483647})
        }
        "frameId" | "start" => json!({"type":"integer","minimum":0,"maximum":2147483647}),
        "count" => json!({"type":"integer","minimum":1,"maximum":100}),
        "kind" => json!({"type":"string","enum":["in","over","out"]}),
        _ => json!({"type":"string","minLength":1,"maxLength":512}),
    }
}

pub(super) fn tools(aliases: &[&String]) -> Vec<Value> {
    TOOLS.iter().map(|(name,description,required,optional)|{
        let mut props=json!({});
        for key in required.iter().chain(*optional){
            props[*key]=field(key);
        }
        if *name=="attach"{props["instance"]["enum"]=json!(aliases);}
        json!({"name":format!("lpc_{name}"),"description":description,
        "outputSchema":{"type":"object","required":["ok"],"properties":{
            "ok":{"type":"boolean"},"reason":{"type":"string"},"session":{"type":"string"},
            "generation":{"type":"integer"},"paused":{"type":"boolean"},"attached":{"type":"boolean"}}},
        "inputSchema":{"type":"object","required":required,"properties":props,"additionalProperties":false}})
    }).collect()
}

pub(super) fn parse(params: &Value) -> Option<Call> {
    let op = params["name"].as_str()?.strip_prefix("lpc_")?;
    let args = params["arguments"].as_object()?;
    let (op, _, req, opt) = TOOLS.iter().find(|t| t.0 == op)?;
    if !req.iter().all(|k| args.contains_key(*k)) {
        return None;
    }
    for (k, v) in args {
        if !req.contains(&k.as_str()) && !opt.contains(&k.as_str()) {
            return None;
        }
        let rule = field(k);
        if rule["type"] == "integer" {
            if !(rule["minimum"].as_u64()?..=rule["maximum"].as_u64()?).contains(&v.as_u64()?) {
                return None;
            }
        } else {
            let s = v.as_str()?;
            if s.is_empty()
                || s.len() > 512
                || s.chars().any(char::is_control)
                || (k == "kind" && !matches!(s, "in" | "over" | "out"))
            {
                return None;
            }
        }
    }
    Some(Call {
        op,
        args: params["arguments"].clone(),
    })
}

pub(super) fn sensitive(key: &str) -> bool {
    let s = key.to_ascii_lowercase();
    [
        "password",
        "passwd",
        "pwd",
        "token",
        "secret",
        "cookie",
        "credential",
        "api_key",
        "apikey",
        "private_key",
        "authorization",
        "sessionid",
    ]
    .iter()
    .any(|k| s.contains(k))
}

pub(super) fn expression(s: &str) -> Result<()> {
    if s.trim().is_empty()
        || sensitive(s)
        || ["++", "--", "->", "/*", "//"]
            .iter()
            .any(|p| s.contains(*p))
    {
        return Err("unsafe_expression");
    }
    let mut prev = ' ';
    for (i, c) in s.char_indices() {
        if c == ' ' {
            continue;
        }
        if !(c.is_ascii_alphanumeric() || "_[]().+-*/%!=<>&|".contains(c))
            || (c == '(' && (prev.is_ascii_alphanumeric() || "_])".contains(prev)))
            || (c == '=' && !"=<>!".contains(prev) && !s[i..].starts_with("=="))
        {
            return Err("unsafe_expression");
        }
        prev = c;
    }
    Ok(())
}
pub(super) fn log_template(mut s: &str) -> Result<()> {
    if sensitive(s) {
        return Err("unsafe_expression");
    }
    while let Some((before, rest)) = s.split_once('{') {
        if before.contains('}') {
            return Err("unsafe_expression");
        }
        let (expr, after) = rest.split_once('}').ok_or("unsafe_expression")?;
        expression(expr)?;
        s = after;
    }
    if s.contains('}') {
        return Err("unsafe_expression");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_expressions_including_log_substitutions() {
        for expr in [
            "foo (1)",
            "++i",
            "x = 1",
            "a->b",
            "a.password",
            "token",
            "foo/**/(2)",
            "a[0](1)",
        ] {
            assert!(expression(expr).is_err());
            assert!(log_template(&format!("log {{{expr}}}")).is_err());
        }
        assert!(log_template("t={now} d={deadline + 2}").is_ok());
        assert!(expression("now == 103 && (a[0] != 1)").is_ok());
    }
    #[test]
    fn require_generation_and_reject_extra_fields() {
        for args in [
            json!({"session":"s"}),
            json!({"session":"s","generation":0}),
            json!({"session":"s","generation":1,"token":"bad"}),
        ] {
            assert!(parse(&json!({"name":"lpc_continue","arguments":args})).is_none());
        }
    }
}
