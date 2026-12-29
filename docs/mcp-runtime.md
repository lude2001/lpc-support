# Local FluffOS runtime tools / 本机 FluffOS 运行时工具

The MCP runtime reuses the driver and `lpccp` already configured by the project. It does not require a separate authorization file, a second driver instance or a special driver startup argument. Start the driver from the VS Code panel or with the existing `lpcprj <configHellPath>` command, then start the MCP server with the same project root.

MCP 运行时直接复用项目现有配置中的 driver 和 `lpccp`。不需要单独授权文件、第二个 driver 实例或特殊启动参数。你可以从 VS Code 面板启动 driver，也可以继续使用已有的 `lpcprj <configHellPath>` 命令，然后让 MCP server 使用同一个项目根目录。

## Project configuration / 项目配置

The runtime tools are declared in `lpc-support.json`. The declaration is the project workflow contract used by the MCP server.

项目在 `lpc-support.json` 中声明运行时工具。这个区块就是 MCP server 使用的项目工作流契约。

```json
{
  "configHellPath": "config/config.dev",
  "compile": {
    "mode": "local",
    "local": {
      "useSystemCommand": true,
      "driverConfigPath": "config/config.dev",
      "compileMode": "reload-loaded"
    }
  },
  "mcp": {
    "server": "lpc",
    "transport": "stdio",
    "static": true,
    "runtime": {
      "compile": "opt-in",
      "test": "opt-in",
      "reload": "explicit",
      "debug": "explicit"
    }
  }
}
```

`compile.mode` must be `local`. With `useSystemCommand: true`, the server runs `lpccp` from `PATH`. With `useSystemCommand: false`, `compile.local.lpccpPath` selects the configured executable. `configHellPath` continues to identify the driver configuration used by the running project.

`compile.mode` 必须是 `local`。`useSystemCommand: true` 时从 `PATH` 调用 `lpccp`。`useSystemCommand: false` 时使用 `compile.local.lpccpPath`。`configHellPath` 继续指向当前项目 driver 使用的配置文件。

The server derives one project runtime instance named `project` from these settings. The alias is only an MCP argument. It is not a separate driver and it is not an authorization file. The server connects to the compile service identified by the configured driver config.

server 会从这些配置派生一个名为 `project` 的运行时实例。这个名称只是 MCP 参数，不代表第二个 driver，也不是授权文件。server 连接的是项目现有 driver 配置对应的编译服务。

## Tools / 工具

All three tools accept exactly two arguments. Use the `project` instance and a project-relative single file under the project root. Use forward slashes. Headers, directories, links, ambiguous `.c`/`.lpc` pairs and paths outside the project are refused.

三个工具固定接受两个参数。实例使用 `project`，文件使用项目根目录下的相对路径和正斜杠。头文件、目录、链接、同名 `.c`/`.lpc` 文件和项目外路径都会被拒绝。

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"lpc_reload","arguments":{"instance":"project","file":"checks/timer.c"}}}
```

| Tool | lpccp arguments | Semantics / 语义 |
| --- | --- | --- |
| `lpc_compile` | `--compile-only` | First load can initialize the object. 已加载时返回 unverified，不替换对象。 |
| `lpc_test` | `--dev-test --compile-only` | Tests the runtime object. 优先使用已加载对象，不能证明磁盘修改已生效。 |
| `lpc_reload` | `--reload-loaded` | May destroy and load. 可能销毁再加载，未加载时会加载。必须另行核对行为，不保证状态保留。 |

A passing test must return a JSON string with an explicit verdict, for example `{"ok":true}`. Boolean or 0/1 fields `ok`, `success`, `passed` are supported. A false verdict or nonzero `failed` count fails the test. The transport exit code alone cannot establish a passing assertion.

`dev_test()` 必须返回 JSON 字符串。入口缺失返回 `compile_status=ok` 与 `test_status=missing`。返回 JSON 但无明确判定时为 `unverified`。修改文件后先按项目的编译模式执行，再单独运行测试。

## Driver lifecycle / Driver 生命周期

The MCP server does not start a second driver and does not require the driver to be started by a particular client. It reuses the compile service selected by the existing project configuration. If several instances use the same project, the configured service path decides which instance is used. The user can start or restart the driver in the normal way.

MCP server 不会启动第二个 driver，也不要求 driver 必须由某个特定客户端启动。它复用项目现有配置选定的编译服务。如果同一项目存在多个实例，使用项目配置对应的服务路径。你可以继续按原来的方式启动或重启 driver。

## Stable sidecar sync / 稳定 sidecar 同步

When the extension activates, it syncs both `lpc-language-server` and its sibling `config/efun-docs/` resources into the stable user-data directory (on Windows: `%LOCALAPPDATA%\LpcSupport\mcp-runtime\`) so external MCP clients do not need versioned extension paths. Identical binaries and doc manifests are skipped. On Windows, a locked executable is swapped atomically via a temporary rename and any unrecoverable lock displays a warning instead of failing silently.

扩展激活时会把 `lpc-language-server` 及配套的 `config/efun-docs/` 一并同步到稳定用户数据目录（Windows 为 `%LOCALAPPDATA%\LpcSupport\mcp-runtime\`），外部 MCP 客户端无需写死带版本号的扩展路径。文件未变化时跳过复制；Windows 上如遇运行中占用，会通过临时重命名原子替换，无法替换时弹出可见警告而非静默吞错。

The response includes operation, instance, target, phase, reason, exit_code, compile_status, test_status, elapsed_ms and state. A reload response names the requested entry in `affected`. The client must inspect `state=unknown` before retrying because the driver may have executed the request.

每个 MCP 进程串行执行，客户端默认限时 15 秒，可配置 100–120000 毫秒。超时或取消只能终止客户端，driver 可能已经执行请求。遇到 `state=unknown` 时先检查对象状态，不要自动重复。

## Debugging / 调试

Debugging reuses the current driver's loopback DAP settings when the maintained driver exposes them. The driver configuration must enable a loopback debugger and the project must declare a heartbeat file under `mcp.debug`. A breakpoint pauses the entire driver, so use the same local development instance you already use for this project.

调试工具会复用当前 driver 的回环 DAP 配置。维护版 driver 需要启用回环调试器，项目需要在 `mcp.debug` 中声明项目内的心跳文件。断点会暂停整个驱动，因此只对你当前项目的本机开发实例使用。

No `LPC_MCP_AUTH_FILE` is read by the runtime server. The project configuration and the driver's own debugger settings are the only runtime inputs.

运行时 server 不读取 `LPC_MCP_AUTH_FILE`。项目配置和 driver 自身的调试器设置就是运行时输入。
