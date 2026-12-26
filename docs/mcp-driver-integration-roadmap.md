# LPC MCP 与本地 FluffOS 驱动协同方案

状态：阶段一至阶段五已实现并完成本地验证，阶段六第一批 transport 已实现。Medicus 已完成 Linux 原生 driver/lpccp、Rust sidecar 发布构建和江湖英杰传真实项目回归；macOS Intel 和 Apple Silicon runner 也已完成原生 driver、lpccp、Rust sidecar 以及 Unix socket MCP 回归。

## 1. 目标

建立 LPC 扩展、Rust sidecar 和本地维护版 FluffOS 驱动之间的清晰边界，让 VS Code、Cursor 以及其他 MCP 客户端能够使用统一的 LPC 工具链。

方案遵循以下约束：

- Rust sidecar 负责静态语言分析和只读 MCP。
- 本地 FluffOS 扩展负责编译、测试、受控重载和运行时调试。
- 官方 FluffOS 核心保持稳定，尽量减少内核改动。
- 本地专用能力留在维护版仓库，不以贡献官方仓库为目标。
- 静态 MCP 无需运行时授权；编译和测试一次启用，重载和调试单独确认。
- 任何跨平台声明都以真实构建和真实项目回归为依据。

## 2. 当前基础

### 2.1 LPC 扩展

扩展已经具备 Rust 语言服务器和五项只读静态 MCP 工具：

- `lpc_definition`
- `lpc_references`
- `lpc_hover`
- `lpc_symbols`
- `lpc_diagnostics`

当前已经加入两个本地命令：

- `LPC: Configure LPC MCP`
- `LPC: Validate LPC MCP Setup`

配置助手可以复制 stdio 配置，也可以创建或更新 Cursor 项目配置和通用工作区配置。验证命令会检查工作区、Rust sidecar、项目配置和静态 MCP 工具。

生成的 sidecar 路径使用当前机器上的扩展安装路径，因此生成文件适合本机使用。提交到团队仓库前需要由使用者重新生成或调整路径。

### 2.2 本地 FluffOS 驱动

本地驱动已经包含以下维护版能力：

- `src/extensions/compile_service/` 下的运行时编译服务和 `lpccp`
- 编译、测试和受控重载请求
- `src/debugger/` 下的 plain-TCP DAP 调试器
- Windows 本地开发服务的 named pipe、身份校验和独立运行时授权

运行时编译服务当前由 `ENABLE_LUDE_COMPILE_SERVICE` 控制，默认关闭。核心 driver 只保留少量条件编译钩子，本地实现集中在扩展目录。

## 3. 职责边界

| 层 | 负责内容 | 不承担的内容 |
| --- | --- | --- |
| Rust sidecar | 静态索引、定义、引用、悬停、符号、静态诊断 | 驱动运行时状态、对象重载、断点执行 |
| LPC 扩展 | MCP 配置、连接检查、能力展示、客户端适配 | 复制一套驱动运行时逻辑 |
| FluffOS 本地扩展 | 编译、测试、重载、调试、运行时状态 | 静态语言服务器功能 |
| 官方 FluffOS 核心 | 官方 VM、编译器、对象模型、事件循环和标准能力 | LPC 项目专用 MCP 管理逻辑 |

## 4. 授权分层

授权只用于有运行时副作用或高敏感度的能力。静态 MCP 使用编辑器自身的工作区信任和 MCP server 信任，不读取 `LPC_MCP_AUTH_FILE`，也不要求绑定 driver 实例。

| 能力层 | 默认状态 | 启用方式 | 额外约束 |
| --- | --- | --- | --- |
| 静态 MCP | 可用 | 配置 sidecar 并通过静态验证 | 只读取已保存项目文件 |
| 编译和测试 | 关闭 | 一次执行“启用本地运行时工具” | 绑定项目和当前 driver 实例 |
| 重载 | 关闭 | 每次单独确认，或显式加入本地策略 | 可能销毁对象和运行时状态 |
| 调试 | 关闭 | 单独确认并建立调试会话 | 可以读取全局 VM，暂停会冻结整个 driver |

### 4.1 本地运行时工具的启用状态

新增的本地启用流程只写入用户目录中的状态文件，不写入项目仓库。状态至少绑定以下信息：

- 项目根目录
- driver 可执行文件路径
- 当前 driver PID
- driver 启动时间
- compile service 协议版本
- 已启用的能力集合

驱动重启或身份发生变化后，编译和测试能力需要重新确认。这个状态用于防止误连旧进程或其他项目的 driver，也用于记录用户明确启用过的运行时能力。

### 4.2 操作确认

- 编译和测试在用户确认启用本地运行时工具后可连续使用。
- 重载每次调用前单独确认，或由用户明确加入仅限本机的策略。
- 调试每次建立会话前单独确认。
- 撤销本地运行时启用状态后，新的调用立即被拒绝。已执行的重载或调试操作不会自动回滚。

