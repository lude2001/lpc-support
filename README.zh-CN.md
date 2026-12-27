<p align="center">
  <img src="https://raw.githubusercontent.com/lude2001/lpc-support/main/icon.png" width="88" height="88" alt="LPC[FluffOS]">
</p>

<h1 align="center">LPC[FluffOS]</h1>

<p align="center">在 VS Code 中编写、导航和检查 FluffOS LPC 代码。</p>

<p align="center">
  <a href="https://github.com/lude2001/lpc-support/blob/main/README.md">English</a> | <strong>简体中文</strong>
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=ludexiang.lpc-support"><img alt="VS Code Marketplace" src="https://img.shields.io/visual-studio-marketplace/v/ludexiang.lpc-support?label=Marketplace&amp;color=007ACC"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=ludexiang.lpc-support"><img alt="Installs" src="https://img.shields.io/visual-studio-marketplace/i/ludexiang.lpc-support?label=Installs&amp;color=0E918C"></a>
  <a href="https://github.com/lude2001/lpc-support/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/lude2001/lpc-support/ci.yml?branch=main&amp;label=CI"></a>
  <a href="https://github.com/lude2001/lpc-support/blob/main/LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/License-MIT-D98922"></a>
  <br>
  <img alt="Rust language server" src="https://img.shields.io/badge/Language%20Server-Rust-B45332">
  <img alt="Windows, macOS and Linux" src="https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux-176B78">
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=ludexiang.lpc-support">安装扩展</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="https://github.com/lude2001/lpc-support/blob/main/CHANGELOG.md">更新日志</a> ·
  <a href="https://github.com/lude2001/lpc-support/issues">反馈问题</a>
</p>

LPC[FluffOS] 是面向 VS Code 的 LPC / FluffOS 语言扩展。你可以沿着 `inherit` 和 `#include` 跳转到定义，悬停查看 Efun 文档，在编译前发现类型和语法问题。

## 内置原生语言服务器

扩展自带与操作系统、CPU 架构匹配的 Rust 语言服务器，安装后即可使用，不需要额外安装组件。文档同步、预处理、增量语法树、语义快照与工作区索引常驻同一进程；后台索引限制为单工作线程并定期让出执行预算，即使在低性能 CPU 或大型 mudlib 上也能保持编辑器响应。

## 界面与文档语言

命令、设置说明、提示、诊断、快速修复、分析查看器和函数文档界面自动跟随 VS Code 显示语言，支持英文（`en`）与简体中文（`zh-cn`）；其他语言回退为英文。切换 VS Code 显示语言并按提示重启后生效。用户源码、已有注释、标识符、文件路径与编译器原始输出保留原文。

内置 413 份中英文 Efun 文档，分为 23 类。你可以在函数文档面板按分类浏览，也可以在编辑器中将鼠标悬停在函数名上，查看签名、参数和返回类型。

代码片段继续使用 VS Code 原生片段功能，两种语言保留相同的 9 个条目键、触发前缀和插入内容，仅说明文字不同。由于两种语言使用不同资源文件，VS Code 的片段隐藏状态和使用记录按语言分别保存。

新生成注释的语言由独立设置 `lpc.documentation.language` 决定，可选 `zh-cn` 或 `en`，默认 `zh-cn`，延续原有中文写入习惯。该设置同时用于文档骨架和 AI 注释生成，不随界面语言切换，也不会翻译已有注释。例如，在英文界面写入英文注释时设置：

```json
{
  "lpc.documentation.language": "en"
}
```

## 功能概览

### 编辑器能力

- LPC 语法高亮与语义高亮
- 文档大纲与代码折叠
- 代码片段
- 文档格式化与选区格式化
- 行注释、块注释和常用快捷键支持

### 代码智能

- 关键字、类型、修饰符、宏、函数和对象方法补全
- 当前文件、include 文件、inherit 文件、模拟函数库和标准 efun 的悬停文档
- 函数签名帮助
- 函数、变量、宏、include 文件和对象方法的定义跳转
- 在当前文件和已解析的继承链中查找引用
- 局部变量、函数参数和文件级全局变量重命名
- 函数文档面板
- 工作区符号搜索（Windows / Linux：`Ctrl+T`，macOS：`Cmd+T`）与光标符号引用高亮
- 分析查看器：查看宏、条件编译、依赖和符号来源

