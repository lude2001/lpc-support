# 0.62 编译、测试与受控重载验收

2026-12-24，Codex，Windows x64。以 [#35](https://github.com/lude2001/lpc-support/pull/35) 合入后的 `faf9fba` 为基线。
本次为开发构建，未发布。未连接真实游戏实例、业务库或生产环境。

- 预览 VSIX 使用仓库当前版本号，解包后的 sidecar SHA-256 为 `a8cf44eac436e3e0b35ba79ee7f23a936660a9176cd4848f477cd08779b2c73e`。
- 本地 FluffOS 维护版 `54b9bc19`，Windows RelWithDebInfo，driver SHA-256 为 `1722f799aaedc6a3c1afdc7576c5e416efb7e95abd36944b4de054bae840329f`。
- [联调脚本](../scripts/driver-integration.mjs) 将公开 testsuite 复制到独立临时目录，两份配置仅监听回环地址，使用不同端口和管道。临时授权仅覆盖 checks 目录，退出回收本轮子进程和副本。
- [本机授权与工具契约](mcp-runtime.md)说明参数、失效条件、撤销和恢复。未给日常客户端或游戏项目添加权限。

## 结果

| 项目 | 方法 | 观察 |
| --- | --- | --- |
| B1 | 真驱动 | 合法文件加载成功，故意破坏语法得到失败及诊断。第二次 compile-only 返回 unverified。独立观察对象对比原引用相等，哨兵从 38 继续到 39，调用计数为 2。 |
| B2 | 真驱动 | 通过、断言失败、运行时异常、缺失入口、无判定 JSON 分别返回 passed、assertion_failed、runtime_error、missing、unverified。入口缺失时 compile_status 仍为 ok。 |
| B3 | 共享样本及本地子进程 | 退出码 0、1、2，空输出、坏 JSON、仅 stderr、目标不符和退出码矛盾均覆盖。用独立测试进程验证超时、取消和输出上限。未把这些故障注入计作真驱动故障。 |
| B4 | 双实例 | 拒绝错误别名、错误 PID、错误创建时间、另一台进程的配置、缺失客户端、撤销重载、目录越界、链接及参数注入。禁止目标的初始化标记从未出现。重载成功独立复测值为 110。故意引发重载语法失败后复核服务身份，观察对象另行确认旧对象已不存在。 |
| B5 | 真实 Codex CLI 0.180.0-alpha.5 的 app-server | 使用临时 CODEX_HOME 和单一临时会话调用包内 MCP。测试脚本在会话中修改副本，工具执行失败测试、重载和复测。两个伤害时刻为 100 和 103，预期 110，修改前 113，修复后 110。独立文件计数恰为两次。未发起模型请求，未验证模型自主定位或生成补丁。 |

首次身份负例使用早于配置文件的时间，先触发了配置过期保护。改用真实创建时间加一个时间单位后，单独验证了创建时间不符。
撤销授权时旧版工具列表未刷新，改为每次枚举和调用重读后通过。无授权时仅列出五项静态工具，直接请求运行时操作返回 not_authorized。

## 复跑

```powershell
npm run check
npm test -- --runInBand
npm run check:rust
npm run test:rust
npm run test:rust-formatter
npm run test:rust-localization
npm run build:rust
npm run test:rust-smoke
npm run test:mcp-smoke
npm run test:driver-integration -- <Windows-dist> <FluffOS-testsuite>
npm run test:driver-integration -- <Windows-dist> <FluffOS-testsuite> --codex
```

本地 Jest 40 套 345 项、Rust 221 项通过。通过 `LPC_RUST_SERVER_PATH` 指向 VSIX 解包产物复跑双协议和上述两种联调。
[共享样本](../test/lpccp-contract.json)由编辑器本地后端 Jest 与 Rust 协议测试共同使用，既有 HTTP 后端保持原样。
脚本需使用可信的 FluffOS 发行目录和公开测试目录。可选的 --codex 模式要求 PATH 中存在 codex.exe。

## 边界

仅支持 Windows 本机命名管道编译服务。不能仅凭工具调用成功推断磁盘改动生效，需核对独立断言。
权限检查无法沙箱化 LPC 代码。管道身份核验和 lpccp 请求使用独立连接，测试期间应保持可信实例稳定。
停止客户端不能撤回已经发往驱动的操作。重载失败时对象可能已经销毁，必要时用干净副本重建开发服。
尚未进行发布候选长时间稳定性联验、其他平台运行时联调或生产发布。