## 5. 实施阶段

### 阶段一，完善插件侧配置和验证

目标是把当前 MCP 助手整理成稳定的本地工具入口。

工作项：

1. 将“可移植 MCP 配置”改名为“生成 stdio MCP 配置”。
2. 明确提示生成配置中的 sidecar 路径属于当前机器。
3. 复用现有项目配置服务，避免 MCP 验证逻辑自行解析第二套配置规则。
4. 增加多根工作区处理。
5. 在 `README.md` 和 `README.zh-CN.md` 增加两个命令的使用说明。
6. 默认只配置五项静态 MCP 工具。
7. 静态 MCP 完全不读取 `LPC_MCP_AUTH_FILE`。
8. 静态配置中不写入运行时授权、调试授权或密码。

验收条件：

- Windows、Linux、macOS 的静态 sidecar 均能完成验证。
- 已有 MCP 配置中的其他 server 不受影响。
- 配置 JSON 损坏时不会覆盖原文件。
- 缺少运行时驱动时，静态 MCP 仍然可以独立使用。

### 阶段二，复用现有本地编译配置

目标是让 MCP 运行时工具完全复用项目现有的本地编译配置，不扫描进程，也不自动选择 driver。

配置来源保持现有约定：

- `compile.mode` 必须为 `local`。
- `compile.local.useSystemCommand: true` 使用系统 PATH 中的 `lpccp`。
- `compile.local.useSystemCommand: false` 使用 `compile.local.lpccpPath` 指定的 `lpccp`。
- `configHellPath` 继续指向当前开发 driver 使用的配置文件。
- 现有本地运行策略继续提供 driver 路径、PID、启动时间、允许目录和实例身份。

实现边界：

- 复用现有 `CompilationService` 的配置解析和路径解析。
- 复用现有 named pipe、策略文件和 driver 身份校验。
- 显式指定 `lpccpPath` 时，启用流程核对策略中的 `lpccp` 路径。
- 使用系统命令时，保留策略中的实际 `lpccp` 路径，不额外扫描 PATH 或进程。
- 不新增 driver capability handshake。
- 不修改 VM、编译器、对象模型、事件循环和 compile service 协议。

验收条件：

- 两种本地编译模式都能完成启用流程。
- 远程编译模式不能启用本地运行时工具，并给出明确提示。
- 指定的 `lpccpPath` 与运行策略不一致时拒绝启用。
- 现有 `lpccp` 请求行为保持不变。

### 阶段三，实现本地运行时工具的一次启用

新增 `LPC: Enable Local Runtime Tools` 和对应的撤销命令。

实施步骤：

1. 检查当前项目 `compile.mode` 是否为 `local`。
2. 读取 `useSystemCommand` 和 `lpccpPath`，沿用现有的两种本地编译模式。
3. 读取进程环境中的策略文件，或提示用户选择已有策略文件。
4. 校验策略中的项目根目录和显式 `lpccpPath`。
5. 展示将启用的能力，默认选择编译和测试。
6. 用户确认后，在用户目录生成本地状态文件。
7. 重新读取 MCP 工具列表，让编译和测试工具可用。
8. driver 重启、路径变化或项目变化后要求重新确认。

这个流程替代手工编辑完整的 `LPC_MCP_AUTH_FILE`。兼容现有策略文件的读取能力可以保留，用于旧版本开发环境迁移，但新流程不要求用户手工填写 PID 和启动时间，也不尝试自动发现 driver。

### 阶段四，让插件按配置和启用状态动态使用运行时工具

插件读取项目配置和本地启用状态后，决定是否显示或启用以下工具：

- `lpc_compile`
- `lpc_test`
- `lpc_reload`
- 运行时调试工具

运行时工具只有在以下条件同时满足时才可用：

- 项目的 `compile.mode` 为 `local`。
- 项目身份和配置路径匹配。
- 本地运行时工具已启用。
- 驱动处于开发模式。

新的判断顺序是：

- 静态工具只检查 sidecar 和项目文件。
- 编译和测试检查本地运行时启用状态及 driver 身份。
- 重载额外要求本次操作确认。
- 调试额外要求建立独立调试会话并完成确认。

静态 MCP 始终可以单独使用。运行时工具的失败需要区分能力缺失、未启用、未确认、目标不存在、编译失败、测试失败、重载失败和服务退出。

当前实现：

- 基础启用只复制 `compile` 和 `test`，MCP 进程按当前策略动态枚举工具。
- 新增 `LPC: Confirm LPC Local Runtime Reload`，确认后才把 `reload` 加入用户本地策略。
- 新增 `LPC: Confirm LPC Local Runtime Debugging`，确认后才保留调试配置并显示调试工具。
- 重新启用其他能力时会保留仍被源策略允许的既有确认，源策略撤销的能力不会被保留。
- 更新策略后需要重载 MCP server，工具列表才会刷新。

