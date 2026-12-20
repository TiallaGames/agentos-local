---
name: agentos-local
description: 当需要跨会话恢复任务、保存真实检查点、复用长文证据、验证 Node/Python 环境、验收 PPTX/XLSX/PDF、进行只读操作回读，或在交付前分类、记录、扫描、隔离和恢复 AI 产出文件时使用。尤其适合避免重复调查、误删交付物、遗忘一次性测试文件，或把未执行的测试写成通过。
---

# AgentOS 本地工具

这些工具在当前工作区真实执行并持久化结果。优先使用 MCP 工具，不要重新实现相同功能，也不要返回模拟数据冒充真实结果。

## 默认工作方式

- Codex / Claude Code 通过 `Stop` 回调追加一次收尾提示。按提示调用 MCP `output_finalize`，它会自动发起宿主原生勾选表单，不需要再调用 `output_review`。用户取消后正常结束，不反复请求，不改为打开浏览器。回调必须经宿主审核启用；不得伪造生命周期事件。
- 先按用途判断文件。用户要求维护的项目源码用 `source + protected`；用于验证、排错和一次性清理的脚本、截图、扫描清单、清理报告用 `test/scratch/log`。不要因为扩展名是 `.ps1/.js/.py/.md/.json` 就永久保护，不额外生成交付报告。
- 不删除或清空以前的登记。用户在界面选择“稍后处理”后，项目持续积累；“保留”项目不得进入批量清理。内容发生变化时需重新登记、审核。
- 持久运行记录只写入 `.agentos/`。不要生成额外清理脚本或报告。用户要求再次审核时调用 `output_review` 展示精简列表，支持保留、延期和经二次确认的隔离。旧宿主不支持原生表单时在会话内展示工具返回的列表并等待选择，不能静默授权；外部页面仅在用户明确要求时使用 `review --browser` 打开。

1. **跨对话开始或继续任务**：先 `taskledger_list` 找到任务，再 `taskledger_resume`。根据恢复包中的文件哈希状态决定是否需要重读文件，不要默认重新调查整个项目。
2. **任务目标、决定或下一步发生变化**：调用 `taskledger_checkpoint`。登记关键文件，记录已经真实执行的命令和测试。单项进展用 `taskledger_event` 追加，不必每次重建完整检查点。
3. **读取过长网页或文档**：只把实际读到的内容交给 `evidence_ingest` 入库一次。后续问题用 `evidence_pack`，按预算取回原文片段、来源、内容哈希和使用边界。`evidence_list` 只列来源，不带出全文。
4. **修复环境后**：`env_diagnose` 读取真实版本与项目清单；`env_verify` 只允许 `lint`、`build`、`test`、`pytest`。报告结果必须与实际退出码一致。
5. **验收交付文件**：`artifact_qa` 支持真实 `.pptx`、`.xlsx`、`.pdf`。报告中的 `limitations` 必须保留；未渲染时不能声称视觉布局、遮挡或字体替换已经通过。
6. **确认操作已经发生**：`receipt_verify` 只读检查文件、SHA-256、HTTP 状态和 JSON 字段。只有全部断言通过才能报告 `confirmed`；失败时先查看具体断言，不要盲目重放写操作。
7. **每次交付文件前**：调用一次 `output_finalize`，由 Agent 自己批量提交每个文件或目录的 `kind`、`disposition` 和具体依据。真实交付物标为 `deliverable + protected`，源文件为 `source + protected`，一次性 QA、测试和 scratch 产出可标为 `disposable`，无法确定的标为 `review`，不得猜测。
8. **理解交付分流结果**：`deliverables` 是可交付清单，`cleanupCandidates` 是可清理清单，`review` 和 `rejected` 必须继续核实。默认返回的 `cleanupPlan` 只是哈希绑定的隔离计划，原文件尚未移动。`readyForDelivery` 只表示分类完整，不代表测试、内容质量或商业验收已通过。
9. **需要一键隔离时**：向用户展示 `cleanupPlan` 中的路径、大小和拒绝项并取得明确确认，再把对应 `planId` 与 `approvalDigest` 交给 `output_clean`。隔离只是移动到 `.agentos/quarantine`，不会立即释放空间。
10. **持续产生文件时**：可用 `output_track` 单独补充登记；任务结束或用户询问磁盘占用时，用 `output_scan` 只读扫描，用 `output_list` 查看台账。扫描结果只是建议，不代表可以删除。
11. **需要释放空间时**：先用 `output_restore` 验证可恢复性；确需永久清除时，使用 `output_purge` 默认 dry-run 生成到期项目计划，展示清单并取得另一次明确确认。永久清除不可撤销，不要把隔离确认当作永久清除确认。

## 工具速查

| 工具 | 用途 |
| --- | --- |
| `taskledger_checkpoint` | 保存目标、下一步、决定、命令、测试和文件哈希 |
| `taskledger_resume` | 按 Token 预算恢复并重新校验文件 |
| `taskledger_event` | 追加单项真实进展或阻塞 |
| `taskledger_list` | 查找已有任务 |
| `evidence_ingest` | 将已读取材料全文落盘并索引 |
| `evidence_pack` | 按问题检索相关原文片段 |
| `evidence_list` | 查看已入库来源 |
| `env_diagnose` | 读取真实运行时和清单，匹配日志错误 |
| `env_verify` | 执行允许列表中的真实验证命令 |
| `artifact_qa` | 解析真实 Office/PDF 文件并保存报告 |
| `receipt_verify` | 生成逐项断言的只读操作回执 |
| `output_finalize` | 交付前由 Agent 批量分类并生成隔离计划 |
| `output_review` | 宿主内勾选列表，保存保留/延期决定，二次确认后隔离 |
| `output_track` | 单独登记产出来源、类型、保留策略与内容指纹 |
| `output_scan` | 只读扫描候选并汇总大小和保留建议 |
| `output_clean` | 执行经用户确认的可恢复隔离计划 |
| `output_restore` | 恢复隔离项目，拒绝覆盖原位置新内容 |
| `output_purge` | 生成并执行到期隔离项目的永久清除计划 |
| `output_list` | 查看产出台账、状态、体积和最近隔离批次 |

## 数据与安全边界

- 默认数据目录为工作区 `.agentos/`；任务、证据、环境验证、文件报告、回执和产出台账都在这里持久化。不要将其当作临时缓存删除。
- 所有文件路径必须位于当前工作区。不要导入密码、令牌、私密环境变量或无关个人数据。
- EvidencePack 不主动抓取 URL；`source` 是调用者提供的可核验来源标识。
- ArtifactQA 做结构、关系、公式和文本检查；视觉渲染尚未接入。
- AgentReceipt 的 HTTP 操作只有 GET，响应上限 1 MB；不会执行 POST、PUT、DELETE 或自动修复。
- OutputLedger 硬保护 `.git`、凭据目录、`.env`、项目清单和锁文件；符号链接、工作区外路径及自有数据目录不能进入清理计划。
- `ttlHours` 只是台账元数据，不是自动删除计时器；没有自动定时清理。
- `approvalDigest` 将计划与路径、隔离位置和内容指纹绑定，但不是用户身份验证。Agent 技术上也能传入摘要，因此必须先向用户展示计划并取得明确确认，不能自行代替用户批准。
- 永久清除会逐项保存状态；若中途失败，报告已清除数量，不假装整批回滚。只有隔离阶段会尝试回滚。
- 工具失败时返回实际错误。先修复输入或环境，再重试；不要声称已经完成。
