# MCP definition preview / MCP 定义查询预览

## Start / 启动

Use the executable from the installed target-specific extension, or build it with
`npm run build:rust`. Configure a stdio server with a separate process for each trusted project.
Use an absolute path for the executable and the root. On Windows append `.exe` to the command.
After an extension upgrade, check the versioned installation path again.

从当前平台的扩展安装目录选择二进制，或用 `npm run build:rust` 构建。
每个可信项目独立启动一个进程。命令和项目根建议使用绝对路径，Windows 需加 `.exe`。
升级扩展后重新核对安装路径。以下为通用 stdio 配置示例。

```json
{
    "mcpServers": {
        "lpc": {
            "command": "/path/to/extension/dist/bin/lpc-language-server",
            "args": ["--mcp", "--project", "/path/to/mudlib"]
        }
    }
}
```

Without arguments the binary still serves LSP. MCP uses one JSON-RPC message per line,
negotiates 2025-11-25, 2025-06-18, 2025-03-26 or 2024-11-05, and exits on stdin EOF.
Send `initialize`, then `notifications/initialized`, then `tools/list` or `tools/call`.
Cancel an in-flight request with `notifications/cancelled` and its `requestId`.
No response is expected for a cancelled call. Log output is separate from stdout.

无参数仍启动 LSP。MCP 通过标准输入输出传输单行 JSON-RPC，初始化后才开放工具。
取消请求使用原请求 ID，关闭标准输入即可退出。无需编辑器、驱动、网络监听或写权限。

## lpc_definition

Example request for the [A2 fixture](../test/ai-query/) after initialization. 初始化后，以下请求查询样例中的继承定义。

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"lpc_definition","arguments":{"file":"player.c","line":6,"column":26}}}
```

Use project-relative paths with forward slashes. Both input and output use 1-based lines and UTF-16 columns.
The range end is exclusive. The same JSON is returned in `structuredContent` and as text.
Example result with an illustrative project ID follows.

路径相对项目根，使用正斜杠。行列均从 1 开始，列按 UTF-16 代码单元计算，结束位置不包含在范围内。
返回的结构化结果与文本 JSON 等价，项目标识仅在本次进程内有效。

```json
{
    "projectId": "example",
    "snapshotVersion": 1,
    "source": "disk",
    "status": "ok",
    "items": [{
        "file": "base.c",
        "source": "visible",
        "range": {
            "start": { "line": 2, "column": 5 },
            "end": { "line": 2, "column": 22 }
        }
    }],
    "truncated": false,
    "nextCursor": null
}
```

| Field | Meaning / 说明 |
| --- | --- |
| `ok` | One static target. 一个静态目标。 |
| `not_found` | No definition at this point. 此位置没有找到定义。 |
| `uncertain` | Multiple candidates, unresolved member or workspace fallback. 多个候选、未解析的成员或全局同名回退，不证明运行时目标。 |
| `items[].source` | `local`, `visible`, `macro`, `directive`, `scoped`, `member`, `workspace_fallback`. 对应本文件、可见依赖、宏、指令、限定名、成员和工作区回退。 |
| `nextCursor` | Up to 50 targets per page. Repeat the same arguments with `cursor` set to this value. 每页最多 50 项，续查需保持原文件、坐标及会话。 |
| `isError` | Tool failures have `status=error` and a short `reason`. 参数结构错误或未知工具返回 JSON-RPC 错误。 |

## Snapshot and recovery / 快照与恢复

The first valid query builds an in-memory index of saved `.c` and `.h` files.
This preview has one snapshot per process. **Restart after saving files or configuration.**
It reads analysis settings from `lpc-support.json` and its project-relative `configHellPath`
(default `config.hell`). The root cannot be overridden by a tool call.
There are no write, compile, reload or shell tools. Remove the stdio entry to disable MCP.

首次有效查询建立独立内存索引，不读取未保存缓冲区，也不共用 LSP 可写缓存。
**保存文件或配置后请重启 MCP 进程。** 本轮尚未提供文件监听和增量刷新。
只读取预处理定义、实例解析映射和驱动配置中的分析路径，不执行编译配置。
遇到 `invalid_path` 或 `invalid_config` 请核对项目根与配置路径，禁止越界和链接逃逸。
遇到 `invalid_position` 请检查行列及 UTF-16 边界，遇到 `invalid_cursor` 请从第一页重新查询。
若索引失败，请先检查文件权限和 UTF-8 编码，再重试。移除 stdio 配置即可停用 MCP。

## Verification / 验证

Run `npm run test:rust-smoke` and `npm run test:mcp-smoke` against the same binary.
Set `LPC_RUST_SERVER_PATH` to test an extracted VSIX executable.
Both suites share [the same target positions](../scripts/query-baseline.mjs).

Windows x64 本地验证已从预览 VSIX 解包并比对二进制哈希，两个协议的冒烟均通过。
使用临时配置的 Codex CLI `0.180.0-alpha.5`，通过 app-server 枚举并实际调用
`lpc_definition`，结果与上方示例位置一致。没有发起模型请求。Claude Code、Gemini CLI 未测。
本次验证覆盖定义查询，路线图 A1–A5 尚未整体验收。