### 分析查看器

打开 LPC 文件，运行 **LPC: 打开 LPC 分析查看器**，或点击编辑器标题栏的检查图标。面板提供：

- **概要**：光标所在符号的解析状态、源码声明位置与宏替换文本。
- **宏与条件**：未启用源码区域、本文件有效的 define / undef，以及进入文件时的宏环境。
- **依赖**：当前文件的 include / inherit、全局头文件及模拟函数入口，未解析目标会明确标记。
- **预处理视图**：保留行号，将指令和未启用区域置空，便于检查条件编译选择。

移动光标、编辑代码或更新依赖时，面板会自动刷新。点击来源位置即可跳转。预处理视图保留原始行号，将预处理指令和未启用的分支留空，宏调用保持原样，方便对照源码。

工作区符号搜索支持模糊匹配，最多显示 512 项；输入更完整的名称可以缩小结果范围。引用高亮只显示当前文件中能确认属于同一声明的出现位置。

### 诊断与类型检查

- LPC 语法错误诊断
- 未使用局部变量检查；未使用参数和全局变量检查可单独启用，默认关闭以避免动态 LPC 约定产生噪声
- 可选的局部变量声明位置检查（默认关闭，供旧版 driver 规则使用）
- 宏、include、对象访问和基础语义诊断
- 检查赋值、返回值、函数参数和常见表达式中的类型不匹配
- 文件夹批量扫描
- 错误诊断中心

### 编译与运行辅助

- 编译当前 LPC 文件
- 批量编译目录中的 `.c` 文件
- 本地 `lpccp` 编译模式
- 远程 HTTP 编译模式
- 启动开发驱动
- 统一编译管理入口

## 安装

你可以通过以下方式安装：

1. 在 VS Code 扩展市场搜索 `LPC[FluffOS]`
2. 命令行安装：`code --install-extension ludexiang.lpc-support`
3. 使用本地 `.vsix` 文件安装

