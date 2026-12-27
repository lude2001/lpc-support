# LPC MCP 与本地 FluffOS 驱动协同方案

状态：直接复用模式已实现，Rust sidecar、VS Code、Cursor、Codex 和其他 MCP 客户端共享项目现有 driver 与 `lpccp` 配置。

## 1. 目标

让 AI 客户端直接参与项目原有的开发流程。用户可以从 VS Code 面板启动 driver，也可以让 AI 使用项目已有启动命令启动 driver。MCP 复用同一项目配置，不创建第二个 driver，不要求外部授权文件。

## 2. 责任边界

| 层 | 负责内容 |
| --- | --- |
| Rust sidecar | 静态索引、定义、引用、悬停、符号、诊断，以及 MCP 运行时工具入口 |
| LPC 扩展 | MCP 配置助手、稳定 sidecar 路径、项目配置读取、VS Code 启动命令 |
| FluffOS 维护版 driver | 编译服务、`lpccp`、测试入口、受控重载和 DAP 调试 |
| 官方 FluffOS 核心 | VM、编译器、对象模型、事件循环和标准能力 |

## 3. 项目配置

MCP 读取工作区根目录的 `lpc-support.json`。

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
    },
    "debug": {
      "heartbeat": "data/dap-pulse",
      "pauseSeconds": 30
    }
  }
}
```

`compile.mode` 使用 `local` 时，MCP 按项目现有的两种配置模式调用 `lpccp`。
`useSystemCommand: true` 使用系统 `PATH` 中的 `lpccp`，否则使用 `lpccpPath`。
`configHellPath` 继续指向当前 driver 使用的配置文件。

## 4. MCP 运行时行为

- 没有 `LPC_MCP_AUTH_FILE` 依赖。
- 不读取外部授权 JSON。
- 不扫描 driver，也不要求 driver capability handshake。
- 不要求 driver 以特殊参数启动。
- 不要求用户另起隔离 driver。
- 从项目配置派生 `project` 实例名称。
- `lpc_compile`、`lpc_test` 和 `lpc_reload` 直接复用当前 compile service。
- driver 可以由 VS Code、项目启动器或 AI 启动。
- 多个 driver 实例由项目配置选择的 compile service 路径区分。

这些工具的参数仍然只允许项目相对文件名。目录、头文件、越界路径、路径注入和同名 `.c` / `.lpc` 目标继续拒绝。

## 5. 调试

维护版 driver 的 DAP 配置继续放在 driver 配置文件中。调试地址必须是回环地址，项目 MCP 配置声明心跳文件。MCP 读取当前项目配置并附加到当前 driver，不需要外部授权文件。

断点会暂停整个 driver。调试工具只在 driver 配置提供回环 DAP、端口和密码时可用。VS Code 调试适配器和 MCP 使用同一项目根目录与 driver 配置。

## 6. 客户端接入

`LPC: Configure LPC MCP` 只写入稳定 sidecar、`--mcp` 和项目根目录。它不会写入授权环境变量。

`LPC: Validate LPC MCP Setup` 检查 sidecar、项目配置、`configHellPath` 和静态工具。编译、测试、重载和调试工具由 MCP server 直接根据项目配置列出。

## 7. 测试边界

回归重点是江湖英杰传和维护版 FluffOS 驱动的现有开发流程：

- VS Code 启动 driver 后使用 MCP 编译、测试和重载
- AI 启动 driver 后使用同一 MCP 入口
- `lpccp` 系统命令和项目显式路径两种模式
- Windows named pipe
- Linux 和 macOS Unix domain socket
- 无外部授权文件时运行时工具仍能出现
- 调试配置缺失时不伪造调试工具

本方案优先服务本地开发项目。生产 driver 没有 compile service 或 DAP 能力时，MCP 不会凭空创建这些能力。
