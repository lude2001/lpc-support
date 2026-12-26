# 更新日志

所有 LPC[FluffOS] 扩展的重要用户可见变更都会记录在此文件中。

## [Unreleased]

- Added a macOS runtime transport CI job for Intel and Apple Silicon runners. It builds the maintained FluffOS driver and `lpccp`, builds the Rust sidecar, and exercises compile, `dev_test` and reload over a private Unix socket. Both native macOS runners now pass this regression.
- 新增 macOS runtime transport CI job，覆盖 Intel 和 Apple Silicon runner。job 会构建维护版 FluffOS driver、`lpccp` 和 Rust sidecar，并通过私有 Unix socket 回归编译、`dev_test` 和重载。两个原生 macOS runner 已通过这项回归。
- Documented the GitHub Releases asset contract. Each release publishes six platform-specific VSIX packages, while FluffOS `driver` and `lpccp` remain separate runtime assets when provided. The VSIX already contains the matching Rust sidecar.
- 明确 GitHub Releases 发布文件约定。每个版本发布六个平台 VSIX；FluffOS `driver` 和 `lpccp` 在提供时作为独立 runtime 资产发布。VSIX 已经内置匹配的 Rust sidecar。
- Added a bilingual GitHub Release description template with the six VSIX links, optional runtime asset table, source/CI provenance and platform limitations.
- 新增双语 GitHub Release 描述模板，固定六个平台 VSIX 链接、可选 runtime 资产表、源提交和 CI 来源，以及平台限制说明。
- Added a manually triggered `Publish GitHub Release` workflow. It validates tag/version and CI provenance, downloads the six platform artifacts, runs `check:release`, and creates a reviewable Draft Release.
- 新增手动触发的 `Publish GitHub Release` 工作流。它会校验 tag、版本和 CI 来源，下载六个平台 artifact，运行 `check:release`，并创建可人工复核的 Draft Release。
- Synchronized the README and MCP runtime roadmap with the native macOS CI result. Compile-service MCP is now documented as verified on Linux and macOS; debugger and editor attach remain Windows-only.
- 同步 README 和 MCP 运行时方案与 macOS 原生 CI 结果。编译服务 MCP 现在明确记录 Linux/macOS 已验证；调试和编辑器附加仍仅支持 Windows。
- Added a maintained-driver compatibility policy for the bundled efun catalogue. The strict arity audit now distinguishes reviewed editor capabilities from optional or driver-internal efuns instead of treating every FluffOS package declaration as a plugin documentation requirement.
- 新增维护版 driver 兼容策略，用于管理插件内置 efun 文档。严格参数审计现在区分已审核的编辑器能力、可选 package 和 driver 内部 efun，不再把 FluffOS 的所有 package 声明都当成插件文档要求。
- Added `LPC: Configure LPC MCP` and `LPC: Validate LPC MCP Setup`. The setup assistant can copy a portable read-only stdio entry or create/update `.cursor/mcp.json` and `.mcp.json`; validation checks the workspace, Rust sidecar, project configuration and all five static tools without writing runtime or debug credentials.
- 新增 `LPC: 配置 LPC MCP` 和 `LPC: 验证 LPC MCP 配置`。配置助手可以复制可移植的只读 stdio 配置，或创建/更新 `.cursor/mcp.json` 与 `.mcp.json`；验证会检查工作区、Rust sidecar、项目配置和五项静态工具，不会写入运行时或调试授权信息。
- Added one-click local runtime activation. Static MCP remains available without `LPC_MCP_AUTH_FILE`; the activation flow imports only `compile` and `test` from an existing local policy, while reload and debugging remain separately protected.
- 新增本地运行时工具的一次启用流程。静态 MCP 不再依赖 `LPC_MCP_AUTH_FILE`；启用流程只从现有本机策略导入 `compile` 和 `test`，重载和调试继续单独保护。
- Added the first stage-six transport abstraction. Windows keeps the named-pipe compile service, while the maintained driver and Rust sidecar now share a Unix domain socket path for Linux and macOS. Medicus Debian 13 now has native Linux `driver`, `lpccp` and Rust sidecar release builds, plus an isolated Jianghu Yingjie Zhuan MCP compile/reload and Telnet regression. The project's retired `dev_test()` entry returned the expected `test_missing` response. Native macOS validation now passes on Intel and Apple Silicon runners.
- 新增阶段六第一批 transport 抽象。Windows 保留命名管道编译服务，维护版 driver 与 Rust sidecar 已为 Linux/macOS 共用 Unix domain socket 路径。Medicus Debian 13 已完成 Linux 原生 `driver`、`lpccp` 和 Rust sidecar 发布构建，以及江湖英杰传隔离实例中的 MCP 编译、重载和 Telnet 真实回归。项目已退役的 `dev_test()` 入口返回了预期的 `test_missing` 响应。macOS 原生验证已在 Intel 和 Apple Silicon runner 上通过。

## [0.64.2]

- Added separate confirmation commands for local runtime reload and debugging. The base activation still enables only compile and test, while MCP tool enumeration follows the current user-local policy after the MCP server is reloaded.
- 新增本地运行时重载和调试的独立确认命令。基础启用仍只开放编译和测试，重载 MCP server 后，工具列表会按照当前用户本地策略动态变化。
- Added a real Jianghu Yingjie Zhuan regression covering static MCP independence, compile, `dev_test`, confirmed reload, debugger attach, status polling, disconnect and heartbeat recovery. Temporary driver configuration and test files are removed after the run.
- 使用江湖英杰传完成真实回归，覆盖静态 MCP 独立可用、编译、`dev_test`、确认后的重载、调试附加、状态读取、断开和心跳恢复。临时 driver 配置和测试文件在回归结束后清理。

## [0.64.1]

- Fixed definition navigation, hover and completion for statically resolvable `model_get(...)` object methods when UTF-8 content appears near the model registry entry. Added regression coverage for direct chains and assigned model variables.
- 修复模型注册表附近包含 UTF-8 内容时，对可静态解析的 `model_get(...)` 对象方法无法进行定义跳转、悬停和补全的问题；新增直接链式调用及赋值变量调用的回归测试。

### Platform support / 平台支持

| Capability / 能力 | Interface / 接口 | Windows | Linux | macOS |
| --- | --- | --- | --- | --- |
| Language features and Rust LSP / 语言能力与 Rust LSP | Editor / LSP | Yes / 是 | Yes / 是 | Yes / 是 |
| Read-only static MCP, 5 tools / 只读静态 MCP，5 项工具 | `--mcp` stdio | Yes / 是 | Yes / 是 | Yes / 是 |
| Compile, test and reload, 3 tools / 编译、测试和重载，3 项工具 | MCP + local driver / MCP + 本机驱动 | Yes / 是 | No / 否 | No / 否 |
| Runtime debugging, 13 tools / 运行时调试，13 项工具 | MCP debug + DAP | Yes / 是 | No / 否 | No / 否 |
| Editor attach and loaded-object browser / 编辑器附加与对象浏览 | VS Code / Cursor DAP | Yes / 是 | No / 否 | No / 否 |

The Windows-only runtime path uses the maintained FluffOS driver's named-pipe compile service and loopback identity checks. The driver has a native plain-TCP DAP implementation, while the extension's runtime and editor-debug paths remain Windows-only until platform-specific integration is completed.
Windows 专属运行时路径使用我们维护的 FluffOS 驱动命名管道编译服务和回环身份校验。驱动已经具备原生目标上的 plain-TCP DAP 实现，但扩展的运行时和编辑器调试路径仍限于 Windows，等待完成对应平台的集成验证。

