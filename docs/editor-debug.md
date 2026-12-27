# Editor debug attach / 编辑器调试附加

The editor debug adapter reuses the current project's driver configuration. No `LPC_MCP_AUTH_FILE` or separate grant file is required. Start the driver with the existing VS Code command or project launcher, then attach using the project instance.

编辑器调试适配器复用当前项目的 driver 配置。不需要 `LPC_MCP_AUTH_FILE` 或单独授权文件。使用现有 VS Code 命令或项目启动器运行 driver，然后通过项目实例附加。

The driver must expose a loopback DAP endpoint and a protected debugger password. Keep the debugger address on `127.0.0.1`. The MCP and editor adapters use the same project root and config path.

driver 必须暴露回环 DAP 端点并配置调试密码。调试地址保持为 `127.0.0.1`。MCP 和编辑器适配器使用相同的项目根目录与配置路径。

Disconnect before switching clients. A breakpoint pauses the entire driver. After disconnect, verify the project's heartbeat or a harmless command before continuing work.

切换客户端前先断开。断点会暂停整个驱动。断开后先核对项目心跳或执行无副作用命令，再继续工作。
