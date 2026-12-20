# AgentOS Local

![AgentOS Local — Delivery-Aware AI Workspace Guard](https://tialla.org/agentos/og.png)

**Stop guessing which AI-generated files you can delete.**

Your AI agent classifies real deliverables vs. disposable clutter before delivery. Review once in a local visual UI, quarantine safely, and restore anytime.

[Official site & TIALLA account](https://tialla.org/agentos/) · [Hosted Remote MCP](https://tialla.org/agentos/mcp) · [Releases](https://github.com/TiallaGames/agentos-local/releases) · [MCPScope Security Audit](https://tialla.org/mcpscope/)

[![MCPScope CI Audit](https://github.com/TiallaGames/agentos-local/actions/workflows/mcp-audit.yml/badge.svg)](https://github.com/TiallaGames/agentos-local/actions/workflows/mcp-audit.yml)

---

## Why AgentOS Local?

Coding and general AI agents (Claude Code, Cursor, Windsurf, Kimi Code, Antigravity, LATIA-Agent) constantly leave behind test artifacts, temporary scripts, screenshots, cache folders, and scratch logs mixed right alongside real deliverables.

Disk cleaners only guess by filename after the fact. **AgentOS Local** shifts cleanup to **before delivery**:

1. **Pre-delivery classification (`output_finalize`)**: The agent declares each file's role (`deliverable`, `source`, `test`, `cache`, `log`, `scratch`, `unknown`) and rationale. Deliverables and source files are **force-protected**. Unknown files default to **`review`** — never auto-deleted.
2. **Local Visual Review UI (`agentos-local ui`)**: Inspect deliverables, review queues, and disposable candidates in a clean `127.0.0.1` local dashboard with real human-in-the-loop approval modals.
3. **Two-phase reversible quarantine (`output_clean` → `output_restore`)**: Every cleanup plan binds exact paths and SHA-256 content fingerprints. Files move into `.agentos/quarantine` first (never permanent deletion). Restoring refuses to overwrite any new file at the original path.
4. **Separate irreversible purge (`output_purge`)**: Permanent disk reclamation requires a separate dry-run preview and explicit confirmation.
5. **Zero external dependencies, cross-platform (Windows / macOS / Linux)**: Pure Node.js 20+ (`>=20`), including zero-dep structural **ArtifactQA** for `.pptx`, `.xlsx`, and `.pdf` deliverables, cross-session **TaskLedger** checkpoints, **EvidencePack** token-budgeted citations, **EnvDoctor**, and **AgentReceipt** read-only assertions.

---

## Real Internal Workspace Benchmark (2026-12-19, Read-Only)

Measured strictly read-only (`agentos-local scan --min-age 0`, zero files moved or deleted) on two internal multi-agent development workspaces:

| Internal Workspace | Entries Scanned | Candidates Flagged | Reviewable Volume | Deliverables Misclassified as `disposable` |
| --- | ---: | ---: | ---: | ---: |
| Multi-project dev root (`TIALLA`) | 5,000 | 13 folders/files (`Logs`, `Temp`, `tmp`) | **786.47 MB** | **0** |
| Electron + C# Agent repo (`LATIA-Agent`) | 5,000 | 3 folders (`.cache`, `logs`, `.build-temp`) | **1,739.14 MB** | **0** |

*Note: These figures come from internal read-only scans on our own workspaces — not customer testimonials or guaranteed savings. All uncertain folders were placed in `review` for human confirmation rather than `disposable`.*

---

## Quick Start (Zero Dependencies · Node.js 20+)

### Codex / Claude Code 会话内精简审核（0.6.0）

运行 `node bin/agentos-local.js install-codex` 安装或更新本地插件。在 Codex 的 **Settings > Hooks** 审核插件的 `SessionStart` 与 `Stop` 回调。宿主要求对新回调及其代码更新重新审核，安装本身不等于回调已经启用。已启用后会按以下流程运行。

1. AI 准备结束任务时，插件追加一次固定收尾问题，要求登记本轮文件用途、清理建议和依据。不读取或复制完整聊天记录，不新建清理脚本。
2. AI 调用 `output_finalize`，附带回调给出的 `sessionId` 和 `turnId`。只读任务用 `items: []` 与 `noOutputsReason`，无需伪造文件。
3. MCP `output_finalize` 登记后使用宿主的原生表单展示路径、大小与建议，每页最多 20 项，默认不勾选。可批量保留、延期或隔离；隔离另弹一次确认。不支持表单的宿主返回会话内列表，绝不自动打开浏览器。未处理记录持续累计，文件变化后需重新登记审核。
4. 隔离、恢复与永久清除均使用插件内置操作。永久清除仍需单独确认。插件不会让 AI 生成 `.ps1`、`.bat` 或 Python 清理脚本，也不会因登记完成而自动删除。

用户要求重新审核时调用 MCP `output_review`。取消或跳过不会导致任务报错，延期记录会保留。永久清除另用原生表单输入“永久删除”确认，不与隔离混在一起。CLI `review` 只显示精简列表；只有明确运行 `review --browser` 才打开旧页面。Claude Code 可通过 `claude --plugin-dir /path/to/agentos-local` 加载；仓库同时包含原生 Claude 插件清单、MCP 与 Hooks。具体表单样式由宿主决定。

`source` 指用户要维护的项目源码。一次性 QA 脚本、排错脚本、截图、清理清单和审计报告按实际用途登记为 `test`、`scratch` 或 `log`，不因扩展名是代码或文档而永久保护。最新安装包及用户需要的交付物保持保护。运行记录集中在 `.agentos/`，无需在项目里再生成清理报告。

```bash
git clone https://github.com/TiallaGames/agentos-local.git
cd agentos-local

# 1. Run a strictly read-only scan on any project workspace
node bin/agentos-local.js scan --workspace /path/to/your/project

# 2. Print the compact queue; use the MCP output_review tool for native host UI
node bin/agentos-local.js review --workspace /path/to/your/project

# 3. Run full 12-suite verification tests (zero npm/pip installs required)
npm test
```

### Connect to Claude Code / Cursor / Kimi / Antigravity / LATIA-Agent

**Option A — Lean Delivery Profile (`--profile delivery`, 9 tools):**

```json
{
  "mcpServers": {
    "agentos-local": {
      "command": "node",
      "args": ["/path/to/agentos-local/bin/agentos-local.js", "mcp", "--profile", "delivery"],
      "env": {
        "AGENTOS_WORKSPACE_ROOT": "/path/to/your/project"
      }
    }
  }
}
```

**Option B — Full Suite (`--profile full`, 20 tools)** — includes `TaskLedger`, `EvidencePack`, `EnvDoctor`, zero-dep `ArtifactQA`, and `AgentReceipt`.

**Option C — Zero-Install Hosted Remote MCP (ArtifactQA + HTTP Receipt Verifier + Policy Templates):**

```bash
claude mcp add --transport http agentos-cloud https://tialla.org/agentos/mcp
```

---

## Free local tools and optional hosted reviews

Core safety is **never** behind a paywall.

Local output tracking, cumulative review, quarantine and recovery remain free. Local model and BYOK requests are not metered by AgentOS; your provider may charge separately.

Verified [TIALLA accounts](https://tialla.org/agentos/#account) share hosted review allowance across devices:

| Hosted plan | Allowance | Price |
| --- | --- | --- |
| Free | 20 reviews per UTC calendar month | Free |
| Pro | 100 additional reviews per paid monthly period; unused period allowance expires | CNY 19 or USD 3 / month |
| Review pack | 50 non-expiring reviews; no automatic renewal | CNY 9.90 or USD 1.50 once |

Only successful hosted classifications consume a review. Idempotent retries do not double-charge; failures, cancellation and timeouts release reservations. The hosted form sends only the relative paths and purpose notes you explicitly submit. Results are stored in your TIALLA account. It never deletes local files. Purchase availability follows current inference capacity and the account's regional offer.

Hosted Pro is distinct from legacy offline Pro/Team licenses. Existing offline keys remain supported under their original terms; the old checkout is closed. Legacy portfolio, custom policy and HTML certificate features continue to use the offline license. Hosted review subscriptions do not unlock these separate legacy features.

Activate an offline key anytime:

```bash
node bin/agentos-local.js license activate AOS1.<your-key>
```

See [current pricing and service terms](https://tialla.org/agentos/#pricing). Subscription cancellation and invoice management use the TIALLA account's billing portal.

---

## Honest Security & Safety Boundaries

- **Quarantine does not free disk space** until you run a separate, explicitly confirmed `output_purge`.
- **Permanent purge is irreversible** — never treat quarantine approval as purge approval.
- **`ttlHours` is ledger metadata only**; there is no silent background auto-delete daemon.
- **`approvalDigest` binds plan contents & SHA-256 fingerprints**, but is not cryptographic human authentication — use the Local Visual Review UI (`agentos-local ui`) or explicit chat review before approving execution.
- **`readyForDelivery` indicates classification completeness only**; it does not guarantee functional tests, visual rendering, or commercial sign-off.
- **Local-first by default**: local tools do not upload workspace files. Using a cloud model or the optional hosted review sends the selected request context or explicitly submitted metadata to that service. Offline Pro keys are verified locally using the embedded public key in `server/license.js`.
- **Automated CI verification**: our hosted endpoint `https://tialla.org/agentos/mcp` is continuously audited via [`TiallaGames/mcpscope@v1`](https://github.com/TiallaGames/mcpscope) in `.github/workflows/mcp-audit.yml`.

---

## License

MIT License — see [LICENSE](LICENSE). Built by **TIALLA** ([tialla.org/agentos](https://tialla.org/agentos/)).