## [0.64.0]

- Reduced cold startup time for large LSP and MCP workspaces by preparing files concurrently, with up to four workers per process. Cache checks and unsaved editor changes remain isolated.
- 加快大型工作区的 LSP 和 MCP 冷启动。每个进程最多四路并行分析，保留缓存校验和未保存文档保护。

- Added Windows editor attach debugging and a paged FluffOS object browser. Validated cache contents before reuse and skipped unchanged snapshot writes.
- 新增 Windows 编辑器附加调试、运行时对象筛选与翻页。索引缓存增加内容校验，跳过未变更快照的重复写入。

- Added 13 opt-in Windows FluffOS debugger tools for MCP, including conditional breakpoints, logpoints, stepping and heartbeat-verified recovery. Run tests asynchronously with a debug session.
- 新增 13 项 Windows 本机 FluffOS 调试工具，独立授权，支持异步测试、条件断点、日志点、调用栈、变量、只读求值、单步和心跳恢复验证。

- Added opt-in local Windows MCP tools for compilation, test execution and controlled reloads. The default session remains read-only. Existing editor compilation backends are unchanged.
- Windows 新增可分别授权的 `lpc_compile`、`lpc_test`、`lpc_reload`，区分已加载未验证、测试入口缺失、断言失败、服务不可用和协议异常。默认只启用静态查询。
- Start the bundled server with `--mcp --project <root>` for read-only definition, reference, hover, symbol and diagnostic queries. Saved-file updates are tracked automatically. Fixed missing references to simulated efuns in both LSP and MCP.
- 新增五项只读 MCP 工具，支持定义、引用、悬停、符号与诊断，跟踪已保存文件变化并支持可选的独立缓存。修复 LSP 和 MCP 中模拟 efun 调用点漏报。

## [0.60.0] - 2026-12-23

### 中英文支持

- 命令、设置说明、提示、诊断、快速修复、分析查看器和函数文档界面自动跟随 VS Code 的英文或简体中文显示语言；其他语言回退为英文，用户源码、已有注释和编译器原始输出保留原文。
- 内置 413 份中英文 Efun 文档，支持按 23 个分类浏览和查询函数签名、参数与返回类型。
- 更正部分 Efun 说明中的时间单位、字符串裁剪方向、统计字段及数据库行为描述。
- 本地化 9 个原生代码片段的说明，保留条目键、触发前缀与插入内容；片段隐藏状态和使用记录按语言分别保存。
- 新增独立设置 `lpc.documentation.language`（`zh-cn` / `en`，默认 `zh-cn`），控制文档骨架与 AI 生成注释的写入语言，切换界面语言不会改变该设置或翻译已有注释。

### 工作区索引修复

- 修复跨行宏调用可能导致工作区索引崩溃的问题。独占多行的声明宏现在可以生成符号。右括号后还有逗号等内容时，索引会跳过该调用。

## [0.52.19] - 2026-10-18

### 格式化

- 升级全文与选区格式化：仅调整 CST 节点之间的空白；返回编辑前核对原文 token、语法结构及幂等性，无法安全处理时保持原文，已规范的代码不再产生重复编辑。
- 支持文件中途的预处理指令、条件编译各分支与多行宏，保留 include / inherit 顺序、宏参数原文、注释、字符串、模板字符串及文本块；修复 mapping 冒号与 `::` 调用可能被错误拼接的问题。
- 保留已有空行、各处 LF / CRLF 和文件尾换行；改善嵌套调用与集合、行尾注释、选区起始缩进及控制语句布局。
- 新增 `lpc.format.printWidth`（默认 100，0 关闭自动换行）和 `lpc.format.braceStyle`（默认 Allman，可选 K&R），支持长参数 / 实参列表换行，空格或制表符跟随编辑器设置；配置修改即时生效。

## [0.52.18] - 2026-10-18

### 修复

- 修复格式化可能丢失 class / struct 类型名、减少嵌套闭包层次、拆坏科学计数法的问题；保留模板字符串原文、数组展开和 switch 前置局部声明。
- 修复 `time_expression { ... }` 等合法代码的语法误报，以及将特殊表达式中的逗号误判为多个函数参数的问题。
- 补齐 `promise` / `promise<T>`、`acatch`、模板字符串、mapping 可选访问、`&` 引用传参、数组展开和 `@@` 文本块的静态语法支持。
- 补齐多处逗号表达式、带修饰符的继承和类型声明、多字段 class / struct、efun 闭包引用、闭包边界空白、尾点浮点数与字符转义写法。
- 改善条件编译求值，支持算术、位运算、三元表达式、嵌套函数式宏和基于内置 efun 目录的 `efun_defined`，修复运算结合方向及注释造成的分支误判；注释和文本块中的伪指令不再遮蔽后续代码。
- 改善类型宏、控制宏和声明宏的静态识别，补齐宏生成变量及多字段类型的索引与导航；修复已缓存工作区可能沿用旧语法分析结果的问题。
- 同步补齐关键字、类型、模板插值、可选访问及字面量高亮；对已确定非法的异步上下文和可选访问赋值提供诊断。

## [0.52.17] - 2026-10-18

### 修复

- 支持 `async` 函数修饰符及 `await` 表达式，修复合法异步代码被误报为语法错误或未定义符号的问题，并补齐关键字高亮与补全。
- 补齐 `async_yield()` 的内置 efun 文档与无参签名，修复其调用被误报为未定义函数的问题。

## [0.52.15] - 2026-10-15

### 导航与引用

- 新增工作区符号搜索：使用 `Ctrl+T`（macOS 为 `Cmd+T`）搜索项目中的函数、全局变量、类型和宏，并跳转到声明；支持模糊匹配，最多显示 512 项，输入更多字符可缩小范围。
- 改进当前文件的符号引用高亮：按声明和作用域区分同名符号，支持继承、模拟函数，以及宏定义、取消定义和重定义的不同生效范围；沿用 VS Code 原有高亮样式。
- 修复 Windows 文件监听 URI 编码差异导致删除文件后索引仍保留旧声明的问题。

### 分析查看器

- 新增分析查看器：打开 LPC 文件后，点击编辑器右上角的检查图标即可打开；也可在命令面板中搜索“LPC: 打开 LPC 分析查看器”。
- 将光标放到函数、变量或宏上，可查看声明来源、宏替换文本、未启用区域、include / inherit 依赖和模拟函数入口。
- 查看器随光标、未保存编辑及依赖索引变化刷新，支持点击来源跳转；无法解析的依赖与存在多个候选的符号会明确显示。
- 静态预处理视图保留原始行号，方便对照源码查看条件编译分支。宏调用和 include 保持未展开。

## [0.52.14] - 2026-09-30

### 导航、补全与函数文档

- 改善继承函数、命名继承和可静态确定的对象方法的跳转、悬停、补全与签名帮助；多个候选实现会保留各自文档，未知动态目标不再误跳到同名函数。
- 修复通过模拟函数入口的 include 文件定义函数时，悬停、签名帮助、定义跳转和函数文档中心可能找不到声明的问题。
- 改善宏的悬停、跳转、补全、查找引用与重命名；正确处理嵌套 include、条件编译、重定义及 undef，减少无关宏和失效宏干扰。
- 补全按当前输入和作用域筛选，提供函数参数片段，并支持继承作用域、include / inherit 路径及 class / struct 字段。
- 函数文档、悬停和签名帮助更完整地显示参数类型、默认值、可变参数及多行 Javadoc；修复输入后续参数时，重载或当前参数提示不更新的问题。

