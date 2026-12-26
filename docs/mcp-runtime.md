# Local FluffOS runtime tools / 本机开发服工具

These tools require a trusted local FluffOS build with the maintained compile service.
Windows uses a named pipe. Linux and macOS use a per-user Unix domain socket in the local
runtime directory. Linux native driver/lpccp, the Rust sidecar release build and Jianghu
real-project MCP validation are complete on the Medicus Debian 13 workstation. The project's
retired `dev_test()` entry returns the expected `test_missing` response. macOS Intel and Apple
Silicon runners also pass the native driver, Rust sidecar and Unix socket MCP regression.
Use an isolated disposable instance. Even compilation can initialize objects and execute LPC.
A reload may destruct the previous object and lose state. Never grant production access.
The five [static tools](mcp-definition.md) work independently with no runtime configuration.

适用于带维护版 compile service 的本机 FluffOS 开发版。Windows 使用命名管道，Linux 和 macOS
使用本机用户运行时目录中的 Unix domain socket。Medicus Debian 13 已完成 Linux 原生 driver/lpccp、Rust
sidecar 发布构建和江湖英杰传真实项目 MCP 回归。项目已退役的 `dev_test()` 入口返回预期的 `test_missing`
响应。macOS Intel 和 Apple Silicon runner 也已经通过原生 driver、Rust sidecar 与 Unix socket
MCP 回归，因此 compile-service 运行时矩阵可以覆盖 macOS。
请使用可信、可销毁的隔离实例。
即使仅编译，首次加载也可能触发初始化。重载可能销毁旧对象及其状态。不要授权生产服。
编辑器原有本地及 HTTP 编译配置保持独立，项目内的 `lpc-support.json` 不授予任何运行时权限。

## Extension activation / 扩展启用流程

Static MCP does not use this document's runtime policy. The five static tools work without
`LPC_MCP_AUTH_FILE`, a driver PID or a runtime grant.

静态 MCP 不使用本文档的运行时策略。五项静态工具无需 `LPC_MCP_AUTH_FILE`、driver PID 或运行时授权。

For an existing local development policy, run **LPC: Enable LPC Local Runtime Tools**.
The extension imports the policy entry matching the current workspace into a user-local
activation file and writes `LPC_MCP_AUTH_FILE` into the selected MCP configuration.
Only `compile` and `test` are enabled by this command. Run **LPC: Confirm LPC Local Runtime Reload**
when a specific reload is planned. Run **LPC: Confirm LPC Local Runtime Debugging** before creating
an independent debugger session. Both commands show a modal confirmation and retain only capabilities
still allowed by the source policy. Run **LPC: Disable LPC Local Runtime Tools** to remove the activation
file and the environment entry from the selected MCP configuration.

对于已有的本机开发策略，运行 **LPC: 启用 LPC 本地运行时工具**。
扩展会把匹配当前工作区的策略复制到用户目录，并在所选 MCP 配置中写入
`LPC_MCP_AUTH_FILE`。这个命令只启用 `compile` 和 `test`。
准备执行特定重载时运行 **LPC: 确认 LPC 本地运行时重载**，准备建立独立调试会话时运行
**LPC: 确认 LPC 本地运行时调试**。两个命令都会弹出模态确认，并且只保留源策略仍允许的能力。
运行 **LPC: 停用 LPC 本地运行时工具** 可以删除启用文件及所选 MCP 配置中的环境变量。

After changing the activation policy, reload the MCP server in VS Code, Cursor or the current MCP client.
The server reads the policy on each tool-list request, so the visible tools follow the current policy.

更新启用策略后，请在 VS Code、Cursor 或当前 MCP 客户端中重载 MCP server。
server 会在每次工具列表请求时重新读取策略，因此显示的工具会随当前策略变化。

The first implementation reuses the existing project compile mode and policy file. It accepts
the policy path from the process environment or asks you to select it. It does not scan for
drivers or add a driver capability handshake. It does not ask you to re-enter PID or process
creation time.

第一版启用流程复用项目现有编译模式和策略文件，优先使用进程环境中的策略文件，否则提示选择该文件。
它不会扫描 driver，也不增加 driver 能力握手，更不会要求重新填写 PID 或进程创建时间。

## Setup / 配置

1. Start a dedicated driver with an absolute `mudlib directory` matching the MCP project root.
   Use a local ASCII config path. Keep the `driver` and `lpccp` executables outside the project.
   Windows uses the named-pipe service. Linux and macOS use the per-user Unix socket selected by
   `XDG_RUNTIME_DIR`.
2. Record the actual driver PID, not the launcher PID. On Windows, `started` is the driver's
   Windows creation-time FILETIME. On Linux and macOS it only needs to be a non-zero local marker;
   the sidecar verifies the PID, executable path and socket owner on those platforms.
3. Create a private JSON file outside the project. Set the environment variable
   `LPC_MCP_AUTH_FILE` in the MCP client to its absolute path. Launch the same
   `lpc-language-server[.exe] --mcp --project <project-root>` used for static queries.
4. Grant only the operations you need. Refresh the tool list after changing the file.
   Restarting the driver requires updating the PID and the platform-specific `started` marker.

