# 0.61 首个 PR · A2 静态查询基准

2026-12-24 在 Windows x64 上用 [公开样例](../test/ai-query/) 核对了源码位置和预期语义。
基线为 `32e8cd6` 的 Rust 代码，`3fb78c4` 仅增加文档。重构前后使用默认启动的 release 二进制，
通过 stdio 重建索引，五个文件均从磁盘读取，无需打开编辑器或启动驱动。
模拟 efun 配置为 `/simul_efun`，诊断语言为默认英文。

## 人工可核对的预期

表中输入均在 `player.c`。行、列从 1 开始，列按 UTF-16 计，结束列不包含在范围内。
第 6 行的 🕒 占两个代码单元。[断言脚本](../scripts/query-baseline.mjs) 负责转换 LSP 坐标，
按文件 URI 排序后比较无序结果。以下各项在重构前后均通过。

| 查询 | 输入 | 预期 |
| --- | --- | --- |
| 继承定义 | 6:26 | `base.c` 第 2 行 [5, 22) |
| 宏定义 | 6:44 | `rules.h` 第 1 行 [9, 19) |
| 模拟 efun 定义 | 6:59 | `simul_efun.c` 第 1 行 [5, 15) |
| 同名遮蔽 | 8:23 | 仅本文件第 4 行 [5, 13) |
| 动态调用 | 10:33 | 仅定位到参数 `method`，第 9 行 [38, 44)，无法确定运行时目标 |
| 引用 | 6:26 | 本文件第 6 行 [24, 41)，包含声明时另有继承定义，均只出现一次 |
| 悬停 | 6:26 | 第 6 行 [24, 41)，签名 `int recovery_deadline(int now)`，文档“恢复期限。” |
| 符号 | `priority` | `base.c` 和 `player.c` 各一个函数，均在第 4 行 [5, 13) |
| 项目诊断 | 整个样例 | 仅 `broken.c` 第 1 行 [24, 25)，错误级别，`syntax-error`，缺少分号 |
| 空结果 | 3:1、`absent_a2_symbol`、单文件 `player.c` | 定义和引用为空，悬停为 null，符号及单文件诊断为空 |

## 复测与限制

1. 执行 `npm run build:rust` 和 `npm run test:rust-smoke`。原有场景完成后应出现 `A2 saved-file LSP baseline passed.`。
2. 执行 `npm run test:rust`。其中 `queries_saved_a2_fixture_without_open_documents_or_snapshot_rebuilds`
   直接调用 Rust 库，两轮查询后快照构建计数保持不变。该断言不衡量索引遍历成本。
3. 在 6:59 请求引用时，原版漏掉本文件第 6 行 [56, 66) 的模拟 efun 调用。第三个 PR 已修复，
   LSP 和 MCP 均断言排除声明后只返回该调用，并在 Rust 层验证同名遮蔽。

本次只建立 LSP 和共享库基准。MCP、非法输入、客户端接入及跨平台实测仍待验证，[A2](ai-development-roadmap.md) 保持未勾选。