### 实时更新

- 修改、新建或删除源文件、头文件和模拟函数文件后，相关语言能力、函数文档中心、变量列表及已执行的文件夹诊断扫描会随依赖变化更新。
- 未保存的头文件宏修改会影响相关打开文件的分析；关闭未保存文件后恢复磁盘内容，后台文件更新不会覆盖编辑器中的修改。

### 诊断与高亮

- 减少对象方法调用、匿名函数、varargs、宏生成声明及 include 片段产生的误报；合法的 `0` 空值返回不再被误报为返回类型不匹配。
- 修复 `#if 0` 后有效的 else / elif 分支仍被置灰，以及嵌套条件编译导致高亮范围错误的问题。
- 改善宏、驱动 efun 和模拟 efun 的语义高亮，并遵守同名函数遮蔽规则。
- 新增独立的未使用参数检查开关 `lpc.enableUnusedParameterCheck`，默认关闭。

### 注释生成

- “生成 Javadoc 注释”会核对函数签名及已有文档，拒绝不完整或参数不匹配的生成结果；生成期间源码变化时不插入过期注释。
- 函数文档中心分别提供免费的“生成文档骨架”和“AI 生成注释”入口，避免重复插入已有文档。

### 安装与配置

- 内置原生 Rust 语言服务器，按 Windows、Linux、macOS 及 CPU 架构提供安装包，无需另装语言服务器；大型项目采用后台索引及增量更新。
- 移除已不再生效的 `lpc.performance.*` 设置。
- 更新部分异步 efun 的 Promise 重载文档，改善补全、签名帮助与参数数量检查的兼容性。

## [0.52.13] - 2026-08-15

### 激活与新手引导

- 优化扩展激活时机：打开 LPC 文件（`.c`/`.h`/`.lpc`），或工作区中存在 `lpc-support.json`、`config.hell`、`.lpc` 文件时，扩展会立即激活并显示状态栏入口。
- 新增项目配置引导：当检测到当前工作区是典型 MUD 目录结构（如 `config.hell`、`adm/single/simul_efun.c` 或多个 MUD 标准目录）但尚未创建 `lpc-support.json` 时，会弹出引导提示，支持【一键生成配置】、【查看文档】、【不再提示】三种操作。
- 新增命令 `lpc.initProjectConfig`（初始化 LPC 项目配置），可为当前或多选工作区一键生成 `lpc-support.json`，自动探测并写入 `config.hell` 相对路径。

## [0.52.12] - 2026-08-15

### 诊断与代码分析

- 优化「全局变量未使用」检查规则：
  - 将 `lpc.enableUnusedGlobalVarCheck` 设为默认关闭，避免在 LPC 高度动态、继承链及跨文件共享变量场景下产生干扰；
  - 自动排除 `.h` 头文件中的全局变量检查，避免公共头文件引入变量时的误报；
  - 检查级别由黄色警告（Warning）调整为弱提示（Hint），并采用浅灰变淡样式标注未使用的变量，不再在“问题”面板中产生多余告警波浪线。

## [0.52.11] - 2026-08-02

### 函数文档中心

- 全面升级函数文档中心：可统一浏览当前文件、继承文件和包含文件中的函数，并清晰查看函数签名、参数、返回值、原型与实现、覆盖关系及文档完整度。
- 新增按函数名、签名、参数和文档内容搜索，以及来源、文档状态和声明类型筛选；标准 Efun 与模拟函数可以按需载入，加载期间会显示明确的进度提示。
- 新增跳转到定义、查找引用和复制签名操作；模拟函数现在可以从搜索结果直接跳转到实际源码定义。
- 新增函数文档骨架生成、缺失内容补全和不一致标签安全修复，可处理重复、过时或无法识别的参数与返回值标签，并保留文件原有换行格式。
- 支持未保存文件、继承或包含文件变化以及项目配置变化后的实时刷新；单个依赖文件分析失败时，仍会保留其他可用的函数文档。
- 修复指针参数（如 `string *parts`）被误判为过时参数或丢失说明、同名声明遗漏、包含来源筛选错误，以及模拟函数文档状态在跳转前后不一致的问题。
- 修复宽屏函数列表无法滚动、窄屏列表与详情滚动相互干扰，以及加载过程中短暂显示“没有匹配的声明”的问题。
- 增强面板更新稳定性，避免快速编辑、连续搜索、切换函数或关闭面板时显示过期内容或出现错误提示。

## [0.52.10] - 2026-07-27

### 条件编译与代码高亮

- 修复由 FluffOS driver 内建宏控制的代码块可能被整段显示为灰色未启用代码的问题。对于已经启用数据库等可选能力的 driver，相关源码现在可以正常高亮，并继续提供悬停、跳转和补全。
- `lpc-support.json` 新增 `preprocessorDefines`，用于声明当前 driver 已启用、但没有写在 `config.hell` 或全局头文件中的编译期宏。请在 mudlib 根目录的 `lpc-support.json` 顶层填写宏名数组，例如 `"preprocessorDefines": ["__PACKAGE_DB__"]`；不要填写 `#define` 或宏值。保存后扩展会自动重新读取配置。
- 此配置适用于 `#ifdef`、`#ifndef` 和 `defined(...)` 条件，只影响扩展的静态分析、高亮、悬停、跳转和补全，不会为 FluffOS 启用对应功能。配置内容应与当前 driver 的实际编译选项保持一致。

### 安全与依赖

- 更新网络请求、路径匹配和文本解析相关依赖，修复当前兼容范围内可直接处理的已知安全问题。

## [0.52.9] - 2026-07-27

### 类型检查诊断

- 修复使用 `new(path)`、`new(new_path)` 等「以字符串变量作为对象路径」调用 `new()` 创建对象时，被误报为返回值或赋值类型不匹配（如「期望 object，实际 path」）的问题。这类写法现在被正确识别为返回 `object`，与 `new(__FILE__)`、`new("/std/object")` 等已有的对象创建形式保持一致。

### FluffOS 兼容

- 内置 efun 文档新增 `mapping_origin_stats`，补全、签名帮助与悬停会识别该映射分配来源统计函数，同时让严格模式的 efun arity 审计与最新 FluffOS 保持一致。

## [0.52.8] - 2026-07-14

### 安全与依赖

- 修复 GitHub Dependabot 报告的 npm 依赖安全告警，更新 `form-data`、`undici`、`js-yaml` 与 `@babel/core` 相关传递依赖到安全版本。
- 依赖安全审计现在通过 `npm audit`，不再报告已知漏洞。

### FluffOS 开发环境

- GitHub Releases 现已发布 `fluffos-windows-install-1.2(official version)`，这是 FluffOS 开发环境正式版，集成了 FluffOS 最新且已经检验的稳定功能。

## [0.52.7] - 2026-07-14

### FluffOS 兼容

- 内置 efun 文档新增 `request_clean_up`、`set_clean_up`、`get_os_env`、`set_os_env`、`to_buffer` 与 `recompile_object`，补全、签名帮助、悬停与参数数量诊断会识别这些当前 FluffOS 分支能力。
- 避免将 `inherit_program` 与 `include_file` 误识别为普通 efun；它们仍属于 driver 编译期 master hook。
- 类型检查现在识别 `buffer` 与 `string`、`buffer`、`int array` 的拼接和 range 写入语义，避免合法的 byte/range 操作与 `foreach(int ref ... in buffer)` 被误报。
- 预处理器现在按 driver 语义处理 `#define`、`#ifdef`、`#undef`、`#if`、`#include` 行内与跨行 block comment，减少 directive 注释泄漏造成的错误 token 或诊断噪声。

