# 0.63 Windows 调试联验记录

2026-12-24，Codex，在 LPC Support `0033ece` 基线上开发。Windows x64，
扩展清单仍为 0.60.0，未发布。仅使用本机回环端口、合成数据以及每轮复制的 FluffOS
testsuite。调试配置、测试目录与临时令牌均由[脚本](../scripts/dap-integration.mjs)生成。
[权限、调用顺序和故障恢复](mcp-debug.md)。

## 驱动矩阵

按对应版本的 [debugger.md](https://github.com/fluffos/fluffos/blob/a8267f91/docs/concepts/general/debugger.md)
和 [DESIGN.md](https://github.com/fluffos/fluffos/blob/a8267f91/src/debugger/DESIGN.md) 核对。
MCP 要求密码、回环监听、明确的 master 准入以及可验证的 PID、进程创建时间和映像。
仅开启编译服务不会启用调试器。

| Windows x64 驱动 | DAP 实测 | lpccp 实测 |
| --- | --- | --- |
| 官方 a8267f91 | 官方 dap-smoke 90/90，独立副本，仅回环 | 该版本无本地扩展，未运行 |
| 自定义 54b9bc19 | 自定义 dap-smoke 96/96，Rust MCP 联验通过 | 命名管道编译、测试、重载及断点协同通过 |
| 缺少配置完成能力 | Rust 模拟能力响应，返回 unsupported_driver | 不推断 |

当前构建在恢复时应答 continue，不发 continued。测试独立观察每秒由游戏循环递增的整数。
断开依赖 FluffOS detach 自动清除断点并恢复 VM。强杀时由驱动检测 TCP 关闭。

## 结果

- C1 通过。实测监听端口关闭、端口由其他 PID 持有、配置不匹配、错误口令、master 拒绝、
  成功连接和重复附加。认证失败后等待驱动解除短期限流。静态查询仍可用。
  附加前核验服务端 TCP 四元组和进程，不向不匹配的监听进程发送认证请求。
- C2 通过。未加载源文件先返回未验证，加载后命中条件断点。第二次命中的日志点只输出一次，
  无暂停。头文件断点定位到头文件。由测试对象调用 recompile_object 原地换程序后再次命中，
  另用受控销毁重载应用修复后也再次命中。没有将已经加载时的 compile-only 当作编译通过。
- C3 通过。校验函数行号、调用方、实参、局部值、全局变量、敏感字段遮盖及 mapping 内数组。
  校验只读算术、拒绝调用、步入、步过、步出、继续和旧代次拒绝。
- C4 通过。曾复现强杀后子进程仍持有连接，显式禁止两个 socket 句柄被继承后通过。
  一次 release 复测从触发中断至心跳增长且新命令完成，强杀 1197 ms、看门狗 1921 ms
  （含 1 秒暂停预算）、stdin EOF 1065 ms、撤权 1137 ms、主动断开 1072 ms、
  取消 993 ms。再次运行无旧断点拦截。开发构建另通过连续 100 次附加、暂停、恢复和断开。
- C5 公开样例的真实驱动部分通过。Codex CLI app-server（0.180.0-alpha.5.1）临时会话，
  连续 3 个干净副本，静态检索得到 1 个候选、5 条引用，第二次受击时实参 103、旧期限 110，
  只读计算得到 113，原测试失败。恢复、修复、重载、重跑后期限 110，109 秒尚未恢复，
  110 秒只恢复一次。单次受击、恢复后受击和两个对象互不影响均通过。无人工传日志或操控调试器。
  客户端调用、样例修改和断言由脚本驱动，未让模型只凭现象自主修改。无已授权的大型游戏
  调试实例，该部分未测。未连接生产。

## 复测

```powershell
npm run check
npm test -- --runInBand
npm run check:rust
npm run test:rust
npm run test:rust-formatter
npm run build:rust
npm run test:rust-smoke
npm run test:mcp-smoke
npm run test:driver-integration -- <driver-dist> <testsuite>
npm run test:dap-smoke -- <driver-dist> <testsuite>
npm run test:ai-workflow -- <driver-dist> <testsuite>
```

最后三项使用可信本机开发构建，最后一项还需 codex.exe。设置 LPC_DAP_CYCLES=100
可在 dap-smoke 追加循环。Rust 工作区 226 项通过。LSP、默认五项 MCP、B1–B5 与格式化回归通过。
Windows x64 VSIX 解包后核对 sidecar SHA-256 与构建结果相同，使用包内二进制复跑
LSP、MCP、DAP 和 Codex 综合场景均通过。包内六项中断恢复耗时 970–2030 ms。
仅完成本机验证。2 小时混合负载、同机 P95 和内存增长对照仍属发布前待测项。
未验证 Windows 以外的驱动连接。回退时先断开并独立确认心跳，再移除授权，已损失的对象状态需重建。
