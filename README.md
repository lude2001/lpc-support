<p align="center">
  <img src="https://raw.githubusercontent.com/lude2001/lpc-support/main/icon.png" width="88" height="88" alt="LPC[FluffOS]">
</p>

<h1 align="center">LPC[FluffOS]</h1>

<p align="center">Write, navigate, and check FluffOS LPC code in VS Code.</p>

<p align="center">
  <strong>English</strong> | <a href="https://github.com/lude2001/lpc-support/blob/main/README.zh-CN.md">简体中文</a>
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
  <a href="https://marketplace.visualstudio.com/items?itemName=ludexiang.lpc-support">Install</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="https://github.com/lude2001/lpc-support/blob/main/CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/lude2001/lpc-support/issues">Report an issue</a>
</p>

LPC[FluffOS] is a VS Code extension for LPC / FluffOS development. Follow `inherit` and `#include` to definitions, hover over Efuns for documentation, and catch syntax and type errors before compiling.

## Built-in Native Language Server

The extension ships with a Rust language server matched to your operating system and CPU architecture, so it works right after installation with no extra components. Document synchronization, preprocessing, incremental syntax trees, semantic snapshots, and the workspace index run in a single process. Background indexing is limited to one worker thread that regularly yields CPU time, keeping the editor responsive even on low-end machines and large mudlibs.

## Interface and Documentation Languages

Commands, setting descriptions, messages, diagnostics, quick fixes, the analysis inspector, and the function documentation interface follow the VS Code display language. English (`en`) and Simplified Chinese (`zh-cn`) are supported; other languages fall back to English. Change the VS Code display language and restart when prompted to apply it. User source code, existing comments, identifiers, file paths, and original compiler output retain their original text.

Browse 413 Efun entries in English and Simplified Chinese across 23 categories in the function documentation panel. Hover over a function name in the editor to see its signature, parameters, and return type.

Snippets use VS Code's native snippet support. Both languages retain the same 9 logical entry keys, prefixes, and inserted bodies; only descriptions differ. Because the languages use separate resource files, VS Code stores snippet hiding preferences and usage history separately for each language.

New comments use the independent `lpc.documentation.language` setting: `zh-cn` or `en`, with `zh-cn` as the default to preserve the existing Chinese output. This setting applies to documentation skeletons and AI comment generation. It does not follow the interface language or translate existing comments. To generate English comments, set:

```json
{
  "lpc.documentation.language": "en"
}
```

## Feature Overview

### Editor Features

- LPC syntax highlighting and semantic highlighting
- Document outline and folding
- Snippets
- Document formatting and range formatting
- Line comments, block comments, and common keybindings

### Code Intelligence

- Completion for keywords, types, modifiers, macros, functions, and object methods
- Hover documentation from the current file, include files, inherited files, simul-efun files, and built-in efun docs
- Signature help
- Go to definition for functions, variables, macros, include files, and object methods
- References in the current file and resolved inheritance chains
- Rename for local variables, parameters, and file-scope global variables
- Function documentation panel

### Diagnostics And Type Checking

- LPC syntax diagnostics
- Unused local checks, with separately configurable parameter and global checks disabled by default to avoid dynamic-LPC noise
- Optional local declaration-position checks for older driver rules
- Macro, include, object-access, and basic semantic diagnostics
- Type checks for assignments, return values, arguments, and common expressions
- Folder scanning
- Error diagnostics center

### Compile And Runtime Helpers

- Compile the current LPC file
- Compile `.c` files in a directory
- Local `lpccp` compile mode
- Remote HTTP compile mode
- Start a development driver
- Unified compile-management entry point

### Navigation and analysis inspector

Use **Ctrl+T** (Windows / Linux) or **Cmd+T** (macOS) to search indexed functions, global variables, types, and macros. Search supports fuzzy matching and returns up to 512 results; narrow the query to find more specific declarations. Cursor highlights identify occurrences of the same declaration within the current document, respecting local scopes and macro redefinitions.