## [0.52.6] - 2026-07-09

### 补全

- 输入 `var` 等声明修饰符前缀时，补全会优先选中 `varargs` 等 LPC 关键字，而不是同前缀 efun。
- 修复刚输入 `::` 或 `room::` 后还没有方法名前缀时，scoped method 补全不能立即出现的问题。

## [0.52.5] - 2026-07-09

### 补全

- 补全现在会覆盖更多 LPC 关键字与声明修饰符，包括 `varargs`、`private`、`static`、`break`、`sizeof` 等。
- 成员访问、scoped 访问、预处理指令和 include / inherit 路径等场景会通过 LSP 触发字符更主动请求补全。

## [0.52.4] - 2026-07-07

### 类型检查诊断

- 修复 `new(__FILE__)` 等使用 FluffOS 预定义文件路径宏创建对象时，被误报为 `object` 赋值类型不匹配的问题。

## [0.52.3] - 2026-07-03

### LSP 响应与性能

- 减少对象访问诊断、签名帮助、对象方法推断和 scoped method 补全 / 解析路径中的临时候选数组分配。
- 签名帮助和对象方法推断在嵌套调用或链式访问场景中继续优先选择最内层匹配位置，同时降低不必要的候选筛选开销。

## [0.52.2] - 2026-07-03

### LSP 响应与性能

- 内置 efun 文档加载改为并行异步读取，减少 LSP 初始化阶段被顺序文件读取阻塞的时间。
- 优化文件扫描与类型诊断中的部分循环和数组过滤路径，降低大型 mudlib 后台诊断与索引刷新时的额外开销。

## [0.52.1] - 2026-07-02

### 类型检查诊断

- 修复 `query_temp(...) || ({})` 等 LPC fallback 写法被误判为 `int`，导致数组或字符串赋值产生类型不匹配误报的问题。
- 类型检查现在能识别 efun 文档中的 `string | string *`、`void | object *` 等联合类型，避免 `add_action("do_halt", "halt")` 等合法调用被误报为参数类型不匹配。

## [0.52.0] - 2026-07-01

### 类型检查诊断

- 新增保守的类型检查诊断，可提示变量初始化、普通赋值、函数返回值、直接函数调用实参、数组 / mapping 字面量和 class / struct 成员访问中的确定类型不匹配。
- 类型检查会复用当前文件、include、inherit、标准 efun 与 simul-efun 中可确认的类型和函数签名；遇到依赖未解析、宏未展开、动态调用、`mixed` 或 `unknown` 时保持静默，减少误报。
- 新增设置 `lpc.enableTypeChecking`，可关闭 `lpc.type.*` 类型检查诊断。

## [0.51.2] - 2026-06-29

### LSP 响应

- 编辑文件时，补全会更少被后台诊断和缓存刷新阻塞，减少输入变量名或函数名时补全列表出现缓慢的问题。
- 首次打开文件后，诊断刷新会避开最初的交互窗口，降低刚打开大型 mudlib 文件时补全、悬停和语义高亮互相抢占造成的卡顿。

## [0.51.1] - 2026-06-29

### LSP 响应与刷新

- 悬停、补全和跳转定义会更积极复用已完成的分析结果，减少打开真实 mudlib 后反复悬停函数时的等待时间和 CPU 抖动。
- include、inherit 或对象目标文件更新后，相关跳转定义、悬停、补全和诊断会更及时使用最新文件内容，减少保存依赖文件后仍看到旧结果的问题。
- 对象方法补全在继承链较长或索引尚未完整时会先返回当前可确认的候选，并在后台继续补齐索引，降低首轮补全卡顿。
- LSP 静态探针新增性能报告，可查看语义高亮、跳转、悬停、补全和诊断等待阶段的耗时，默认仍保持真实项目路径与源码内容脱敏。

## [0.51.0] - 2026-06-28

### 实例解析

- `lpc-support.json` 新增 `instanceResolutionFunctions`，可按函数名配置 `this_player()`、`environment()` 等运行时函数可能返回的对象文件，用于提升补全、悬停和跳转定义准确性。
- `master()` 现在可根据 driver 配置中的 `master file` 参与实例解析；未配置返回对象的运行时 object efun 会被明确视为运行时动态来源，减少错误跳转。
- `clone_object()` 的返回对象现在可在更多静态语义链路中继续传播。

## [0.50.0] - 2026-06-28

### LSP 刷新

- 首次打开 mudlib 时可选择预热 LPC 工作区索引，状态栏会显示索引状态，并可随时点击重建；预热用于提升首次跳转、header owner 识别和诊断刷新体验。
- 工作区索引构建中，状态栏会显示当前已处理文件数与总文件数，便于判断构建进度。
- LSP 现在会跟踪打开文件实际依赖过的 include、inherit 与对象目标文件；这些依赖更新后，相关打开文件的诊断和语言功能会按需刷新，减少保存文件后仍看到旧报错、旧跳转结果的问题。
- 跳转定义等语言功能运行前会先确认当前文件与依赖状态是否过期，必要时重新读取最新内容，避免修改依赖文件后必须重启编辑器或 LSP 才能生效。
- 依赖文件变更后，相关打开文件的诊断会自动排队刷新，降低 include / inherit 文件更新后未定义误报长期停留的概率。
- `.lpc` 文件更新现在也会触发 LSP 刷新，避免这类源文件修改后跳转定义、诊断结果或相关检查继续使用旧状态。

## [0.47.14] - 2026-06-28

### 诊断稳定性

- 减少 `.h` 文件与其 owner `.c` 文件在后台刷新后互相串扰导致的误报。
- 修复 LSP 模式下 include / inherit 路径、simul-efun 与 `this_player` 配置偶发未生效的问题，减少真实项目打开多文件后的未定义误报。
- 修复 `#undef` 后同名普通标识符仍被当作宏引用的问题。
- 改进 function-like 宏调用的识别，减少 `NAME(...)` 宏展开附近的语法和未定义符号噪声。

### 导航

- 修复宏展开后的链式对象方法跳转定义坐标偏移问题；`PROTOCOL_D->model_get("popup")->render_msg299(...)` 等调用现在可从方法名起始位置稳定跳到真实模型方法定义。
- "转到定义"对标准 efun（驱动内置函数）调用默认不再遍历继承链，避免此前等待十余秒后才返回"未找到"的延迟；模拟函数库（simul-efun）重写、继承链重写与当前文件内同名函数定义仍可正常跳转。
- 新增设置 `lpc.searchEfunDefinitionInInheritanceChain`（默认关闭），开启后恢复对 efun 调用的继承链定义搜索，适用于在继承链（而非 simul-efun）中重写 efun 的项目。

## [0.47.10] - 2026-06-09

### 基础语义诊断

