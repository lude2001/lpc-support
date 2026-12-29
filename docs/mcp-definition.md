# Read-only LPC tools / MCP 只读查询

## Start / 启动

Use the executable from the installed target-specific extension, or build it with
`npm run build:rust`. Configure a stdio server with a separate process for each trusted project.
Use an absolute path for the executable and the root. On Windows append `.exe` to the command.
After an extension upgrade, check the versioned installation path again.

Projects may declare the expected server contract in `lpc-support.json`:

```json
{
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

This is a project declaration, not a client registration file. It contains no executable
path, credential or runtime grant. The AI client may use it to determine which LPC tools
the project expects, while the client keeps its own MCP registration. Projects without
the declaration remain compatible with the default static tool contract.

从当前平台的扩展安装目录选择二进制，或用 `npm run build:rust` 构建。
每个可信项目独立启动一个进程。命令和项目根建议使用绝对路径，Windows 需加 `.exe`。
升级扩展后重新核对安装路径。以下为通用 stdio 配置示例。

项目也可以在 `lpc-support.json` 中声明预期的 MCP 契约。这个区块只描述项目能力，
不保存客户端配置路径、凭据或运行时授权。没有该区块的旧项目仍按默认只读工具契约兼容。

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

## Tools / 工具

| Name | Required | Optional | Output / 输出 |
| --- | --- | --- | --- |
| `lpc_definition` | file, line, column | cursor | Targets and origin / 候选位置和来源 |
| `lpc_references` | file, line, column | includeDeclaration, cursor | Locations with isDeclaration / 默认含声明，传 false 可排除 |
| `lpc_hover` | file, line, column | — | Markdown contents and range / 类型、签名和可用文档 |
| `lpc_symbols` | query | file, cursor | Name, LSP symbol kind and range / 空串可列出所有符号 |
| `lpc_diagnostics` | — | file, cursor | Code, severity, message and range / 不传文件时检查整个项目 |

For example, use these argument objects with the A2 fixture in the order above.
按表中顺序，以下参数可直接用于公开样例。

```json
[
  {"file":"player.c","line":6,"column":26},
  {"file":"player.c","line":6,"column":59,"includeDeclaration":false},
  {"file":"player.c","line":6,"column":26},
  {"query":"priority"},
  {"file":"broken.c"}
]
```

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
    "indexState": "ready",
    "analysisComplete": true,
    "invalidations": 0,
    "skippedFiles": 0,
    "cachedFiles": 0,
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
| `not_found` | No result (for example, no definition at this point or zero diagnostics for `lpc_diagnostics`). 没有匹配结果（例如此位置没有定义，或 `lpc_diagnostics` 无诊断项且 `items` 为空）。 |
| `uncertain` | Multiple candidates, unresolved member or workspace fallback. 多个候选、未解析的成员或全局同名回退，不证明运行时目标。 |
| `items[].source` | `local`, `visible`, `macro`, `directive`, `scoped`, `member`, `workspace_fallback`. 对应本文件、可见依赖、宏、指令、限定名、成员和工作区回退。 |
| `nextCursor` | Up to 50 targets per page. Repeat the same arguments with `cursor` set to this value. 每页最多 50 项，续查需保持原文件、坐标及会话。 |
| `isError` | Tool failures have `status=error` and a short `reason`. 参数结构错误或未知工具返回 JSON-RPC 错误。 |

## Snapshot and recovery / 快照与恢复

The first valid query builds an in-memory index of saved `.c` and `.h` files.
The next query processes pending file notifications and invalidates affected consumers.
Save to disk and retry if the filesystem has not delivered its event yet.
Configuration changes and lost events trigger a full rebuild. Restart if the watcher fails.
It reads analysis settings from `lpc-support.json` and its project-relative `configHellPath`
(default `config.hell`). The root cannot be overridden by a tool call.
The static section above documents the five read-only tools. Runtime tools are listed from
the project's MCP declaration and reuse its existing driver and `lpccp`; see [local runtime tools](mcp-runtime.md). Remove the stdio entry to disable MCP.

首次有效查询建立独立内存索引，不读取未保存缓冲区，也不共用 LSP 可写缓存。
收到文件通知后，下次查询更新变更文件及其依赖方，递增快照版本并废弃旧游标。
文件事件异步到达，刚保存时可能需要短暂等待后复查。目录结构、配置、全局头文件和事件溢出会触发重建。
传入 `params._meta.progressToken` 可收到建索引、失效、重建、就绪和完成通知。
`analysisComplete=false` 表示有文件被跳过，不能按诊断为空判断项目已通过。
只读取预处理定义、实例解析映射和驱动配置中的分析路径，不执行编译配置。
上面的静态部分只描述五项只读工具。运行时工具由项目 MCP 声明决定，并复用项目现有的 driver 与 `lpccp`，详见[本机运行时工具](mcp-runtime.md)。
遇到 `invalid_path` 或 `invalid_config` 请核对项目根与配置路径，禁止越界和链接逃逸。
遇到 `invalid_position` 请检查行列及 UTF-16 边界，遇到 `invalid_cursor` 请从第一页重新查询。
若索引失败，请先检查文件权限和 UTF-8 编码。遇到 `watch_failed` 请检查系统的目录监听额度并重启。移除 stdio 配置即可停用 MCP。

### Private cache / 私有缓存

Optional local environment variable `LPC_MCP_CACHE_ROOT` selects an absolute private
directory outside the project. Cache entries contain source text. Do not share, sync or commit
them. The MCP process takes an exclusive lock during restore and save. Without the setting
or when busy it uses memory only. Stop MCP and remove its cache directory to reset it.

可选环境变量 `LPC_MCP_CACHE_ROOT` 指定项目外私有目录的绝对路径。缓存包含源码，请勿共享、同步或提交。
未设置或目录被占用时使用内存索引。停用 MCP 后可清除专用缓存。请勿指向 LSP 的缓存目录。

## Verification / 验证

Run `npm run test:rust-smoke` and `npm run test:mcp-smoke` against the same binary.
Set `LPC_RUST_SERVER_PATH` to test an extracted VSIX executable.
Both suites share [the same target positions](../scripts/query-baseline.mjs).

See [0.61 validation](ai-061-validation.md) for measured results and client coverage.
实测结果和未测范围见[验收记录](ai-061-validation.md)。
