# GitHub Releases 和 VS Code Marketplace 发布

## 当前流程

GitHub 的 [CI 工作流](../.github/workflows/ci.yml)负责测试、构建六个平台的 VSIX，并在各平台运行原生 sidecar 的 stdio smoke。维护者下载这些包后，在 Marketplace 网页手动上传。

固定版本的正式下载入口是仓库的 [GitHub Releases 页面](https://github.com/lude2001/lpc-support/releases)。Actions 的 artifact 只用于验收和中转，保留时间有限，不能替代 Releases 资产。

六个平台共享扩展身份 `ludexiang.lpc-support`，版本号保持一致：

| 平台 | 适用设备 | CI artifact 名称 |
| --- | --- | --- |
| `win32-x64` | Windows，Intel / AMD 64 位 | `lpc-support-win32-x64` |
| `win32-arm64` | Windows ARM64 | `lpc-support-win32-arm64` |
| `linux-x64` | Linux，Intel / AMD 64 位 | `lpc-support-linux-x64` |
| `linux-arm64` | Linux ARM64 | `lpc-support-linux-arm64` |
| `darwin-x64` | macOS，Intel | `lpc-support-darwin-x64` |
| `darwin-arm64` | macOS，Apple Silicon | `lpc-support-darwin-arm64` |

每个正式 Release 至少应包含以下六个 VSIX 资产：

```text
lpc-support-win32-x64-<version>.vsix
lpc-support-win32-arm64-<version>.vsix
lpc-support-linux-x64-<version>.vsix
lpc-support-linux-arm64-<version>.vsix
lpc-support-darwin-x64-<version>.vsix
lpc-support-darwin-arm64-<version>.vsix
```

VSIX 已经内置匹配平台的 Rust sidecar。Release 页面不需要再放一个重复的
`lpc-language-server` 独立压缩包。

发布说明中的能力矩阵按当前原生回归填写：

| Capability | Windows | Linux | macOS |
| --- | --- | --- | --- |
| Rust LSP and read-only static MCP | Yes | Yes | Yes |
| Compile, test and controlled reload | Yes | Yes* | Yes* |
| Runtime debugging and editor attach | Yes | No | No |

`*` Linux 和 macOS 的 compile-service MCP 已在原生 runner 上验证。运行时调试、编辑器附加
以及已加载对象浏览仍是 Windows-only，不能因为 driver 已有 plain-TCP DAP 就提前标为跨平台。

`0.64.3` Release 提供 Windows x64 和 Linux x64 两个开发 runtime 包：

```text
lpc-support-runtime-win32-x64-<version>.zip
lpc-support-runtime-linux-x64-<version>.tar.gz
```

runtime 包应同时包含匹配提交构建的 `driver`、`lpccp`、示例配置、README 和
SHA-256 文件。Windows 后续可以在同一版本增加用户目录安装程序，安装到按版本
隔离的目录，例如 `%LOCALAPPDATA%\\LPCFluffOS\\runtime\\<version>`。安装程序不应
默认修改系统目录或全局 PATH，扩展通过项目配置引用实际路径。

当前插件仓库 CI 的正式交付保证是六个平台 VSIX。Windows 和 Linux 开发 runtime 包由维护版
FluffOS 仓库自己的原生 Release CI 生成，插件 Release 页面只提供统一下载入口。由于 GitHub
的 macOS runner 资源无法稳定保证，本版本不预构建 macOS driver 包，macOS 用户需要从维护版
FluffOS tag 自行构建 `driver` 和 `lpccp`。不能用 VSIX 内的 sidecar 代替 driver 或 `lpccp`。

Release 描述正文应固定包含版本号、源提交、六个 VSIX 下载链接、平台矩阵、sidecar
已内置的说明、runtime 包是否提供，以及已知限制。可直接套用
[`release-notes-template.md`](release-notes-template.md)。efun 文档兼容边界见
[`efun-driver-compatibility.md`](efun-driver-compatibility.md)。

VS Code 会根据用户设备选择对应平台的包。平台标签由 `npm run package` 写入包内，下载后保留原始 VSIX 文件。

## 1. 准备版本

1. 更新 `package.json`、`package-lock.json` 中的版本，保持两者一致。
2. 在 `CHANGELOG.md` 记录相对上一版本的用户可见变更。CI、发布流程等维护事项写入开发文档。
3. 通过 PR 合并到 `main`，等待这次 main CI 的 **Build and test** 和六个 **Package ...** 全部成功。
4. 记录发布版本、源提交 SHA 和 CI 运行链接。

PR CI 用于验收改动，正式上传使用成功的 main CI 产物。

## 2.1 自动生成 Draft Release

仓库新增 **Publish GitHub Release** 工作流。它不会自行构建或猜测来源，而是接收一个已经
存在的版本 tag 和成功的 CI run ID，然后执行以下检查：

1. tag 必须符合 `v<major>.<minor>.<patch>`，并且 tag 版本要和 `package.json` 一致。
2. CI run 必须属于 `CI` 工作流，结论为成功，并且 `head_sha` 必须和 tag 指向的提交一致。
3. 从这个 run 下载六个命名 artifact，扁平化后执行 `npm run check:release`。
4. 检查通过后创建 Draft Release，自动写入版本、提交、CI 链接、六个平台下载链接、driver
   Release 下载入口和平台限制。

使用 GitHub 的 **Actions → Publish GitHub Release → Run workflow**，填入 tag 和 CI run ID。
创建 Draft 后先人工检查六个 VSIX、driver Release 链接和说明，再在 Release 页面点击 Publish。
driver runtime 包不在插件仓库重复构建或上传。

## 2. 下载六个平台包

1. 打开仓库的 [Actions → CI](https://github.com/lude2001/lpc-support/actions/workflows/ci.yml)，进入上述成功的 main 运行记录。
2. 在 **Artifacts** 中下载表格所列的六个 artifact，解压出 `.vsix` 文件。例如 `lpc-support-darwin-arm64-0.64.3.vsix` 是 Apple Silicon Mac 的包。
3. 核对六个文件的平台和版本，全部来自同一次 CI，存入该版本的发布目录。
4. 在对应 main 提交上执行下列只读检查。传入只存这六个 VSIX 的目录。保留输出的包和 sidecar SHA-256、提交和运行链接。检查能验证文件内容，不能代替人工核对来源运行。

```powershell
npm run check:release -- <six-package-directory>
```

CI 在每台原生构建机上运行 `npm run check:release -- --target <platform>`，校验清单、锁文件、
变更日志版本、包内身份、目标架构、双语资源和原生校验和，确认冒烟测试使用的二进制与包内文件一致。
本机手动打包前请将历史 VSIX 存放在其他目录，单平台模式要求工作区根目录仅有本次生成的包。

`lpc-support-vsix` 是 **Build and test** job 上传的当前平台副本，发布时使用表格中的六个平台 artifact 即可。

GitHub artifact 保留 14 天，请及时保存完整六包及来源记录。若已过期，应先重新运行 CI，等六个平台全部成功后再准备发布。

## 3. 在 Marketplace 网页逐个更新

1. 使用现有发布者账号登录 [easyCat（ludexiang）管理页面](https://marketplace.visualstudio.com/manage/publishers/ludexiang)。
2. 找到 **LPC[FluffOS]**（`ludexiang.lpc-support`），打开操作菜单中的 **Update**。
3. 每次选择或拖入一个 `.vsix`，点击 **Upload**，等待这次上传完成。
4. 重复 Update / Upload，上传同版本的其余五个平台包。
5. 等待市场校验完成，确认该版本覆盖表格中的全部六个平台，核对版本和用户可见更新日志。

六个包更新同一个扩展条目。完整发布记录应包含版本、源提交、CI 链接，以及每个平台的上传结果。

## 上传中断或缺少平台

- 记录已经成功的平台，继续用同一次 CI 保存的原始 VSIX 补齐剩余平台。
- 已存在的平台 / 版本若被提示重复，先核对市场记录和原发布文件。
- 发布目录混入其他构建、原始包丢失或来源无法确认时，应准备新版本并重新构建完整六包。

## 本地打包与 CI 维护

`npm run package` 构建当前设备平台的 VSIX。六个平台的交付结果以 CI 各自的原生构建和 smoke 为准。

修改 CI 时可用 `actionlint` 核验 YAML，运行 `npm run test:ci-tools` 检查诊断通知交错、文档版本、超时和释放行为。平台打包继续依赖完整的 **Build and test** 验收。

参考：[VS Code 官方发布指南](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-an-extension)、[平台专用扩展](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#platform-specific-extensions)。