- 新增直接函数调用的参数数量诊断，覆盖当前文件、include、inherit、标准 efun 与 simul-efun 中可确定的函数签名。
- 新增保守的未定义函数与未定义普通符号诊断；当 include / inherit 依赖图无法完整解析时会抑制 undefined 类提示，避免动态 LPC 写法产生噪声。
- 诊断主链新增可注入的语义符号解析器，VS Code 扩展端与 LSP runtime 端共享同一套可见符号解析边界。
- 修复 `void | T` 形式的 efun 可选参数未参与参数数量归一化的问题，避免 `member_array(item, arr)` 被误报为参数数量不匹配。
- 诊断前会确保当前工作区 simul-efun 状态已加载，避免已配置的 simul-efun 函数被误报为未定义函数。
- simul-efun 加载现在会按当前文档所属 workspace root 解析配置，避免多根工作区或第一个 workspace 不是 mudlib 时，把 `new_bind`、`chinese_number` 等已配置 simul-efun 误报为未定义函数。
- LSP diagnostics 现在会使用带 `fsPath` 的文档 URI 进入共享诊断链，避免诊断路径找不到当前文件所属 workspace 而漏载 simul-efun。
- simul-efun 文档条目存在但签名暂时无法抽取时，会按未知参数数量的已定义函数处理，避免真实 mudlib 中的 `new_bind`、`chinese_number` 被继续误报为未定义函数。
- LSP server 会等首轮 workspace 配置同步完成后再发布诊断，避免打开文件时先推送一批 simul-efun 未加载造成的短暂 undefined 误报。
- 内置 efun 文档从单个 `config/efun-docs.json` 拆分为 `config/efun-docs/categories.json` 与按函数命名的 `config/efun-docs/docs/*.json`，为后续逐个校准参数数量提供稳定入口；发布脚本不再暴露 mud.wiki 抓取生成入口作为基准来源。
- 内置 efun 签名新增显式 `arity` 字段，参数数量诊断优先使用文档声明的最小/最大参数数量，不再依赖 `type` 文本中的 `|` 形态推断；已校准 `get_dir`、`map_array`、`member_array` 的常见调用误报。
- 内置 efun 文档参数数量已按 FluffOS `.spec`、operator 文档与源码实现全量复审，补齐缺失的标准 efun 条目，并新增 `npm run audit:efun-arity` 与 `docs/efun-arity-audit.md` 逐函数来源报告，用于对照本地 FluffOS checkout 防止后续回归。
- 语义摘要与 simul-efun 文档扫描现在会识别函数级 `varargs` 修饰符，把省略尾部参数的调用视为合法，避免 `varargs void tell_room(...)` 这类 simul-efun 覆写被误报参数数量不匹配；同时校准标准 efun `tell_room` 的参数范围为 2-3 个。
- 基础语义诊断现在会识别 FluffOS 驱动预定义宏与构建生成宏族，避免 `__DIR__`、`__FILE__`、`__LINE__`、`__PACKAGE_*__`、`__HAVE_*__`、`__CFG_*__` 等被误报为未定义符号。
- 预处理宏引用收集现在会跳过字符串、字符字面量和注释，避免 `"NPC 使用者..."` 这类普通文本被 `#define NPC "/inherit/char/npc"` 误展开并触发 ANTLR 连锁语法错误。
- simul-efun 文档缓存现在按 workspace 分区，诊断收集会用当前文档所属 workspace 读取签名，避免多文件或多 workspace 后台诊断把 `new_bind`、`chinese_number`、`to_chinese` 等已配置 simul-efun 再次误报为未定义函数。

### Header owner 上下文

- 打开被唯一 `.c` translation unit include 的 `.h` 文件时，会复用 owner `.c` 在 include 之前可见的宏、函数、全局变量和类型，减少拆分式 mudlib header 中的未定义误报。
- `.h` 文件中的 hover 与跳转定义会复用同一套 owner 上下文，可跳到 owner 前缀 include 中定义的函数、全局变量、类型和宏。
- 多个 `.c` 同时 include 同一 `.h`、include 图无法解析或语义降级时保持保守，不猜测 owner 上下文。
- owner 索引会在相关 `.c` / `.h` 文档变更、保存、文件 watcher 事件和 LSP 配置同步时失效；同一 `.c` 重复 include 同一 header 不再误判为多 owner。

## [0.47.8] - 2026-06-04

### 语义高亮修复

- 修复 object-like 宏展开后语义 token 坐标仍按展开文本回传的问题，避免 `"..." NOR "..."` 这类字符串与颜色宏拼接时，宏后的字符串高亮整体偏移。
- 语义高亮现在会跳过宏展开生成的临时 token，并将可追踪 token 映射回原文位置；被展开的原文宏名会稳定按 `macro` token 高亮。

## [0.47.7] - 2026-06-04

### 诊断误报修复

- 修复 object-like 宏展开误触 heredoc delimiter 的问题，避免 `@LONG ... LONG` 在存在 `#define LONG ...` 时被展开成非法 heredoc 标记并触发 ANTLR 误报。
- 宏展开现在会跳过 heredoc / array delimiter 文本块，保留 delimiter 与正文原文。

## [0.47.6] - 2026-06-04

### 注释高亮修复

- 修复 git 差异对比、新增文件等语义高亮不可用场景下，LPC 文档注释中的 `@brief`、`@param`、`@return`、`@details` 等标记被 TextMate 兜底高亮染成橙色的问题。
- 文档注释现在在 TextMate 兜底路径中保持统一注释颜色，与正常文件中的语义高亮表现一致。

## [0.47.5] - 2026-05-26

### Efun 语义高亮修复

- 修复 `efun::message(...)` 这类显式标准 efun 调用在存在同名参数时，语义高亮错误按参数/变量处理的问题。
- 语义高亮现在会区分 `efun::message` callee 与参数 `message` 引用：callee 仍按标准 efun 高亮，参数声明和参数引用仍按参数高亮。

## [0.47.4] - 2026-05-26

### Efun 显式作用域修复

- 修复 `efun::message(...)` 这类显式标准 efun 调用在存在同名参数时被错误遮蔽的问题。
- 签名帮助与悬停现在会区分裸调用和显式 `efun::` 调用：裸调用继续尊重局部变量/参数遮蔽，显式 `efun::` 调用只查标准 efun 文档。

## [0.47.3] - 2026-05-26

### Efun 文档识别修复

- 修复局部变量或函数参数与标准 efun 同名时，编辑器悬停错误显示 efun 文档的问题。
- 修复同名局部变量被误当作 efun 调用目标后触发标准 efun 签名帮助的问题。
- 悬停与签名帮助现在会先尊重当前位置的语义作用域绑定，变量和参数遮蔽同名 efun 时不会再回退到 efun / simul_efun 文档。

## [0.47.2] - 2026-05-05

### 编译管理

- 本地 `lpccp` 编译支持选择“重载已加载对象”“仅编译”和“要求未加载”三种模式。
- 改进本地编译失败展示，连接失败、运行时错误、目录汇总和 `dev_test()` 缺少入口等结果会按新的结构化 JSON 响应读取，提示更清晰。
- 明确头文件不是独立编译目标，减少 `.h` 文件验证时的误解。

## [0.47.1] - 2026-05-05

### 诊断稳定性

- 修复 `SKILL_D(...)->method()` 这类函数式宏对象调用被误报为缺少分号的问题，减少正常可编译 LPC 代码在函数结束处出现假语法错误。

## [0.47.0] - 2026-05-04

### 高亮体验改进

- 改进 LPC 语法高亮表现，函数调用、对象方法、宏、参数、基础类型和未启用条件编译分支的颜色更清晰。
- 改进基础高亮与语义高亮的配合，打开文件时先显示可靠的词法颜色，语言分析完成后再补齐更准确的语义颜色。
- 改进语义高亮稳定性，使声明位置、局部符号、内置库函数和条件编译禁用代码的显示更一致。
- 改进主题兼容性，让常见 VS Code 主题能更自然地映射 LPC 的类型、对象方法、宏、efun 和禁用代码颜色。

## [0.46.2] - 2026-05-04

### LPC 静态分析稳定性

