# Attach an editor to FluffOS / 在编辑器中附加 FluffOS

Use a trusted local Windows workspace and an isolated disposable driver. Follow
[the local grant and heartbeat setup](mcp-debug.md). Start the editor with
`LPC_MCP_AUTH_FILE` in its process environment. No driver or permission is needed for editing.

仅限受信任的 Windows 本机工作区与隔离开发服。先按[调试授权说明](mcp-debug.md)设置驱动、
master、外部授权文件与每秒心跳。确保编辑器主进程继承了 `LPC_MCP_AUTH_FILE`。
编辑与静态分析不需要运行驱动。

1. Disconnect the AI via `lpc_disconnect`. Verify the heartbeat before switching clients.
   AI 先断开并确认心跳恢复。不要抢占已有调试会话。
2. Choose **Run and Debug → create a launch.json file → LPC (FluffOS)** in the folder
   matching the grant. 在对应的项目根下创建配置，多根工作区必须选择正确的文件夹。
   Replace `dev` with the authorized alias. Never enter credentials, IP or port here.
   将 dev 改为已批准的别名，勿在项目中填写口令、地址或端口。

```json
{
  "version": "0.2.0",
  "configurations": [
    { "type": "lpc", "request": "attach", "name": "FluffOS", "instance": "dev" }
  ]
}
```

3. Set breakpoints in saved .c, .lpc or .h files under allowed directories. Press F5.
   Stops suspend the entire driver. Use Call Stack, Variables, Watch, hover, stepping,
   exception filters and Continue. Only read-only expressions are accepted.
   在授权目录内已保存的文件中设置断点。暂停会冻结整个驱动，默认最多 30 秒。
   可查看调用栈和变量，监视只读表达式，单步、继续或选择异常中断。
4. **Loaded LPC Objects** lists 50 entries per page. Use filter, previous, next and
   refresh. Select an object to open its local program. 在“已加载的 LPC 对象”中按路径筛选、
   翻页或刷新，点击跳转。没有本地副本时显示提示，不在其他根中猜测同名文件。
5. Disconnect and confirm heartbeat. Reattach the AI and reapply desired breakpoints.
   断开后确认心跳，AI 重新附加并重设断点。驱动会清空旧会话断点。

## Recovery / 故障恢复

- Busy or identity mismatch: release the old session, check the executable, PID and
  creation time. 占用时请等待原会话退出。每次驱动重启都需要更新授权身份。
- Closed port or unsupported driver: use a DAP-capable build with password and loopback
  listener. 旧版驱动或端口关闭不影响编辑。不要通过关闭认证处理连接错误。
- On heartbeat failure verify a harmless command and rebuild the disposable instance
  if necessary. 心跳未恢复时立即独立检查开发服，必要时重建隔离实例。
- Before upgrade or disable, detach first. Install the matching platform VSIX, reload
  the editor and recheck the MCP binary path. To disable remove the external debug
  grant, then remove the launch entry. 升级前断开，安装匹配平台的 VSIX、重载窗口并重新核对
  MCP 二进制位置。禁用时撤销外部调试授权，再删除启动项。
