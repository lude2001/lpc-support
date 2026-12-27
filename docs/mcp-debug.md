# Local FluffOS debugging / 本机运行时调试

Debugging uses the current project's maintained FluffOS driver and its loopback DAP settings. It does not require `LPC_MCP_AUTH_FILE`, a second driver or a separate grant file. The driver can be started from VS Code or by the existing project launcher.

调试工具直接使用当前项目维护版 FluffOS driver 的回环 DAP 配置。不需要 `LPC_MCP_AUTH_FILE`、第二个 driver 或单独授权文件。driver 可以由 VS Code 或项目已有启动命令启动。

## Driver configuration / Driver 配置

The driver configuration must contain a loopback debugger address, a debugger port and a non-empty debugger password. The master must allow the loopback debugger connection. Keep these settings in the existing driver configuration used by `configHellPath`.

driver 配置需要包含回环 debugger 地址、端口和非空密码。master 需要允许本地调试连接。这些设置继续放在 `configHellPath` 指向的现有 driver 配置中。

```text
debugger address : 127.0.0.1
debugger port : 4711
debugger password : <private value>
```

The project can declare the heartbeat file and pause limit in its MCP block:

项目可以在 MCP 区块中声明心跳文件和暂停上限：

```json
{
  "mcp": {
    "server": "lpc",
    "transport": "stdio",
    "runtime": {
      "debug": "explicit"
    },
    "debug": {
      "heartbeat": "data/dap-pulse",
      "pauseSeconds": 30
    }
  }
}
```

A preloaded object should update the heartbeat file from the game loop with a strictly increasing decimal counter. The MCP server reads the same project configuration and attaches to the current driver.

预加载对象应当由游戏循环持续写入递增的十进制心跳值。MCP server 读取同一项目配置并连接当前 driver。

## Tool sequence / 工具顺序

Use `lpc_attach` with `{"instance":"project"}` and pass the returned `session` to later calls. Paused operations also require the current `generation`.

使用 `{"instance":"project"}` 调用 `lpc_attach`，后续调用传回返回的 `session`。暂停状态下的操作还要传当前 `generation`。

| Tool | Purpose / 用途 |
| --- | --- |
| `lpc_attach` | Attach to the current loopback driver. 连接当前回环 driver。 |
| `lpc_debug_status` | Read pause state, generations and asynchronous test results. 读取暂停状态、代次和异步测试结果。 |
| `lpc_breakpoint` / `lpc_logpoint` | Add a breakpoint or logpoint. 设置断点或日志点。 |
| `lpc_stack` / `lpc_variables` / `lpc_evaluate` | Inspect the paused state. 查看暂停现场。 |
| `lpc_step` / `lpc_continue` | Step or resume the driver. 单步或恢复驱动。 |
| `lpc_disconnect` | Remove stops, resume and verify heartbeat. 清理断点、恢复并核对心跳。 |

A breakpoint pauses the entire driver. Disconnect and verify heartbeat recovery before switching clients. The MCP client should inspect the returned state and must not automatically repeat an ambiguous operation.

断点会暂停整个驱动。切换客户端前先断开并核对心跳是否恢复。遇到状态不明确时先检查现场，不要自动重复操作。