如果需要固定版本，请从仓库的 [GitHub Releases](https://github.com/lude2001/lpc-support/releases)
页面下载与操作系统和 CPU 架构匹配的 VSIX。发布文件名会包含目标平台和架构。VSIX 已经内置匹配的
Rust sidecar，通常不需要单独下载 sidecar。发布页面中的 runtime `driver` 和 `lpccp` 包属于独立运行时资产。
`0.64.3` 发布页面会提供 Windows x64 和 Linux x64 两个开发 runtime 包，以及六个平台 VSIX。
由于 GitHub 的 macOS runner 资源无法稳定保证预构建，macOS 用户需要从维护版 FluffOS
仓库自行构建 `driver` 和 `lpccp`。每个已发布的 runtime 包都包含 `driver`、`lpccp`、README
和 SHA-256 校验文件。

## 快速开始

扩展优先使用工作区根目录的 `lpc-support.json` 作为项目入口。推荐在 mudlib 根目录创建：

```json
{
  "version": 1,
  "configHellPath": "config/config.dev",
  "preprocessorDefines": ["__PACKAGE_DB__"],
  "instanceResolutionFunctions": {
    "this_player": ["/clone/user/user"],
    "environment": ["/inherit/room/room"]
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
  },
  "compile": {
    "mode": "local",
    "local": {
      "useSystemCommand": true,
      "compileMode": "reload-loaded"
    },
    "remote": {
      "activeServer": "本地开发服",
      "servers": []
    }
  }
}
```

最小配置只需要：

- `version`：当前固定为 `1`
- `configHellPath`：指向真实使用的 `config.hell` / `config.dev`

如果你只使用语言能力，不需要编译管理，可以暂时不配置 `compile`。如果你希望某些运行时函数的返回对象参与对象方法补全和跳转，可以再补充 `instanceResolutionFunctions`。

## MCP 工具

运行 **LPC: 配置 LPC MCP** 可以复制或写入只读 stdio 配置。
运行 **LPC: 验证 LPC MCP 配置** 可以检查 sidecar、项目配置和五项静态工具。
静态 MCP 和运行时 MCP 都直接读取项目配置，不需要 `LPC_MCP_AUTH_FILE`。

项目可以在 `lpc-support.json` 中声明 MCP 契约。这个声明告诉 AI 客户端项目提供 LPC
stdio server，以及预期有哪些能力。它不保存客户端专用配置路径、密钥或外部授权文件。
每个 AI 客户端仍然管理自己的 MCP 注册信息。没有该声明的旧项目仍然兼容，验证命令会将其报告为警告。

编辑器支持断点、监视、异常中断和运行中对象浏览，详见[本机附加调试](docs/editor-debug.md)。
调试能力取决于当前 driver 的回环 DAP 配置。

使用扩展中的 `dist/bin/lpc-language-server`（Windows 加 `.exe`），传入
`--mcp --project <项目根目录>`，无需编辑器或驱动即可查询定义、引用、悬停信息、符号和诊断。
首次调用建立索引，后续查询会处理已收到的文件变更通知。可选用项目外的私有缓存加快重启。
详见[接入说明和工具契约](docs/mcp-definition.md)。

MCP 运行时工具会直接复用项目现有本地编译配置中的 driver 和 `lpccp`。
`lpc-support.json` 中的运行时能力声明决定显示编译、测试和重载工具。
不需要单独的授权文件、第二个 driver 或特殊启动参数。driver 可以由 VS Code 面板启动，
也可以由 AI 使用同一套项目配置启动。

[运行时调试](docs/mcp-debug.md)会复用当前 driver 暴露的回环 DAP 配置。
断点会暂停整个驱动，MCP 客户端需要连接到目标项目后才能使用这些工具。

## 平台支持

下表描述扩展当前的支持边界。“否”表示 0.64 的扩展路径尚未在该平台启用，
不代表所有 FluffOS 驱动构建都不具备底层能力。

| 能力 | 接口 | Windows | Linux | macOS |
| --- | --- | --- | --- | --- |
| 语言能力与 Rust LSP | 编辑器 / LSP | 是 | 是 | 是 |
| 只读静态 MCP（5 项工具） | `--mcp` stdio | 是 | 是 | 是 |
| 编译、测试和重载（3 项工具） | MCP + 本机开发驱动 | 是 | 是* | 是* |
| 运行时调试（13 项工具） | MCP 调试 + DAP | 是 | 否 | 否 |
| 编辑器附加与已加载对象浏览 | VS Code / Cursor DAP | 是 | 否 | 否 |

MCP 运行时路径复用本机开发驱动的命名管道或 Unix domain socket 编译服务，以及项目已有的 `lpccp` 配置。
阶段六已经在维护版 driver 和 sidecar 中加入 Linux/macOS Unix domain socket transport。Linux 原生
`driver`、`lpccp` 和 Rust sidecar 发布构建，以及江湖英杰传项目中的 MCP 编译、重载和 Telnet 真实
回归，已经在 Medicus Debian 13 工作站完成。项目原有 `dev_test()` 入口已经退役，因此 `lpc_test` 返回
`test_missing` 是预期结果，矩阵脚注会区分工具链路验证和项目测试夹具。macOS 原生验证已经在 Intel 和
Apple Silicon GitHub runner 上通过。Linux 和 macOS 运行时行只表示 compile-service MCP transport 已完成验证。
我们维护的 FluffOS 驱动已经具备原生目标上的
plain-TCP DAP 实现，现有编辑器编译后端与 MCP 运行时矩阵相互独立。

`*` Linux 和 macOS 已通过 Rust sidecar 验证编译、重载，以及 `lpc_test` 测试夹具响应。运行时调试和编辑器
附加在本版矩阵中仍仅标记 Windows。

## 项目配置

### `lpc-support.json`

`lpc-support.json` 只保存扩展入口配置和用户明确选择的功能配置。mudlib 运行时事实仍以真实 driver 配置文件为准。

当前会消费的主要字段：

- `version`
- `configHellPath`
- `preprocessorDefines`
- `instanceResolutionFunctions`
- `mcp.server`
- `mcp.transport`
- `mcp.static`
- `mcp.runtime.compile`
- `mcp.runtime.test`
- `mcp.runtime.reload`
- `mcp.runtime.debug`
- `compile.mode`
- `compile.local.useSystemCommand`
- `compile.local.lpccpPath`
- `compile.local.compileMode`
- `compile.remote.activeServer`
- `compile.remote.servers`

### `config.hell` / `config.dev`

扩展会根据 `configHellPath` 读取 FluffOS 项目事实，包括：

- mudlib 目录
- include 目录
- simulated efun 文件
- master 文件
- global include 文件

这些信息会用于宏解析、include 解析、模拟函数库文档、对象解析和部分语言能力。

### `preprocessorDefines`

`config.hell` 不会列出所有由 driver 编译时注入的宏。对于当前 driver 已启用、但不在全局 include 文件中声明的宏，可以在 mudlib 根目录的 `lpc-support.json` 顶层通过 `preprocessorDefines` 显式列出，避免对应的条件编译代码被静态分析和语义高亮误判为未启用。

```json
{
  "version": 1,
  "configHellPath": "config/config.dev",
  "preprocessorDefines": [
    "__PACKAGE_DB__",
    "__SOME_OTHER_MACRO__"
  ]
}
```

数组中的每一项只填写宏名，不要写 `#define`，也不要填写宏值。例如 FluffOS 编译时启用了数据库 package，通常会提供 `__PACKAGE_DB__`，此时扩展会正确识别以下条件：

```c
#ifdef __PACKAGE_DB__
#if defined(__PACKAGE_DB__)
#ifndef __PACKAGE_DB__
```

保存 `lpc-support.json` 后，扩展会自动重新读取项目配置；如果已经打开的文件没有立即刷新，可以执行 VS Code 的“开发人员: 重新加载窗口”。

只应填写当前 driver 实际定义的宏。`preprocessorDefines` 只影响扩展的静态分析、语义高亮、悬停、跳转和补全，不会为 FluffOS 启用数据库或其他编译功能，也不会改变 LPC 运行时行为。

### `instanceResolutionFunctions`

`instanceResolutionFunctions` 用来告诉扩展：“这个函数在当前 mudlib 中通常会返回哪些对象文件”。它只影响静态语言能力，不会改变运行时行为，也不会执行这些函数。

字段写在 `lpc-support.json` 顶层，结构为：

```json
{
  "instanceResolutionFunctions": {
    "函数名": ["/对象文件路径1", "/对象文件路径2"]
  }
}
```

配置规则：

- key 是函数名，不带括号，例如 `this_player`、`environment`、`find_player`、`get_actor`
- value 是对象文件路径数组，建议使用以 `/` 开头的 mudlib / 工作区绝对对象路径
- 路径可以省略 `.c`，例如 `/clone/user/user` 会解析到 `/clone/user/user.c`
- 路径必须能在当前 VS Code 工作区中解析到真实文件，否则该候选会被忽略
- 同一个函数可以配置多个候选对象，扩展会把它们都作为可能返回值
- 不建议使用相对路径；相对路径会按当前源码文件所在目录解析，跨文件时容易产生不一致

典型配置：

```json
{
  "instanceResolutionFunctions": {
    "this_player": ["/clone/user/user"],
    "this_user": ["/clone/user/user"],
    "environment": ["/inherit/room/room"],
    "find_player": ["/clone/user/user"],
    "get_actor": ["/clone/user/user", "/clone/npc/npc"]
  }
}
```

命中后，下面这类代码会把配置的对象文件用于补全、悬停、签名帮助、定义跳转和后续简单赋值传播：

```c
this_player()->query_name();

object me = this_player();
me->query_name();

get_actor(id)->query_name();
```

边界：

- 配置按函数名命中，不会根据不同参数返回不同对象；`get_actor("player")` 和 `get_actor("npc")` 会得到同一组候选
- 对 FluffOS 已知运行时 efun，扩展会先检查基本参数数量；参数数量明显不合法时不会使用该配置
- 该配置适合返回单个 `object` 的函数，不适合返回 `object *` 的函数
- `users()`、`all_inventory()`、`children()`、`objects()` 等返回对象数组的 efun 当前不会因为配置而变成数组元素解析
- `this_object()` 不需要配置，它天然解析为当前文件
- `master()` 通常不需要配置，扩展会优先从 `config.hell` / `config.dev` 的 `master file` 读取
- 配置对象路径不是宏表达式；请直接写对象文件路径，不要写 `USER_D` 这类宏名

### VS Code 设置

常用设置：

- `lpc.enableTypeChecking`：启用或关闭 `lpc.type.*` 类型检查诊断
- `lpc.enableUnusedGlobalVarCheck`：启用或关闭未使用全局变量检查（默认关闭，以避免继承与头文件误报）
- `lpc.enableUnusedParameterCheck`：启用或关闭未使用参数检查（默认关闭；只检查函数实现并忽略下划线前缀参数）
- `lpc.enforceLocalVariableDeclarationAtBlockStart`：启用或关闭局部变量必须声明在块开头的检查
- `lpc.searchEfunDefinitionInInheritanceChain`：允许“转到定义”在继承链中寻找 efun 的源码重写（默认关闭）
- `lpc.format.indentSize`：格式化缩进宽度
- `lpc.format.printWidth`：参数与实参列表的目标行宽，默认 100，0 禁用自动换行
- `lpc.format.braceStyle`：花括号风格，默认 `allman`，可选 `kr`
- `lpc.javadoc.enableAutoGeneration`：启用 Javadoc 注释生成
- `lpc.documentation.language`：新生成注释的语言，可选 `zh-cn` / `en`，默认 `zh-cn`，独立于界面语言
- `lpc.glm4.*`：配置 GLM-4 注释生成能力

## 语言能力边界

### 补全与跳转的数据来源

扩展从以下位置读取符号和类型信息：

- 当前文件语义
- include 文件
- 可解析的 inherit 链
- 内置标准 efun 文档
- 模拟函数库源码和注释
- `lpc-support.json`
- `config.hell` / `config.dev`
- 用户显式配置的对象候选

如果对象路径在运行时生成，可以通过 `instanceResolutionFunctions` 为返回对象固定的函数指定候选文件。

### 引用与重命名

当前支持：

- 局部变量和函数参数的当前文件内重命名
- 在当前文件和已解析的继承链中查找并重命名文件级全局变量
- 在当前文件和已解析的继承链中查找函数引用

当前不支持：

- 函数重命名
- `struct` / `class` 定义重命名

### 对象与实例解析

解析出对象来源后，`obj->method()` 支持补全、悬停、签名帮助和定义跳转。

常见支持来源：

- 字符串路径对象，例如 `"/obj/user"->query_name()`
- 宏路径对象，例如 `COMBAT_D->query_name()`
- `this_object()`
- `master()`
- `load_object(path)` / `find_object(path)` / `clone_object(path)`
- 当前文件和继承链中绑定到已知对象的文件级 `object` 变量
- 当前函数内简单变量赋值链
- 简单 `if / else` 分支合并
- 返回对象路径明确的简单函数
- `@lpc-return-objects` 注释 fallback
- `instanceResolutionFunctions` 配置的运行时函数候选

以下情况需要运行时信息，扩展无法自动确定目标对象：

- `arr[i]->method()`
- 动态拼接对象路径
- 动态 inherit
- `create()` / `setup()` / `reset()` 中运行时写入的全局状态
- 任意跨函数数据流、复杂循环、动态容器构造和闭包调用
- 返回 `object *` 的 efun 数组元素传播

如果某个运行时函数在你的项目里有稳定的单对象返回类型，可以用 `instanceResolutionFunctions` 显式提供候选；如果返回值会随参数、调用栈、房间状态或玩家状态变化，建议不要配置，避免补全和跳转产生误导。

### 类型检查

类型检查默认开启，发现问题时会显示 `lpc.type.*` 警告。检查范围包括：

- 局部变量和全局变量赋值
- 函数返回值
- 直接函数调用参数
- efun、simul-efun 和项目内函数返回值
- 基础数组、mapping、对象、class / struct 和常见表达式类型
- 根据 `objectp()`、`stringp()` 等判断缩小变量的类型范围

如果类型取决于运行时的值，或某个匹配的重载缺少类型信息，扩展会跳过这条警告。要关闭类型检查，请在 VS Code 设置中添加以下配置：

```json
{
  "lpc.enableTypeChecking": false
}
```

## 格式化

扩展提供文档格式化和选区格式化，重点覆盖：

- 函数、`if / else`、循环和匿名函数的 Allman / K&R 风格换行
- `mapping`、数组和 `new(..., field : value)` 结构化数据块布局
- `struct` / `class` 定义
- `switch` 范围标签
- 常见 `foreach` 头部
- 长参数 / 实参列表与嵌套集合的换行
- 文件中途的预处理指令与条件编译各分支，保持原有 include / inherit 顺序
- 宏参数、注释、字符串、模板字符串和 heredoc 原文保护

当前可用配置：

```json
{
  "lpc.format.indentSize": 4,
  "lpc.format.printWidth": 100,
  "lpc.format.braceStyle": "allman"
}
```

设置修改后即时生效。空格或制表符跟随编辑器的 `editor.insertSpaces`；缩进宽度由 `lpc.format.indentSize` 决定。行宽非零值按 20–400 列处理，是列表布局的目标值；宏参数、注释和字符串不会为满足行宽而被拆写。已有多行列表保持展开，已有空行、各处 LF / CRLF 和文件尾换行保留。

格式化只调整代码中的空白。选区会扩展到完整的语句或声明，跨越多个顶层声明时可能扩展到全文。遇到语法错误、超出资源限制或校验失败时，扩展会保留原文。使用 `__LINE__` 的代码请留意换行带来的行号变化。

## 编译管理

扩展支持本地和远程两种编译模式。

### 本地 `lpccp`

本地编译通过 `lpccp` 连接已经启动的开发驱动。`lpccp` 不是离线编译器，它需要连接与 `configHellPath` 对应的运行中 FluffOS driver。

示例：

```json
{
  "compile": {
    "mode": "local",
    "local": {
      "useSystemCommand": false,
      "lpccpPath": "tools/lpccp.exe",
      "compileMode": "reload-loaded"
    }
  }
}
```

`compileMode` 可选：

- `reload-loaded`：目标已加载时尝试销毁并重载
- `compile-only`：只验证编译，不替换已加载对象
- `fresh-required`：要求目标在当前 runtime 中未加载

更多 `lpccp` 说明见 [`docs/lpccp.md`](https://github.com/lude2001/lpc-support/blob/main/docs/lpccp.md)。

### 远程 HTTP

示例：

```json
{
  "compile": {
    "mode": "remote",
    "remote": {
      "activeServer": "本地开发服",
      "servers": [
        {
          "name": "本地开发服",
          "url": "http://127.0.0.1:8080",
          "description": "本机编译服务"
        }
      ]
    }
  }
}
```

## 常用命令

- 启动 MUD 驱动
- 显示所有 LPC 变量
- 扫描文件夹中未使用的变量
- 编译当前 LPC 文件
- 批量编译 LPC 文件
- 编译管理
- 查看模拟函数入口配置来源
- 显示函数文档面板
- 生成 Javadoc 注释
- 重建 LPC 工作区索引
- 刷新、清空、打开和复制错误诊断中心条目

## 快捷键

- `Ctrl+/`：行注释
- `Shift+Alt+A`：块注释
- `Ctrl+F5`：编译当前 LPC 文件
- `F12`：跳转到定义
- `Alt+F12`：查看定义

## Javadoc 注释

命令“生成 Javadoc 注释”调用配置的 GLM 模型，只在 Rust 索引确认目标函数没有已附着文档时插入结果。返回内容必须包含与函数签名一致的 `@brief`、`@param` 和需要的 `@return`；生成期间文件发生变化时不会写入。函数文档中心另提供无需 API 的“生成文档骨架”，以及明确标注的“AI 生成注释”入口。

扩展识别常见 Javadoc 风格标签：

- `@brief`
- `@details`
- `@param`
- `@return`
- `@note`
- `@lpc-return-objects`

示例：

```c
/**
 * @brief 获取装备对象。
 * @param type 装备类型。
 * @return 装备对象。
 * @lpc-return-objects {"/obj/weapon", "/obj/armor"}
 */
object get_equipment(string type);
```

## 常见问题

完整的原生语言服务器启动、索引、诊断、性能和打包排查流程见 [Rust LSP 故障排查](docs/rust-lsp-troubleshooting.md)。

### 宏或 include 无法识别

检查 `lpc-support.json` 的 `configHellPath` 是否指向真实 driver 配置文件，并确认该配置中的 include 目录可以找到对应头文件。

### simulated efun 文档未生效

检查 `config.hell` / `config.dev` 中的 simulated efun 文件配置。扩展会通过该配置解析模拟函数库文档。

### `this_player()` 或 `environment()` 无法跳转到对象方法

这些函数依赖运行时状态。若你的 mudlib 中它们有稳定对象类型，可以在 `instanceResolutionFunctions` 中显式配置候选对象，例如 `"this_player": ["/clone/user/user"]`。如果它们在不同场景会返回完全不同的对象，最好不要配置，或只配置你能接受的公共基类 / 共同接口对象。

### 类型检查有误报怎么办

先检查函数声明、注释、Efun 文档和模拟函数库中的类型信息。若仍有误报，请在 Issue 中附上相关声明和触发警告的代码示例。

### 编译失败

检查当前 `compile.mode`、远程服务器地址、`lpccp` 路径，以及 `configHellPath` 是否与运行中的开发 driver 使用同一个配置文件。

### 跳转或补全结果不准确

可以尝试重建 LPC 工作区索引、重新打开文件或重载 VS Code 窗口。如果问题稳定复现，欢迎提交 issue，并附上最小可复现代码和相关配置。

## 参考与开发范式

GitHub CI 构建六个平台的 VSIX。固定版本的安装包从 [GitHub Releases](https://github.com/lude2001/lpc-support/releases)
下载，Marketplace 更新流程、平台包对应关系和发布文件清单见[通过网页发布到 VS Code Marketplace](docs/marketplace-release.md)。

内置 efun 文档与维护版 FluffOS 规格的兼容边界记录在[`docs/efun-driver-compatibility.md`](docs/efun-driver-compatibility.md)。

LPC[FluffOS] 的静态分析和语言服务设计参考了 [jlchmura/lpc-language-server](https://github.com/jlchmura/lpc-language-server)。

关于这条路线背后的开发环境边界和 LPC 开发范式整理，可以阅读 [`docs/lpc-support-development-paradigm.md`](https://github.com/lude2001/lpc-support/blob/main/docs/lpc-support-development-paradigm.md)。

## 致谢

**核心开发**

- @easyCat
- 武侠黎明团队

**技术支持**

- Tree-sitter
- 智谱AI (GLM-4)
- FluffOS 社区

**捐赠支持**

感谢涅槃、如月、血河车、店小二、旋转、缘分、幽若、顾青衣、天煞孤星、小桀骜、楚千秋、任翱翔、夏晨、穿穿的光、活着的僵尸、帝一天等朋友的支持。

## 链接

- [GitHub](https://github.com/lude2001/lpc-support)
- [GitHub Releases](https://github.com/lude2001/lpc-support/releases)
- [问题反馈](https://github.com/lude2001/lpc-support/issues)
- [VS Code 市场](https://marketplace.visualstudio.com/items?itemName=ludexiang.lpc-support)
- [FluffOS 文档](https://www.fluffos.info)

## 许可证

MIT License
