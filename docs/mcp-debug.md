# Local FluffOS debugging / 本机运行时调试

**Windows only, disabled by default.** A stop freezes the entire driver. Use a disposable,
trusted, loopback-only development mudlib with synthetic data. Debug access covers
the whole VM, including object names and stack frames. Field-name masking is best
effort. Never grant it on production or a server with player data.

**仅限 Windows 隔离开发服，默认关闭。** 暂停会冻结整个驱动。调试权限能读取全服对象与调用栈，
目录限制只约束设置断点及编译、测试、重载目标。常见密码、令牌字段按名称遮盖，无法识别任意
变量或日志中的秘密。请使用不含真实玩家或凭据的测试副本。

## Setup / 配置

1. Follow [local authorization](mcp-runtime.md) for the project, driver image, PID, creation
   time and config. Set `debugger address : 127.0.0.1`, `debugger port : 4711` and
   `debugger password : <private random value>` before launch. Master must explicitly
   allow the peer via `valid_debugger(string remote_ip)`. Only allow loopback.
2. Have a preloaded object overwrite a regular file inside the mudlib every second
   with a strictly increasing decimal counter. Use the game loop, never an external timer.
   The counter must exist and advance before attaching.
3. Add this member to the selected instance in the private `LPC_MCP_AUTH_FILE` outside
   the workspace. Use the same password. Keep both files private. For debug only,
   omit `lpccp` and set `allow` to `[]`. Grant `test` separately for asynchronous tests.

按照[开发服配置](mcp-runtime.md)固定本次启动的驱动身份。配置回环端口与非空密码，master 只放行
本地调试连接。预加载对象每秒从游戏循环覆盖写入递增整数。心跳文件需在连接前存在。
将下列 `debug` 字段加入工作区外授权文件的对应实例。密码必须与驱动相同，禁止提交。
仅调试可省略 `lpccp`，保留空的 `allow` 列表。异步测试还需要独立的测试授权。

```json
{
  "debug": {
    "port": 4711,
    "token": "<same private random value>",
    "heartbeat": "data/dap-pulse",
    "pauseSeconds": 30
  }
}
```

## MCP contract / 调用顺序

All tool names below use the `lpc_` prefix. Supply the returned `session` after attach.
For paused operations also pass the current `generation`. Read `tools/list` for exact schemas.
Paths are saved project-relative files with forward slashes. Lines start at 1.
Paging uses `start` (zero based) and `count` (1–100, default 30).

下表工具统一带 `lpc_` 前缀。附加后传回 `session`，暂停操作还须传当前 `generation`。
行号从 1 开始，分页从 0 开始。使用已保存文件的项目相对路径和正斜杠。

| Tool | Inputs and result / 用法 |
| --- | --- |
| attach | `{"instance":"dev"}` → session, instance, capabilities, pauseSeconds. 同时只接受一个控制会话。 |
| objects, inspect | Filter with `filter`, then pass an exact object `name`. 列表和对象全局变量分页，后者在客户端切页。 |
| breakpoint, logpoint | `file`, `line`, optional `condition`, `hitCondition` (e.g. `"== 2"`), plus required `logMessage` for logpoints (e.g. `"now={now}"`). 同行覆盖，更新会重置该文件的命中计数。检查返回的 breakpoints，verified 为 false 且无错误时等待绑定。 |
| test | `{"instance":"dev","file":"checks/timer.c","session":"<id>"}` → testRunning. 附加后用此异步形式，受理不代表断言成功。 |
| debug_status | Poll paused, stop, generation, last 32 binding/log events, testRunning and test. 等待 testRunning 为 false 后核对 test.ok、debug_wait_ms 和 execution_ms。日志可能稍晚到达。 |
| stack | Optional threadId, frameId. Returns threads, stackFrames and selected scopes. 默认主线程和本页首帧。 |
| variables, evaluate | Use variablesReference from scopes or children, or frameId and expression such as `now + 10`. 只接受只读标量表达式子集，不允许赋值或函数调用。 |
| step, continue | Step kind is in, over or out. Wait for another stop or advancing heartbeat. 恢复后旧代次及引用立即失效。 |
| clear_breakpoints | Optional file and line. 不传清空本会话全部断点。 |
| disconnect | Detach, remove stops, resume and verify heartbeat. 退出时检查 heartbeatVerified。 |

Test time includes a separate allowance of one pause budget plus five seconds.
The watchdog bounds each pause to 1–30 seconds (default 30). The driver sends no
continued event in this build. The adapter checks the command response and then a new
stop or counter increase. Disconnect uses FluffOS detach semantics, including on TCP loss.
A failed or cancelled test can still have changed live state. Never retry automatically.

## Recovery / 故障恢复

- `dap_port_closed`, `unsupported_driver`, `dap_busy_or_unsupported`: check build, port and
  existing debugger. 核对构建和监听端口，先由旧客户端释放会话。认证拒绝后驱动会短暂限流。
- `authentication_failed`, `master_denied`, `dap_busy_or_instance_mismatch`: check password,
  master policy, PID, image and creation time. 核实授权，不关闭认证或放宽监听范围。
- `stale_pause`: refresh status and stack. 重新获取本代的栈帧和变量引用。
- `pause_timeout`, `heartbeat_timeout`, lost connection or `resume_unconfirmed_check_driver`:
  check the counter and a harmless command independently. If still stalled, stop and
  rebuild the disposable instance. 暂停超时自动断开，无法确认恢复时检查心跳和命令，必要时重建隔离实例。
- To disable, disconnect, verify recovery, remove the debug grant and restart the MCP client.
  禁用时先断开并核验心跳，再撤权。关闭驱动调试端口需修改配置并重启开发服。静态查询独立可用。

See [validation and limitations](ai-063-validation.md) and the [executable fixture](../scripts/dap-integration.mjs).
