use super::{process::Output, *};
use std::process::Command;

fn decode(
    action: Action,
    code: i32,
    stdout: &str,
    stderr: &str,
) -> (Result<(), &'static str>, Value) {
    let mut result = json!({});
    let verdict = protocol::decode(
        action,
        "/checks/state.c",
        Output {
            code,
            stdout: stdout.as_bytes().into(),
            stderr: stderr.as_bytes().into(),
        },
        &mut result,
    );
    (verdict, result)
}

#[test]
fn consumes_the_editor_fixtures_with_explicit_flags() {
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("../../../../../../test/lpccp-contract.json")).unwrap();
    for case in cases {
        let action = if case["mode"] == "compile-only" {
            Action::Compile
        } else {
            Action::Reload
        };
        assert_eq!(
            action.flags(),
            [format!("--{}", case["mode"].as_str().unwrap())]
        );
        let body = &case["body"];
        let (status, result) = decode(
            action,
            case["exit"].as_i64().unwrap() as i32,
            &body.to_string(),
            "",
        );
        assert_eq!(status.is_ok(), body["ok"].as_bool().unwrap());
        if action == Action::Compile && body["reason"] == "reload_loaded_object_failed" {
            assert_eq!(result["compile_status"], "unverified");
        } else if status.is_err() {
            assert_eq!(status.unwrap_err(), body["reason"]);
        }
    }
    assert_eq!(Action::Test.flags(), ["--dev-test", "--compile-only"]);
}

#[test]
fn malformed_or_contradictory_responses_never_pass() {
    let mut body = json!({"version":1,"kind":"file","ok":true,"target":"/checks/state.c"});
    for code in [1, 2, 3] {
        assert_eq!(
            decode(Action::Compile, code, &body.to_string(), "").0,
            Err("protocol_error")
        );
    }
    for (code, stdout, stderr, reason) in [
        (0, "", "", "empty_output"),
        (0, "{", "", "invalid_json"),
        (1, "", "legacy failure", "stderr_only"),
        (
            2,
            "",
            "cannot connect to pipe secret",
            "pipe_connect_failed",
        ),
        (2, "", "legacy service error", "service_unavailable"),
        (1, "", "syntax error in private path", "syntax_error"),
    ] {
        assert_eq!(decode(Action::Compile, code, stdout, stderr).0, Err(reason));
    }
    body["ok"] = json!(false);
    assert_eq!(
        decode(Action::Compile, 0, &body.to_string(), "").0,
        Err("protocol_error")
    );
    body["target"] = json!("/another.c");
    assert_eq!(
        decode(Action::Compile, 1, &body.to_string(), "").0,
        Err("protocol_error")
    );
}

#[test]
fn assertion_failure_beats_successful_transport_and_redacts_payloads() {
    let mut body = json!({"version":1,"kind":"dev_test","ok":true,"target":"/checks/state.c",
        "compile_status":"ok","test_status":"ok","result":{"ok":1,"failed":1,"secret":"private"},
        "output":["private"],"diagnostics":[{"file":"private","line":10,"severity":"warning","message":"private"}]});
    let (status, data) = decode(Action::Test, 0, &body.to_string(), "");
    assert_eq!(status, Err("assertion_failed"));
    assert!(!data.to_string().contains("private"));
    body["test_status"] = json!("missing");
    assert_eq!(
        decode(Action::Test, 0, &body.to_string(), "").0,
        Err("protocol_error")
    );
}

#[test]
fn denies_missing_or_project_owned_grants_and_injected_paths() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .canonicalize()
        .unwrap();
    let runtime = Runtime::new(root.clone());
    assert!(runtime.tools().is_empty());
    let call = Call::parse(
        &json!({"name":"lpc_reload","arguments":{"instance":"local","file":"checks/a.c"}}),
    )
    .unwrap();
    let result = runtime.execute(call, &AtomicU64::new(0));
    assert_eq!(result["reason"], "not_authorized");
    assert_eq!(result["instance_verified"], false);
    for file in [
        "-q",
        "/abs.c",
        "checks/../bad.c",
        "checks/a;echo.c",
        "checks/a|b.c",
        "checks/a\n.c",
        "checks/a.exe:ads",
    ] {
        assert!(!safe_name(file));
    }
    assert!(Call::parse(&json!({"name":"lpc_test","arguments":{"instance":"dev","file":"checks/a.c","mode":"reload-loaded"}})).is_none());
}