- 改进 LPC 语法识别覆盖，更多实际 mudlib 写法可以被稳定解析，减少正常代码被误报为语法错误的情况。
- 改进变量与局部声明位置相关诊断，使未使用变量、全局变量和声明位置检查更贴近真实 LPC 代码结构。
- 改进宏、include、inherit 与语义高亮相关能力的一致性，补全、跳转、诊断和高亮之间的结果更稳定。
- 精简 `lpc-support.json` 的保存内容，只保留项目入口、实例解析和编译相关配置；include 目录与模拟函数入口继续从真实 driver 配置文件读取，减少项目配置文件被反复改写。
- 模拟函数入口命令现在会提示配置来源，避免把生成结果再次写回项目配置文件；旧的宏目录配置入口已移除。
- 编译管理入口进一步收敛，旧的独立服务器管理命令不再暴露，统一从“编译管理”进入本地或远程编译配置。

## [0.46.1] - 2026-05-03

### 稳定性改进

- 改进真实项目中的预处理与宏识别稳定性，减少打开大型 mudlib 文件时出现的语法误报。
- 改进 HTTP controller 中 `RequestType(...)` 等函数式宏的支持，使相关文件首次打开和刷新诊断时更稳定。
- 改进条件编译文件的诊断表现，未启用分支中的代码不会干扰当前文件的正常诊断。
- 改进模拟函数库和常用命令文件的兼容性，减少正常可编译 LPC 代码被误判为语法错误的情况。

## [0.46.0] - 2026-05-03

### 预处理与宏支持

- 改进 `#include`、`#define`、`#undef`、`#if`、`#ifdef`、`#ifndef`、`#elif`、`#else`、`#endif` 等预处理写法的识别。
- `#if 0` 和未启用的条件编译分支不再产生语法诊断。
- 修复 `RequestType(pay_add,"POST")` 后接 `public mapping ...` 这类合法 HTTP controller 写法的语法误报。
- 宏补全、宏悬停、宏定义跳转和语义高亮更准确，不再仅按大写命名猜测宏。
- 格式化会保留 `#include "..." // comment` 这类预处理行和行尾注释，缺失 include 的警告不会阻断格式化。
- 变量查看面板更准确地展示当前文件变量。

## [0.45.9] - 2026-04-29

### Macro-Backed HTTP Controller Diagnostic Fix

- 修复顶层宏调用行必须显式写分号的 parser 限制，支持 `RequestType(pay_add,"POST")` 这类宏展开体自带分号的 LPC/C 预处理写法。
- 修复 `external_system_package/http/controller/pay_game.c` 首次打开时在 `RequestType(...)` 后接 `public mapping ...` 函数声明处出现假的 ANTLR `no viable alternative` / `missing ';'` 诊断。
- 补充 parser 统一入口回归，锁定宏声明行后接函数声明不会再产生语法诊断。

## [0.45.8] - 2026-04-29

### Simulated Efun Else-If Diagnostic Fix

- 修复 simulated efun 文档预加载阶段的 legacy prototype normalize 误把 `else if(...)` 识别成旧式函数声明并补分号的问题。
- 修复 `adm/simul_efun/message.c` 首次打开时在正常 `if / else if / else` 链上出现两条假的 ANTLR `extraneous input 'else'` 诊断。
- 补充 spawned LSP runtime 回归，锁定 simulated efun 文档预加载后真实文件 version 1 的诊断结果不会继承归一化文本的错误状态。

## [0.45.7] - 2026-04-29

### Syntax Highlighting Ownership Cleanup

- 将 TextMate grammar 收敛为轻量词法兜底，只保留注释、字符串、预处理、基础关键字/类型、数字、操作符、heredoc 与 array delimiter 高亮，不再重复维护 efun、函数名、变量名和成员访问语义。
- 语义高亮继续由 LSP semantic tokens 作为主路径提供，并补齐 `->`、`.`、`?`、`:` 等独立 operator token，避免成员访问和三元表达式只靠 TextMate 兜底。
- 多行注释、heredoc 等多行 lexer token 现在会拆成逐行 semantic token，避免 VS Code 客户端收到跨行 token 后出现高亮异常。
- 新增 TextMate / semantic token 分工回归，锁定“TextMate 不再成为第二套语言事实来源”的架构边界。

## [0.45.6] - 2026-04-22

### Simulated Efun Parse Cache Fixes

- 修复模拟函数库预扫描阶段的 legacy prototype normalize 误把单行 `if (...)` 识别成函数声明的问题，避免对 `adm/simul_efun/*.c` 的源码做错误分号补全。
- 修复 `adm/simul_efun/util.c` 这类被 `simul_efun.c` include 的 helper 文件在首次 `didOpen` 时出现假的 ANTLR `extraneous input 'else'` 诊断的问题。
- 补充 scanner 级与 spawned runtime 级回归，锁定“模拟函数库文档预加载不会污染真实文件 parse cache”。

## [0.45.5] - 2026-04-22

### Scoped Hover and Callable Documentation Fixes

- 修复 `::query(...)` scoped 父类调用 hover 错误回退到当前文件同名函数文档的问题；当 scoped 解析失败时，普通函数 hover 不再抢占 `::method()` 场景。
- 修复 `char::query(...)` 这类具名 inherit 分支调用 definition 可跳转但 hover 为空的问题；scoped hover 现在会使用完整函数声明范围装配 callable-documentation。
- 统一 scoped method 与对象方法 lookup 的 declaration key 语义：文档与 signature help 使用完整函数范围，definition 仍定位到函数名 token，避免多候选链路和文档索引互相污染。
- 补充 scoped range、ordinary hover fallback、object-method lookup declaration range 和真实 `user.c` scoped query 场景回归。

## [0.45.4] - 2026-04-21

### Syntax and Semantic Instance Resolution Hardening

- 新增显式 `EmptyStatement` 语法节点，合法空语句和 `if (flag);` 不再被表示为 `Missing`，formatter 也会保留可见分号而不是静默丢失空语句。
- 将静态表达式求值拆分为更清晰的 literal、constant、container shape、object source、condition 和 type predicate 子模块，降低 `ExpressionEvaluator` 继续膨胀成临时规则集合的风险。
- 新增保守的静态 `+`、`&&`、`||` 折叠：仅在可证明的 literal / truthiness 白区内产出结果，未知或混合风险表达式继续保持 `unknown`。
- 实例解析现在可以消费 receiver 表达式的语义求值结果，支持局部 receiver 中的静态路径拼接和 `new("/std/" + "classify_pop")` 这类直接 receiver 场景。
- 保留 identifier 可见绑定与作用域优先级：内层 block 局部变量不会泄漏到外层，同名宏 fallback 不会被已离开作用域的局部绑定污染。
- 补强 `PROTOCOL_D->model_get("navigation_popup")->create_action(...)`、concatenated `load_object`、folded `new(...)`、visible binding、non-static 和 provider integration 回归，确保 `@lpc-return-objects` 继续只是 fallback-only。

## [0.45.3] - 2026-04-21

### Semantic Evaluation Foundation