### 阶段五，使用江湖英杰传进行联合回归

在隔离开发服中验证：

- 单文件编译
- 目录编译
- 测试入口执行
- 已加载对象重载
- 编译失败诊断回传
- 重载失败后的状态恢复
- 调试器连接和断点恢复
- 未授权请求拒绝
- 静态 MCP 在没有 driver 的情况下仍然可用
- 编译和测试在一次启用后可连续执行
- 重载未确认时被拒绝
- 调试未确认时无法建立会话
- 驱动重启后的重新连接

任何会销毁运行时对象或暂停整个驱动的操作，都必须使用隔离实例和明确的测试入口。

当前实现已完成一次真实回归。使用江湖英杰传的隔离开发 driver 验证了静态工具独立可用、基础策略只显示编译和测试、编译、`dev_test`、确认后的重载、调试附加、调试状态读取、断开及心跳恢复。临时 driver 配置、策略和测试入口均在回归结束后清理。

### 阶段六，按需增加跨平台运行时传输

阶段六第一批先统一 compile service 协议和本地 transport，目标是让 Linux 和 macOS 可以复用现有的编译、测试和受控重载流程。Medicus 已完成 Linux 原生维护版 driver/lpccp 与 Rust sidecar 发布构建，并使用江湖英杰传隔离实例验证了 MCP 工具发现、编译、已加载对象重载和 Telnet 工作流。项目的 `dev_test()` 已退役，因此 `lpc_test` 的 `test_missing` 响应作为明确错误路径纳入回归。macOS Intel 和 Apple Silicon runner 已通过同一套原生 transport 回归。

- Windows named pipe
- Linux Unix domain socket
- macOS Unix domain socket

阶段六第一批实现内容：

- FluffOS compile service 和 `lpccp` 共用同一套换行分隔 JSON 协议和请求执行器。
- Windows 保留 named pipe，Linux/macOS 使用用户运行时目录下的 Unix domain socket。
- Unix socket 父目录限制为当前用户，socket 文件限制为当前用户可读写，并在 driver 停止时清理。
- Rust sidecar 在 Unix 平台读取同一份策略，校验 `lpccp`、driver 进程和 socket 身份后再提供运行时工具。
- 不新增 driver 自动发现或 capability handshake。

下一批工作是把 Linux/macOS 的原生构建产物接入正式 Release 资产，并分别验收跨平台调试通道。Linux/macOS compile-service MCP transport 已有原生 runner 和真实 sidecar 证据，运行时调试和编辑器附加仍按平台分别验收。

## 6. 安全边界

- 静态 MCP 默认只读取已保存项目文件。
- 静态 MCP 不读取 `LPC_MCP_AUTH_FILE`，不绑定 driver PID 或启动时间。
- 编译和测试通过一次性的本地运行时启用状态控制。
- 重载和调试必须单独确认。
- driver PID、启动时间、镜像路径和项目路径继续用于实例身份校验。
- 不把密码或 `LPC_MCP_AUTH_FILE` 写入生成的静态 MCP 配置。
- 不默认监听公网地址。
- 调试暂停会暂停整个 driver，只允许在隔离开发实例中使用。
- 任何写入运行时状态的工具都必须返回明确的失败阶段和原因。

## 7. 官方合并和本地维护策略

本项目以独立维护版为目标，不把 LPC 项目专用能力整理成官方 FluffOS 的上游贡献。

后续官方版本合并时：

1. 以官方核心版本作为合并基线。
2. 保留 `src/extensions/compile_service/` 和 `src/debugger/` 中的本地能力。
3. 只在确实没有扩展层替代方案时增加核心 hook。
4. 不改动官方 VM、编译器和对象模型来承载 MCP 逻辑。
5. 更新 `docs/superpowers/upstream-merge-tracker.md`，记录官方快照、保留能力、未迁移内容和验证结果。
6. 在 Windows、Linux、macOS 目标上分别执行适用的构建和回归测试。

## 8. 暂缓事项

- 完整的自定义 MCP 生命周期管理器
- 自动授予重载或调试能力
- 将静态 MCP 分析能力迁入驱动
- 大规模修改 FluffOS 内核
- 在没有真实 CI 和项目回归前宣称运行时能力跨平台
- 面向官方仓库的本地功能贡献

## 9. 下一步执行顺序

1. 在 macOS 原生环境重复 transport 回归，并补充 socket 权限和进程身份检查。
2. 把 Linux driver/lpccp、Rust sidecar 和回归脚本接入 CI，并保留 `dev_test()` 缺失时的明确错误断言。
3. 在 macOS 真实项目上补充 MCP sidecar 端到端验证，再评估跨平台调试通道。

每个阶段单独提交和验证。未经明确授权，不执行推送或生产驱动操作。