Run **LPC: Open LPC Analysis Inspector** or use the inspect icon in the editor title bar to view symbol origins, macro replacement text, inactive regions, direct include / inherit dependencies, and configured global-header / simulated-efun entries. Source locations are clickable. The inspector follows cursor movements, unsaved edits, and dependency updates.

The preprocessing view preserves line numbers so you can compare it with your source. It blanks out directives and inactive branches and leaves macro calls unexpanded.

## Installation

You can install the extension in one of these ways:

1. Search for `LPC[FluffOS]` in the VS Code Marketplace.
2. Install from the command line: `code --install-extension ludexiang.lpc-support`
3. Install from a local `.vsix` file.

For a pinned version, download the platform-specific VSIX from the repository's
[GitHub Releases](https://github.com/lude2001/lpc-support/releases) page. The
release asset name contains the target platform and architecture. The VSIX
already includes the matching Rust sidecar, so a separate sidecar download is
not required. Runtime `driver` and `lpccp` bundles are separate assets when a
release publishes them. The `0.64.3` release provides Windows x64 and Linux x64 developer
runtime bundles alongside the six VSIX files. GitHub's macOS runner capacity is not consistent
enough for a prebuilt macOS driver bundle, so macOS users should build `driver` and `lpccp`
locally from the maintained FluffOS repository. Each published runtime bundle includes `driver`,
`lpccp`, a README and a SHA-256 file.

## Quick Start

The extension uses `lpc-support.json` at the workspace root as the project entry point. A recommended mudlib-root configuration is:

```json
{
  "version": 1,
  "configHellPath": "config/config.dev",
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
      "activeServer": "Local dev server",
      "servers": []
    }
  }
}
```

The minimum configuration only needs:

- `version`: currently fixed at `1`
- `configHellPath`: the real `config.hell` / `config.dev` used by the project

If you only need language features, `compile` can be omitted. If you want runtime-returning functions to participate in object-method completion and definition, add `instanceResolutionFunctions`.

## MCP tools

Run **LPC: Configure LPC MCP** to copy or write a read-only stdio configuration. Run
**LPC: Validate LPC MCP Setup** to check the sidecar, project configuration and five static tools.
Static and runtime MCP read the project configuration directly. `LPC_MCP_AUTH_FILE` is not required.

Projects can declare the MCP contract in `lpc-support.json`. The declaration tells an AI
client that the project provides the LPC stdio server and which capabilities are expected.
It does not contain a client-specific configuration path, secret or runtime grant. Each AI
client keeps its own MCP registration. Missing declarations remain compatible with older
projects, and validation reports them as a warning.

To use breakpoints, Watch, exception filters or browse live objects, see
[Attach an editor to FluffOS](docs/editor-debug.md). Debugging is opt-in and local to Windows.

Run the bundled `dist/bin/lpc-language-server` (`.exe` on Windows) with
`--mcp --project <root>` to query definitions, references, hover information,
symbols and diagnostics without an editor or driver. The first call indexes
saved files. File notifications refresh the next query. An optional private
cache outside the project speeds up subsequent launches.
See the [stdio setup and tool contract](docs/mcp-definition.md).

The MCP server reuses the driver and `lpccp` selected by the project's existing local
compile configuration. The runtime capability declaration in `lpc-support.json` controls
which compile, test and reload tools are listed. No separate authorization file, driver
instance or driver startup argument is required. The driver may be started from the VS Code
panel or by an AI using the same project configuration.

[Runtime debugging](docs/mcp-debug.md) reuses the current driver's loopback DAP settings
when that driver build exposes them. A breakpoint stops the entire driver. The MCP client
must be connected to the intended local project before using these tools.

## Platform support

The table describes the current extension support boundary. `No` means that the
0.64 extension path is not enabled on that platform. It does not claim that every
FluffOS driver build lacks the underlying capability.

| Capability | Interface | Windows | Linux | macOS |
| --- | --- | --- | --- | --- |
| Language features and Rust LSP | Editor / LSP | Yes | Yes | Yes |
| Read-only static MCP (5 tools) | `--mcp` stdio | Yes | Yes | Yes |
| Compile, test and reload (3 tools) | MCP + local development driver | Yes | Yes* | Yes* |
| Runtime debugging (13 tools) | MCP debug + DAP | Yes | No | No |
| Editor attach and loaded-object browser | VS Code / Cursor DAP | Yes | No | No |

The MCP runtime path uses the existing local development driver's named-pipe or Unix-domain
socket compile service and the project's configured `lpccp`. The stage-six transport also has
Unix domain socket support for Linux and macOS in the maintained driver and
sidecar. Linux native `driver`, `lpccp` and Rust sidecar release builds, plus Jianghu Yingjie Zhuan's
MCP compile/reload and Telnet regression, have been verified on the Medicus Debian 13 workstation.
The project's retired `dev_test()` entry reports `test_missing` as an expected response, so the
matrix footnote distinguishes tool-path validation from a project test fixture. macOS native
validation now passes on both Intel and Apple Silicon GitHub runners. The Linux and macOS runtime
rows cover compile-service MCP transport only.
The locally maintained FluffOS driver also has a native plain-TCP DAP implementation, while the
extension's runtime and editor-debug release paths outside Windows remain pending validation.
Existing editor compilation backends remain separate from the MCP runtime matrix.

`*` Linux and macOS compile/reload, plus the `lpc_test` fixture response, were validated through the
Rust sidecar against maintained-driver instances. Runtime debugging and editor attach remain
Windows-only in this release matrix.

## Project Configuration

### `lpc-support.json`

`lpc-support.json` stores only the extension entry configuration and user-authored feature configuration. Runtime mudlib facts still come from the real driver configuration file.

Main consumed fields:

- `version`
- `configHellPath`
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

The extension reads FluffOS project facts through `configHellPath`, including:

- mudlib directory
- include directories
- simulated efun file
- master file
- global include file

These facts are used by macro resolution, include resolution, simul-efun documentation, object inference, and related language features.

### `instanceResolutionFunctions`

`instanceResolutionFunctions` tells the extension: "this function usually returns these object files in this mudlib." It only affects static language features. It does not change runtime behavior and does not execute the configured functions.

The field is placed at the top level of `lpc-support.json`:

```json
{
  "instanceResolutionFunctions": {
    "functionName": ["/object/file/path1", "/object/file/path2"]
  }
}
```

Configuration rules:

- The key is the function name without parentheses, such as `this_player`, `environment`, `find_player`, or `get_actor`.
- The value is an array of object file paths. Paths starting with `/` are recommended.
- `.c` may be omitted. For example, `/clone/user/user` resolves to `/clone/user/user.c`.
- A path must resolve to a real file in the current VS Code workspace; otherwise that candidate is ignored.
- One function may have multiple candidate objects.
- Relative paths are not recommended. They are resolved relative to the current source file and can become inconsistent across files.

Typical configuration:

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

When matched, the configured object files are used for completion, hover, signature help, definition, and simple assignment propagation:

```c
this_player()->query_name();

object me = this_player();
me->query_name();

get_actor(id)->query_name();
```

Boundaries:

- The configuration matches by function name. It does not return different objects for different arguments.
- For known FluffOS runtime efuns, the extension checks basic arity first. Clearly invalid calls do not use the configured candidates.
- This configuration is intended for functions returning a single `object`, not `object *`.
- Efuns such as `users()`, `all_inventory()`, `children()`, and `objects()` do not become array-element object inference sources through this setting.
- `this_object()` does not need configuration; it naturally resolves to the current file.
- `master()` usually does not need configuration; the extension reads the master file from `config.hell` / `config.dev`.
- Configured object paths are not macro expressions. Write object paths directly instead of macro names such as `USER_D`.

### VS Code Settings

Common settings:

- `lpc.enableTypeChecking`: enable or disable `lpc.type.*` type-checking diagnostics
- `lpc.enableUnusedGlobalVarCheck`: enable or disable unused global variable checks (disabled by default to avoid false positives from inheritance and header files)
- `lpc.enforceLocalVariableDeclarationAtBlockStart`: enable or disable the declaration-at-block-start check
- `lpc.format.indentSize`: formatter indentation size
- `lpc.performance.debounceDelay`: diagnostics debounce delay
- `lpc.performance.enableMonitoring`: enable lightweight performance monitoring
- `lpc.javadoc.enableAutoGeneration`: enable Javadoc generation
- `lpc.documentation.language`: language for newly generated comments, `zh-cn` or `en`; defaults to `zh-cn` independently of the interface language
- `lpc.glm4.*`: configure GLM-4 powered comment generation

## Language Feature Boundaries

### Sources for Completion and Navigation

The extension reads symbols and type information from the following sources:

- current-file semantics
- include files
- resolvable inherit chains
- built-in efun docs
- simul-efun source and comments
- `lpc-support.json`
- `config.hell` / `config.dev`
- explicitly configured object candidates

For functions that build paths at runtime but always return the same object type, use `instanceResolutionFunctions` to specify candidate files.

### References And Rename

Currently supported:

- local variable and parameter rename in the current file
- file-scope global variable references and rename in the current file and resolved inheritance chains
- function references in the current file and resolved inheritance chains

Currently not supported:

- function rename
- `struct` / `class` definition rename

### Object And Instance Resolution

When the extension identifies the object behind `obj->method()`, it offers completion, hover information, signature help, and go to definition.

Common supported sources:

- string-path objects, such as `"/obj/user"->query_name()`
- macro-path objects, such as `COMBAT_D->query_name()`
- `this_object()`
- `master()`
- `load_object(path)` / `find_object(path)` / `clone_object(path)`
- file-scope `object` variables bound to known objects in the current file or its inheritance chain
- simple assignment chains in the current function
- simple `if / else` branch merging
- simple functions that return an identifiable object
- `@lpc-return-objects` annotation fallback
- runtime function candidates configured through `instanceResolutionFunctions`

The following cases require runtime information to identify the target object:

- `arr[i]->method()`
- dynamically concatenated object paths
- dynamic inherits
- global runtime state written in `create()` / `setup()` / `reset()`
- arbitrary cross-function data flow, complex loops, dynamic containers, or closure calls
- array-element propagation from efuns returning `object *`

If a runtime function has a stable single-object return type in your project, configure it with `instanceResolutionFunctions`. If the result varies by argument, call stack, room state, or player state, leaving it unconfigured is usually safer.

### Type Checking

Type checking is enabled by default. The extension reports `lpc.type.*` warnings for:

- local and global variable assignments
- function return values
- direct function-call arguments
- efun, simul-efun, and project function return values
- basic arrays, mappings, objects, class / struct values, and common expression types
- type narrowing with guards such as `objectp()` and `stringp()`

The checker skips a warning if a type depends on runtime values or a matching overload lacks type information. To turn off type checking, add this setting:

```json
{
  "lpc.enableTypeChecking": false
}
```

## Formatting

The extension provides document formatting and range formatting, with focused support for:

- Allman-style formatting for functions, `if / else`, loops, and anonymous functions
- structured layout for `mapping`, arrays, and `new(..., field : value)`
- `struct` / `class` definitions
- `switch` range labels
- common `foreach` headers
- conservative handling for heredoc, preprocessor lines, complex multi-line macros, and trailing comments

Current formatting setting:

```json
{
  "lpc.format.indentSize": 4
}
```

## Compile Management

The extension supports both local and remote compile modes.

### Local `lpccp`

Local compile uses `lpccp` to connect to an already running development driver. `lpccp` is not an offline compiler; it must connect to the FluffOS driver associated with `configHellPath`.

Example:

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

`compileMode` options:

- `reload-loaded`: try to destruct and reload an already loaded target
- `compile-only`: validate compilation without replacing a loaded object
- `fresh-required`: require the target to be unloaded in the current runtime

See [`docs/lpccp.md`](https://github.com/lude2001/lpc-support/blob/main/docs/lpccp.md) for more details.

### Remote HTTP

Example:

```json
{
  "compile": {
    "mode": "remote",
    "remote": {
      "activeServer": "Local dev server",
      "servers": [
        {
          "name": "Local dev server",
          "url": "http://127.0.0.1:8080",
          "description": "Local compile service"
        }
      ]
    }
  }
}
```

## Common Commands

- Start MUD driver
- Show all LPC variables
- Scan folder for unused variables
- Compile current LPC file
- Compile LPC folder
- Manage compile configuration
- Show simulated efun configuration source
- Show function documentation panel
- Generate Javadoc comments
- Rebuild LPC workspace index
- Refresh, clear, open, and copy entries in the error diagnostics center

## Keybindings

- `Ctrl+/`: line comment
- `Shift+Alt+A`: block comment
- `Ctrl+F5`: compile current LPC file
- `F12`: go to definition
- `Alt+F12`: peek definition

## Javadoc Comments

The “Generate Javadoc Comment” command uses the configured GLM model and inserts a result only after the Rust index confirms the target function has no attached documentation. It checks the generated `@brief`, `@param`, and applicable `@return` tags against the function signature and leaves the file untouched if it changes during generation. The function documentation center also offers a free deterministic “Generate Documentation Skeleton” action and a separate “Generate AI Comment” action.

The extension recognizes common Javadoc-style tags:

- `@brief`
- `@details`
- `@param`
- `@return`
- `@note`
- `@lpc-return-objects`

Example:

```c
/**
 * @brief Gets an equipment object.
 * @param type Equipment type.
 * @return Equipment object.
 * @lpc-return-objects {"/obj/weapon", "/obj/armor"}
 */
object get_equipment(string type);
```

## FAQ

For the full native language-server startup, indexing, diagnostics, performance, and packaging checklist, see [Rust LSP troubleshooting](docs/rust-lsp-troubleshooting.md).

### Macros Or Includes Are Not Recognized

Check that `configHellPath` in `lpc-support.json` points to the real driver configuration file, and that the include directories in that configuration can find the target header files.

### Simulated Efun Documentation Is Not Loaded

Check the simulated efun file configured in `config.hell` / `config.dev`. The extension uses that configuration to parse simul-efun documentation.

### `this_player()` Or `environment()` Does Not Jump To Object Methods

These functions depend on runtime state. If they have stable object types in your mudlib, configure candidates in `instanceResolutionFunctions`, for example `"this_player": ["/clone/user/user"]`. If they can return very different objects in different situations, do not configure them, or configure only a common base / interface object you are comfortable with.

### What Should I Do About A Type-Checking False Positive?

Check the types in function declarations, comments, Efun documentation, and simul-efun source. If the warning persists, open an issue with the relevant declarations and a small example that triggers it.

### Compile Fails

Check `compile.mode`, remote server URL, `lpccp` path, and whether `configHellPath` matches the configuration file used by the running development driver.

### Completion Or Definition Looks Wrong

Try rebuilding the LPC workspace index, reopening the file, or reloading VS Code. If the issue is reproducible, please open an issue with a minimal reproduction and the related configuration.

## References And Development Paradigm

The static analysis and language services in LPC[FluffOS] draw on ideas from [jlchmura/lpc-language-server](https://github.com/jlchmura/lpc-language-server).

For more background on the development-environment boundaries and LPC development paradigm behind this direction, see [`docs/lpc-support-development-paradigm.en.md`](https://github.com/lude2001/lpc-support/blob/main/docs/lpc-support-development-paradigm.en.md).

## Acknowledgements

**Core Development**

- @easyCat
- Wuxia Liming team

**Technical Support**

- Tree-sitter
- Zhipu AI (GLM-4)
- FluffOS community

**Donation Support**

Thanks to Niepan, Ruyue, Xueheche, Dianxiaoer, Xuanzhuan, Yuanfen, Youruo, Guqingyi, Tianshaguxing, Xiaojieao, Chuqianqiu, Ren'aoxiang, Xiachen, Chuanchuan de Guang, Huozhe de Jiangshi, Di Yitian (帝一天), and other friends for their support.

## Links

- [GitHub](https://github.com/lude2001/lpc-support)
- [GitHub Releases](https://github.com/lude2001/lpc-support/releases)
- [Issue Tracker](https://github.com/lude2001/lpc-support/issues)
- [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=ludexiang.lpc-support)
- [FluffOS Documentation](https://www.fluffos.info)

## License

MIT License