- 新增 LPC 受限语义求值基础层，面向实例解析提供统一的 Value Domain、函数内静态求值、callee return 求值和环境语义 provider，不再继续把复杂返回对象规则堆在实例解析器内部。
- 对象方法链现在会优先消费自然语义求值结果；`model_get("login")` 这类静态 registry / mapping / `new` / `load_object` 返回链可以精确落到实际模型对象，`@lpc-return-objects` 保留为 fallback，而不再覆盖可证明结果。
- `PROTOCOL_D->model_get("navigation_popup")->create_action(...)` 这类宏 receiver 调用现在也会先展开宏并进入自然 return 求值，避免回退到 `@lpc-return-objects` 的全量候选集合。
- 修正宏式函数调用语句的分号归属，`call_other(...);` 等调用不再额外生成 `Missing` 分号残片并打断函数内语义求值。
- `this_player()` 已接入配置驱动的环境语义 provider，helper 包装返回 `this_player()` 的场景也能继续传播到对象方法跳转、悬停和补全链路。
- `previous_object(...)` 现在被明确归类为 non-static 运行时调用栈来源，不会因为 `@lpc-return-objects` 注解而错误跳到静态候选对象。
- 补强嵌套 `if / else if` 调用点、partial-return 分支合并、helper 包装 runtime provider、spawned runtime 和 provider integration 回归，确保自然语义求值不会在关键链路上退回旧 fallback。

## [0.45.2] - 2026-04-20

### Architecture Cleanup

- 完成 analysis / documentation / completion / hover / signature help / navigation / instance resolution / runtime document source 的 ownership normalization，主要语言服务现在统一退回到 composition root + factory 装配，不再在主服务内部偷偷自组装依赖。
- 统一函数文档、scoped completion、hover renderer、document symbol snapshot、reference / rename adapter 和 document host/path support 的 owner，移除多条历史 fallback 与 self-assembly 路径。
- 收紧 `ASTManager`、`WorkspaceSession`、`ParsedDocumentService`、`LspClientManager` 等基础设施入口，减少零参默认配置与隐式单例残影，主语言能力链的基础设施使用方式更加一致。
- 这次发布不引入新的语言功能，重点是稳定现有能力、清理死代码和降低后续功能演进的结构阻力。

## [0.45.1] - 2026-04-18

### Navigation Capability Narrowing

- 收窄 `references / rename` 的能力边界：函数 `references` 不再做工作区级名字扩散，只保留当前文件级与可证明继承链级结果。
- 函数与 `struct/class` 定义现在不再支持 `rename`；`rename` 仅保留局部变量、函数参数和文件级全局变量。
- 文件级全局变量的 `references / rename` 只会沿静态可解析且可证明的 `inherit` 链扩展；发生遮蔽、分支歧义或未解析 `inherit` 时会保守降级。
- LSP runtime 现在明确区分“函数 rename 被拒绝”和“局部变量/参数等仍可正常 rename”的路径，并补充对应的 spawned runtime 回归。

## [0.45.0] - 2026-04-18

### 工作区级引用与安全重命名

- 新增工作区级 `references` 与安全 `rename`：函数、文件级全局变量和类型定义现在可以跨文件返回引用结果，并在可证明安全时生成多文件重命名编辑。
- 本地变量和参数仍然保持当前文件内语义，不会被错误扩展到工作区级引用或重命名。
- 工作区级 owner 解析改为保守证明策略：当声明归属无法唯一证明时，`references` 只会保守降级为当前文件结果或空结果，`rename` 会直接拒绝，而不会按同名猜测跨文件关系。
- 同文件中的函数 prototype / implementation 现在会被视为同一个 callable family；跨文件 `.h/.c` 不能唯一证明归属时，仍会保守失败。
- 新增 `WorkspaceSemanticIndexService`、owner resolver、reference collector、navigation service、runtime wiring 与 handler 集成回归覆盖，并修正“本地声明被无关同名文件误判 ambiguous”以及“外部 unresolved token 仅凭名字唯一被错误升级”为工作区级 owner 的问题。

## [0.44.0] - 2026-04-18

### Scoped 方法补全

- 新增 `::method()` 与 `room::method()` 的 scoped 方法补全能力；输入显式父对象或具名 inherit 分支前缀时，现在可以直接获得 direct inherit 图中的方法候选。
- scoped completion 统一复用 inherit-only 发现路径，不再错误回退到当前文件同名函数、include 文件、普通函数、模拟函数或 efun。
- 当 qualifier 歧义、direct inherit 未解析、父链不完整或结构不受支持时，scoped completion 会保守返回空候选，避免给出错误补全。
- scoped completion item resolve 现在走 declaration-based 文档链，补全项说明与既有 scoped definition、hover 和 signature help 保持一致。
- 补充 scoped discovery、completion context、completion service、provider integration 与生产 runtime wiring 的回归覆盖，并修正参数区误触发和多目标 scoped 候选的保守元数据语义。

## [0.43.0] - 2026-04-17

### Scoped 方法解析

- 新增 `::method()` 与 `room::method()` 的 scoped method 解析能力，显式父对象调用和具名 inherit 分支调用现在可以稳定进入定义跳转、悬停和签名帮助主链。
- `::factory()` 与 `room::factory()` 现在可以继续复用 `@lpc-return-objects` 返回对象传播，后续 `ob->method()` 定义跳转能够顺着 scoped 调用结果继续落到真实对象实现。
- scoped method 解析统一走 inherit-only 路径，不再错误回退到当前文件同名函数、include 文件、普通函数、模拟函数或 efun。
- 当 direct inherit 图存在 qualifier 歧义、未解析 inherit 或不完整父链时，scoped method 结果会保守降级为 `unknown`，避免对部分已解析父链给出错误确定答案。
- 补充 scoped resolver、documented-return、definition、hover、signature help、runtime wiring 与多行 `::` 调用边界的回归覆盖，并修复生产 runtime 中 scoped resolver 工作区根路径被冻结到启动 `cwd` 的问题。

## [0.42.0] - 2026-04-17

### 实例解析增强

- 新增“继承链静态全局对象绑定”解析能力：子对象现在可以继承父对象中声明点可静态证明的文件级 `object` 绑定，并把它用于对象方法补全、定义跳转、悬停和签名帮助。
- 实例解析优先级升级为：局部绑定 > 当前文件全局对象绑定 > 继承链全局对象绑定 > 宏 fallback，减少 inherited global 被同名宏错误抢走的情况。
- 新增继承链中的全局别名链、对象方法 initializer、unsupported / no-initializer blocker 和跨文件 alias cycle 回归覆盖，继承分支下的保守降级语义更稳定。
- 补充 inherited global 的 completion / definition / signature help consumer 回归，确保核心解析结果能稳定透传到语言服务入口。

## [0.41.0] - 2026-04-17

### 实例解析增强

- 新增“当前文件静态全局对象绑定”解析能力：`object COMBAT_D = load_object(...); COMBAT_D->method()` 这类写法现在可以稳定参与实例解析。
- 当前文件中由声明点静态可证明的文件级 `object` 变量，现在会自动服务于成员补全、定义跳转、悬停和签名帮助。
- 当前文件可见的全局 `object` 绑定现在优先于同名宏；当全局绑定存在但来源无法静态证明时，系统会保守保持 `unknown/unsupported`，不再错误回退到宏路径。
- 新增文件级全局对象别名、documented-return initializer、对象方法 initializer 和相关 consumer 回归覆盖，进一步提升对象方法链路的稳定性。

## [0.40.1] - 2026-04-14

### callable-documentation 与签名帮助升级

- 新增统一的 callable-documentation 主链：当前文件、继承文件、include 文件、模拟函数库、标准 efun 与对象方法文档现在共享同一套结构化文档模型。
- 新增签名帮助能力，支持当前文件、继承文件、include 文件、模拟函数库、标准 efun 与对象方法调用。
- 标准 efun 文档切换为完全本地、结构化的内置 bundle，运行时不再请求 `mud.wiki`。
- 函数文档悬停、函数文档面板与 `@lpc-return-objects` 返回对象传播统一复用共享文档服务。
- 补充 callable-documentation / signature help / formatter parity / instance resolution 回归覆盖，并修复全量测试中的 fixture 与缓存稳定性问题。