在隔离驱动配置中设定绝对路径 `mudlib directory : D:/mud-dev`。驱动配置文件使用本机
ASCII 绝对路径，修改后需重启该开发实例。Windows 使用命名管道，Linux 和 macOS 使用
`XDG_RUNTIME_DIR` 下的当前用户 Unix socket。请核对实际 driver 进程，示例 PID 需替换为
本次运行值。Windows 的 `started` 填写 driver 创建时间 FILETIME，Linux 和 macOS 填写非零
本地标记即可，sidecar 会核对 PID、可执行文件路径和 socket 所有者。

```powershell
$driver = Get-Process -Id 12345
$driver.Path
$driver.StartTime.ToUniversalTime().ToFileTimeUtc().ToString()
```

Example authorization file. Replace paths, PID and the decimal FILETIME string.
以下示例仅授权编译和测试。确需替换对象时才在 `allow` 数组中单独加入 `"reload"`。

```json
{
  "instances": {
    "dev": {
      "project": "D:/mud-dev",
      "lpccp": "D:/tools/fluffos/lpccp.exe",
      "driver": "D:/tools/fluffos/driver.exe",
      "config": "D:/mud-dev/etc/config.test",
      "pid": 12345,
      "started": "134100000000000000",
      "directories": ["checks", "sandbox/npc"],
      "allow": ["compile", "test"],
      "timeoutMs": 15000
    }
  }
}
```

Keep the policy and executable directories writable only by the trusted local operator.
Do not place them in a checkout or allow the model to change them. These checks do not sandbox
arbitrary LPC dependencies or protect against a malicious local process replacing a trusted file.
The sidecar verifies the pipe owner before calling lpccp and after the result. The client
opens a separate connection, so keep the instance stable throughout each request.

授权文件和可执行文件应仅由可信本机操作员维护。将授权文件的绝对路径作为客户端环境变量
`LPC_MCP_AUTH_FILE` 传入，不能通过工具参数指定。每次枚举和调用均重读授权。
服务根据配置路径计算管道 ID，在调用前和返回后核实管道服务端 PID、进程创建时间、镜像路径。
检查连接与 lpccp 实际请求是分开的，请勿在运行中切换实例。目录限制只约束入口文件，
被加载的 LPC 仍可调用其他对象，因此需隔离数据库、外部命令及网络依赖。

## Calls / 调用

All three tools accept exactly two arguments. Use a granted alias and a project-relative
single file under an approved directory. No command, ID, config, mode or URL arguments are accepted.
Use forward slashes. Headers, directories, aliases through links and ambiguous .c/.lpc pairs are refused.

三个工具的参数相同，只接受实例别名和已授权目录内的单个文件。使用正斜杠。
文件名允许字母、数字、空格、下划线、点和连字符。仅支持 .c 和 .lpc，拒绝隐藏路径、
目录、头文件、越界和同名双后缀目标。

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"lpc_test","arguments":{"instance":"dev","file":"checks/timer.c"}}}
```

| Tool | lpccp arguments | Semantics / 语义 |
| --- | --- | --- |
| `lpc_compile` | `--compile-only` | First load can initialize the object. 已加载时返回 unverified，不替换对象。 |
| `lpc_test` | `--dev-test --compile-only` | Tests the runtime object. 优先使用已加载对象，不能证明磁盘修改已生效。 |
| `lpc_reload` | `--reload-loaded` | May destroy and load. 可能销毁再加载，未加载时会加载。必须另行核对行为，不保证状态保留。 |

A passing test must return a JSON string with an explicit verdict, e.g. `{"ok":true}`.
Boolean or 0/1 fields `ok`, `success`, `passed` are supported. A false verdict or nonzero
`failed` count fails the test. Unrecognized result objects are unverified.
The transport exit code alone cannot establish a passing assertion.

`dev_test()` 必须返回 JSON 字符串。入口缺失返回 `compile_status=ok` 与 `test_status=missing`。
返回 JSON 但无明确判定时为 `unverified`。断言失败为 `assertion_failed`，运行时错误为
`runtime_error`。修改文件后先按授权重载，再单独运行测试。旧对象仍在运行时不得把旧测试结果当作新代码验证。

The response includes operation, instance, target, phase, reason, exit_code, compile_status,
test_status, elapsed_ms and state. The reload affected list names the requested entry,
not a transitive dependency inventory. Diagnostics retain positions and severity. Raw traces,
stdout, stderr and arbitrary test payloads are omitted. Numeric observations are limited to
actual, expected, calls, sentinel and generation.

每个 MCP 进程串行执行，等待队列最多 32 项。客户端默认限时 15 秒，可配置 100–120000 毫秒，
输出合计上限 256 KiB。仅返回诊断位置和严重性，每类至多 32 条，原始日志请在可信本机检查。
`instance_verified` 表示驱动身份已复核，业务状态仍需独立行为断言。
超时或取消只能终止客户端，驱动可能已经执行请求。遇到 `state=unknown` 或取消无响应时，
先检查实例和对象状态，切勿自动重复。若重载失败，旧对象可能已不存在，必要时重建干净开发实例。

## Disable / 停用

Remove the grant or unset the environment variable and restart MCP. No loaded state is rolled back.
删除对应权限或移除环境变量并重启 MCP。撤销授权不会撤销已执行的操作。
详见 [0.62 验收记录](ai-062-validation.md)。
