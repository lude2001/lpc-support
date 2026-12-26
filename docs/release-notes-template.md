# GitHub Release 描述模板

将下面的正文复制到 GitHub Release 页面，并替换尖括号中的内容。发布页只引用同一
次 CI 运行生成的文件，不把 Actions 临时 artifact 链接当作永久下载地址。

```markdown
## LPC[FluffOS] <version>

Source commit: `<commit-sha>`
CI run: <ci-run-url>

### Platform VSIX

| Platform | Download |
| --- | --- |
| Windows x64 | [lpc-support-win32-x64-<version>.vsix](<asset-url>) |
| Windows ARM64 | [lpc-support-win32-arm64-<version>.vsix](<asset-url>) |
| Linux x64 | [lpc-support-linux-x64-<version>.vsix](<asset-url>) |
| Linux ARM64 | [lpc-support-linux-arm64-<version>.vsix](<asset-url>) |
| macOS Intel | [lpc-support-darwin-x64-<version>.vsix](<asset-url>) |
| macOS Apple Silicon | [lpc-support-darwin-arm64-<version>.vsix](<asset-url>) |

每个 VSIX 已内置对应平台的 Rust sidecar。不要另外下载或替换 `lpc-language-server`。

### Runtime assets

本版本如果发布 FluffOS runtime，请列出与 driver、`lpccp` 同一次构建生成的资产：

| Platform | Download | SHA-256 |
| --- | --- | --- |
| Windows x64 | `lpc-support-runtime-win32-x64-<version>.zip` | `<sha256>` |
| Linux x64 | `lpc-support-runtime-linux-x64-<version>.tar.gz` | `<sha256>` |
| Linux ARM64 | `lpc-support-runtime-linux-arm64-<version>.tar.gz` | `<sha256>` |
| macOS Intel | `lpc-support-runtime-darwin-x64-<version>.tar.gz` | `<sha256>` |
| macOS Apple Silicon | `lpc-support-runtime-darwin-arm64-<version>.tar.gz` | `<sha256>` |

runtime 资产包含维护版 FluffOS `driver`、`lpccp`、示例配置、说明文件和校验和。
VSIX 与 runtime 是两个独立交付物。没有 runtime 资产时，明确写出“本版本未发布 runtime”。

### Platform notes

- 静态 LSP 与只读 MCP 在 Windows、Linux 和 macOS 可用。
- 编译、测试和重载通过 Windows 命名管道或 Linux/macOS Unix socket 提供。
- 运行时调试、编辑器附加和已加载对象浏览在本版本仍只标记 Windows。
- 真实项目回归：<project / scope / result>

### Changes

- <user-visible change>
- <user-visible change>

### Known limitations

- <known limitation or `None`>
```

发布前请按 [`marketplace-release.md`](marketplace-release.md) 的步骤，确认六个 VSIX 来自
同一成功 CI 运行，并执行 `npm run check:release -- <six-package-directory>`。内置 efun 文档
与维护版 driver 的兼容边界见 [`efun-driver-compatibility.md`](efun-driver-compatibility.md)。
也可以使用 **Publish GitHub Release** 工作流自动创建 Draft Release，发布前仍需人工复核。