## [0.40.0] - 2026-04-12

### 重大更新

- 扩展已经完成单一路径 LSP 切换，补全、悬停、跳转、引用、重命名、诊断、语义高亮和格式化现在统一由同一条 LSP 语言服务链路提供。
- 项目配置全面收敛到 `lpc-support.json`，不再继续使用旧版 VS Code 路径设置作为兼容入口。

### 新增与改进

- 补全、悬停、定义跳转、引用查找、重命名、文档大纲、代码折叠、语义高亮统一到 LSP。
- 文档格式化和选区格式化统一到 LSP，编辑器体验更一致。
- `code action`、宏相关悬停和 efun / 文件函数悬停已并入统一语言服务主链。
- 模拟函数入口文件和宏目录配置现在统一写入 `lpc-support.json`。
- 标准 efun 文档切换为完全本地、结构化的内置 bundle，运行时不再请求 `mud.wiki`。
- 当前文件、继承文件、include 文件、模拟函数库、标准 efun 与对象方法文档现在统一走 callable-documentation 管线。
- 新增签名帮助能力，支持当前文件、继承文件、include 文件、模拟函数库、标准 efun 与对象方法调用。
- 编译管理继续支持本地 `lpccp` 和远程 HTTP 两种模式。

### 兼容性调整

- 移除旧版 `lpc.includePath`、`lpc.simulatedEfunsPath` 和 `lpc.migrateProjectConfig` 配置/迁移入口。
- 不再公开 `lpc.experimental.lspMode` 多模式切换配置。
- 项目现在默认要求通过 `lpc-support.json` 提供 LPC 工作区配置。

## [0.34.0] - 2026-04-09

### 对象方法返回传播

- 新增跨文件对象方法返回传播：当实际实现通过 `@lpc-return-objects` 标注返回对象后，`c = B->method(); c->query_xxx()` 现在可以继续传播到下一跳对象方法解析。
- 当接收者存在多个候选对象时，扩展会分别分派到各自的实际实现，并合并这些实现声明的返回对象候选。
- 多个实际实现的悬停说明现在按实现拆分为独立区块展示，便于区分不同对象来源的签名与文档。
- 如果任一实际实现缺少 `@lpc-return-objects`，传播会保守降级为 unknown，并在悬停中明确解释是哪些实现缺少返回对象标注。

## [0.33.0] - 2026-04-09

### 实例智能解析

- `obj->method()` 现在可以根据字符串路径、宏路径、内置函数和当前函数内变量赋值链解析对象来源。
- 基于实例解析结果，成员补全、跳转到定义和悬停提示的准确性明显提升。
- 新增 `playerObjectPath` 配置，用于支持 `this_player()` 的实例解析。
- 支持通过 `@lpc-return-objects` 为自定义函数标注返回对象。

## [0.32.1] - 2026-04-08

### 修复

- 修复 `对象->方法()` 悬停时错误回退到模拟函数库或标准 efun 文档的问题。
- 修复 `对象->方法()` 跳转到定义时错误回退到模拟函数库的问题。
- 修复成员补全混入同前缀 efun 候选的问题。

## [0.32.0] - 2026-03-27

### 启动驱动调整

- “启动 MUD 驱动”命令改为固定通过 `lpcprj config` 启动。
- 当系统中未检测到 `lpcprj` 时，扩展会提示用户先安装开发驱动环境。
- 移除旧版 `lpc.driver.command` 启动配置项及相关兼容逻辑。

## [0.3.1] - 2026-03-23

### 稳定性修复

- 修复 `lpc-support.json` 在 `config.hell` 未变化时仍被重复回写的问题。
- 修复无项目配置工作区仍触发宏扫描和模拟函数扫描的问题。

## [0.3.0] - 2026-03-22

### 项目级配置

- 新增项目根目录配置文件 `lpc-support.json`。
- 扩展开始根据 `lpc-support.json` 自动同步 `config.hell` 中的关键字段。
- 宏扫描、模拟函数文档加载、编译配置逐步收敛到项目级配置。

### 编译管理

- “管理编译服务器”升级为统一的“编译管理”入口。
- 新增本地 `lpccp` 编译模式。
- 远程 HTTP 编译和本地 `lpccp` 配置统一收敛到 `lpc-support.json`。

## [0.2.8] - 2026-03-22

### 格式化修复

- 修复复杂 `mapping` 和数组结构被错误压成单行的问题。
- 修复字符串拼接中必要空格被移除的问题。
- 改进独立 `if` 语句之间的空行规则。

## [0.2.7] - 2026-03-15

### 首版格式化支持

- 新增 LPC 文档格式化与选区格式化。
- 支持函数、循环、匿名函数、`struct/class`、`mapping`、数组等常见结构的格式化整理。
- 新增 `lpc.format.indentSize` 配置项。

## [0.2.6] - 2026-03-09

### 补全体验修复

- 修复多变量声明场景下局部变量补全文档显示错误的问题。

## [0.2.5] - 2026-03-09

### 符号重构修复

- 修复不同函数内同名局部变量在重命名和引用查找中被错误串联的问题。

## [0.2.4] - 2026-03-09

### 补全性能优化

- 引入基于文档语义快照的补全查询链路。
- 补全和语义高亮开始复用统一的解析/语义结果，减少重复分析开销。

## [0.2.3] - 2026-03-07

### 发布整理

- 更新扩展图标。
- 重写 README，补充功能、命令和配置说明。
- 修复 VSIX 打包流程。

## [0.2.2] - 2026-03-07

### Efun 文档离线化

- 标准 efun 文档改为随扩展离线打包。
- 运行时默认直接使用内置文档。

## [0.2.1] - 2026-03-04

### 诊断规则可配置化

- 新增 `lpc.enforceLocalVariableDeclarationAtBlockStart` 配置项。

## [0.2.0] - 2025-10-06

### 性能与稳定性

- 提升解析、分析和诊断响应速度。
- 优化缓存策略。
- 改进路径解析和扩展稳定性。

## [0.1.8] - 2024-09-27

### 语法支持增强

- 新增多种 LPC 语法支持，包括二进制字面量、右索引表达式、switch 范围匹配等。

## [0.1.7] - 2025-09-04

### 重要修复

- 修复局部变量和函数参数补全缺失的问题。

## [0.1.6] - 2025-09-04

### 新增

- 支持 include 文件跳转。

## [0.1.5] - 2025-09-03

### 修复

- 支持函数内部 `class` 局部变量声明。
- 改进动态路径表达式解析。

## [0.1.4] - 2025-01-15

### 改进

- 增强跨文件函数跳转能力。

## [0.1.3] - 2025-01-15

### 新增

- 完整支持 `include "filename";` 与 `include expression;` 语法。

## [0.1.2] - 2025-08-26

### 新增

- 错误树视图支持复制错误详情。

## [0.1.1] - 2025-08-25

### 改进

- 移除函数参数使用检查，减少不必要警告。

## [0.0.4] - 2025-05-31

### 新增与改进

- 扩展模拟函数库文档支持。
- 增强继承链支持。
- 新增基于继承链检索的函数文档面板。
- 新增 `Ctrl+F5` 编译快捷键。

## [0.0.3] - 2025-02-25

### 新增与修复

- 增强代码补全。
- 改进服务管理界面。
- 修复宏定义处理和部分诊断误报。

## [0.0.2] - 2025-01-25

### 初始版本

- 提供语法高亮、代码补全、诊断、宏定义和 Efun 文档支持。