#[test]
fn derives_runtime_tools_from_project_configuration_without_auth_file() {
    let root = std::env::temp_dir().join(format!("lpc-mcp-direct-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("config")).unwrap();
    std::fs::create_dir_all(root.join("checks")).unwrap();
    std::fs::write(
        root.join("config/config.dev"),
        "mudlib directory : ../\ndebugger port : 4711\ndebugger password : local-only\n",
    )
    .unwrap();
    std::fs::write(
        root.join("lpc-support.json"),
        r#"{
            "configHellPath":"config/config.dev",
            "compile":{"mode":"local","local":{"useSystemCommand":true}},
            "mcp":{"server":"lpc","transport":"stdio","runtime":{"compile":"opt-in","test":"opt-in","reload":"explicit","debug":"explicit"},"debug":{"heartbeat":"data/dap-pulse","pauseSeconds":30}}
        }"#,
    )
    .unwrap();
    let runtime = Runtime {
        root: root.canonicalize().unwrap(),
    };
    let names = runtime
        .tools()
        .into_iter()
        .filter_map(|tool| tool["name"].as_str().map(str::to_owned))
        .collect::<Vec<_>>();
    assert!(names.contains(&"lpc_compile".to_owned()));
    assert!(names.contains(&"lpc_test".to_owned()));
    assert!(names.contains(&"lpc_reload".to_owned()));
    assert!(
        runtime
            .tools()
            .iter()
            .any(|tool| tool["name"] == "lpc_attach")
    );
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn project_config_resolves_relative_mudlib_and_shares_target_validation() {
    let root = std::env::temp_dir().join(format!("lpc-mcp-identity-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("config")).unwrap();
    std::fs::create_dir_all(root.join("checks")).unwrap();
    std::fs::write(root.join("checks/a.c"), "int a() { return 1; }\n").unwrap();
    std::fs::write(root.join("checks/a.h"), "#define A 1\n").unwrap();
    std::fs::write(root.join("config/config.dev"), "mudlib directory : ../\n").unwrap();
    std::fs::write(
        root.join("lpc-support.json"),
        r#"{
            "configHellPath":"config/config.dev",
            "compile":{"mode":"local","local":{"useSystemCommand":true}},
            "mcp":{"server":"lpc","transport":"stdio","runtime":{"compile":"opt-in"}}
        }"#,
    )
    .unwrap();
    let canonical_root = root.canonicalize().unwrap();
    let project = ProjectConfig::load(&canonical_root).unwrap();
    assert_eq!(
        project.config,
        root.join("config/config.dev").canonicalize().unwrap()
    );
    assert!(!project.request_config.starts_with(r"\\?\"));
    assert!(project.request_config.contains("/config/config.dev"));

    let call = Call::parse(
        &json!({"name":"lpc_compile","arguments":{"instance":"project","file":"checks/a.c"}}),
    )
    .unwrap();
    assert!(project.prepare_compile(&call).is_ok());
    // Breakpoints/logpoints share the same project-root boundary with no empty directory block.
    assert!(validate_project_file(&canonical_root, "checks/a.c", &[".c", ".lpc", ".h"]).is_ok());
    assert!(validate_project_file(&canonical_root, "checks/a.h", &[".c", ".lpc", ".h"]).is_ok());
    assert_eq!(
        validate_project_file(&canonical_root, "/checks/a.c", &[".c", ".lpc", ".h"]).unwrap_err(),
        "invalid_target"
    );
    assert_eq!(
        validate_project_file(&canonical_root, "../checks/a.c", &[".c", ".lpc", ".h"]).unwrap_err(),
        "invalid_target"
    );

    // Executing against a stopped driver must report instance_verified=false.
    let runtime = Runtime::new(canonical_root.clone());
    let result = runtime.execute(call, &AtomicU64::new(0));
    assert_eq!(result["ok"], false);
    assert_eq!(result["reason"], "service_unavailable");
    assert_eq!(result["instance_verified"], false);

    // Traversal in configHellPath must be rejected.
    std::fs::write(
        root.join("lpc-support.json"),
        r#"{
            "configHellPath":"../outside.dev",
            "compile":{"mode":"local","local":{"useSystemCommand":true}},
            "mcp":{"server":"lpc","transport":"stdio","runtime":{"compile":"opt-in"}}
        }"#,
    )
    .unwrap();
    assert_eq!(
        ProjectConfig::load(&canonical_root).unwrap_err(),
        "invalid_config"
    );
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn debug_only_manifest_still_exposes_debug_tools_and_keeps_debug_config_isolated() {
    let root = std::env::temp_dir().join(format!("lpc-mcp-debug-only-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("config")).unwrap();
    std::fs::write(
        root.join("config/config.dev"),
        "mudlib directory : ../\ndebugger port : 44711\ndebugger password : local-only\n",
    )
    .unwrap();
    std::fs::write(
        root.join("lpc-support.json"),
        r#"{
            "configHellPath":"config/config.dev",
            "compile":{"mode":"local","local":{"useSystemCommand":true}},
            "mcp":{"server":"lpc","transport":"stdio","runtime":{"debug":"explicit"},"debug":{"heartbeat":"data/dap-pulse","pauseSeconds":30}}
        }"#,
    )
    .unwrap();
    let canonical_root = root.canonicalize().unwrap();
    let first = ProjectConfig::load(&canonical_root).unwrap();
    let names = Runtime::new(canonical_root.clone())
        .tools()
        .into_iter()
        .filter_map(|tool| tool["name"].as_str().map(str::to_owned))
        .collect::<Vec<_>>();
    assert!(names.contains(&"lpc_attach".to_owned()));
    assert!(names.contains(&"lpc_breakpoint".to_owned()));
    assert!(!names.contains(&"lpc_compile".to_owned()));

    // Enabling compile must not change debug_cfg and therefore must not tear down an attached debug session.
    std::fs::write(
        root.join("lpc-support.json"),
        r#"{
            "configHellPath":"config/config.dev",
            "compile":{"mode":"local","local":{"useSystemCommand":true}},
            "mcp":{"server":"lpc","transport":"stdio","runtime":{"compile":"opt-in","debug":"explicit"},"debug":{"heartbeat":"data/dap-pulse","pauseSeconds":30}}
        }"#,
    )
    .unwrap();
    let second = ProjectConfig::load(&canonical_root).unwrap();
    assert_eq!(first.debug, second.debug);
    let _ = std::fs::remove_dir_all(root);
}

#[cfg(not(windows))]
#[test]
fn preserves_case_when_deriving_unix_service_ids() {
    let upper = normalized_service_path("/Users/runner/config.ws").unwrap();
    let lower = normalized_service_path("/users/runner/config.ws").unwrap();
    assert_ne!(upper, lower);
    assert_ne!(service_id(&upper), service_id(&lower));
}

#[cfg(windows)]
#[test]
fn folds_case_when_deriving_windows_service_ids() {
    let upper = normalized_service_path(r"C:\Users\runner\config.ws").unwrap();
    let lower = normalized_service_path(r"c:\users\runner\config.ws").unwrap();
    assert_eq!(upper, lower);
    assert_eq!(service_id(&upper), service_id(&lower));
}

#[test]
fn bounded_client_fixture() {
    match std::env::var("LPC_TEST_CLIENT_CASE").as_deref() {
        Ok("sleep") => std::thread::sleep(Duration::from_secs(5)),
        Ok("large") => println!("{}", "x".repeat(300000)),
        _ => {}
    }
}

#[test]
fn kills_and_reaps_on_cancel_timeout_and_limits_output() {
    let client = |mode: &str| {
        let mut cmd = Command::new(std::env::current_exe().unwrap());
        cmd.args([
            "--exact",
            "mcp::runtime::tests::bounded_client_fixture",
            "--nocapture",
        ])
        .env("LPC_TEST_CLIENT_CASE", mode);
        cmd
    };
    let cancel = AtomicU64::new(0);
    assert_eq!(
        process::run(client("sleep"), Duration::from_millis(100), &cancel).err(),
        Some("timeout")
    );
    assert_eq!(
        process::run(client("large"), Duration::from_secs(5), &cancel).err(),
        Some("output_limit")
    );
    std::thread::scope(|scope| {
        scope.spawn(|| {
            std::thread::sleep(Duration::from_millis(80));
            cancel.store(1, Ordering::Release);
        });
        assert_eq!(
            process::run(client("sleep"), Duration::from_secs(5), &cancel).err(),
            Some("cancelled")
        );
    });
}
