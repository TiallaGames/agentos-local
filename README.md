# AgentOS Local

![AgentOS Local — Delivery-Aware AI Workspace Guard](https://tialla.org/agentos/og.png)

**Stop guessing which AI-generated files you can delete.**

Your AI agent classifies real deliverables vs. disposable clutter before delivery. Review once in a local visual UI, quarantine safely, and restore anytime.

[Official Site & Pro](https://tialla.org/agentos/) · [Hosted Remote MCP](https://tialla.org/agentos/mcp) · [Releases](https://github.com/TiallaGames/agentos-local/releases) · [MCPScope Security Audit](https://tialla.org/mcpscope/)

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

```bash
git clone https://github.com/TiallaGames/agentos-local.git
cd agentos-local

# 1. Run a strictly read-only scan on any project workspace
node bin/agentos-local.js scan --workspace /path/to/your/project

# 2. Launch the Local Visual Review & Quarantine Dashboard (http://127.0.0.1:4318)
node bin/agentos-local.js ui --workspace /path/to/your/project

# 3. Run full 12-suite verification tests (zero npm/pip installs required)
npm test
```

### Connect to Claude Code / Cursor / Kimi / Antigravity / LATIA-Agent

**Option A — Lean Delivery Profile (`--profile delivery`, 8 tools, ~1,499 tokens/turn):**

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

**Option B — Full Suite (`--profile full`, 19 tools, ~3,163 tokens/turn)** — includes `TaskLedger`, `EvidencePack`, `EnvDoctor`, zero-dep `ArtifactQA`, and `AgentReceipt`.

**Option C — Zero-Install Hosted Remote MCP (ArtifactQA + HTTP Receipt Verifier + Policy Templates):**

```bash
claude mcp add --transport http agentos-cloud https://tialla.org/agentos/mcp
```

---

## Free Open Core vs. Pro

Core safety is **never** behind a paywall.

| Capability | Free Open Core (MIT) | Founding Pro ($29 one-time · 1-Yr Updates) | Team 5-Seat ($79 one-time · 1-Yr Updates) |
| --- | :---: | :---: | :---: |
| All 19 MCP tools & `--profile delivery` | ✅ | ✅ | ✅ |
| Single-workspace Local Visual Review UI | ✅ | ✅ | ✅ |
| Reversible Quarantine, Partial Restore & Guarded Purge | ✅ | ✅ | ✅ |
| Zero-dep `.pptx` / `.xlsx` / `.pdf` ArtifactQA | ✅ | ✅ | ✅ |
| JSON & Markdown Delivery Handoff Reports | ✅ | ✅ | ✅ |
| **Multi-Workspace Portfolio Hub** (monitor unlimited projects) | — | ✅ | ✅ (5 seats) |
| **Branded Standalone HTML Delivery Certificates** | — | ✅ | ✅ |
| **Custom Protection & Retention Policies (`.agentos/policy.json`)** | — | ✅ | ✅ |
| **100% Offline Ed25519 License Key** (zero telemetry) | — | ✅ | ✅ |

Activate an offline key anytime:

```bash
node bin/agentos-local.js license activate AOS1.<your-key>
```

Get a Founding Pro or Team license at [https://tialla.org/agentos/#pricing](https://tialla.org/agentos/#pricing).

---

## Honest Security & Safety Boundaries

- **Quarantine does not free disk space** until you run a separate, explicitly confirmed `output_purge`.
- **Permanent purge is irreversible** — never treat quarantine approval as purge approval.
- **`ttlHours` is ledger metadata only**; there is no silent background auto-delete daemon.
- **`approvalDigest` binds plan contents & SHA-256 fingerprints**, but is not cryptographic human authentication — use the Local Visual Review UI (`agentos-local ui`) or explicit chat review before approving execution.
- **`readyForDelivery` indicates classification completeness only**; it does not guarantee functional tests, visual rendering, or commercial sign-off.
- **Local-first by default**: your files and paths never leave your machine. Offline Pro keys are verified locally using the embedded Ed25519 public key in `server/license.js`.
- **Automated CI verification**: our hosted endpoint `https://tialla.org/agentos/mcp` is continuously audited via [`TiallaGames/mcpscope@v1`](https://github.com/TiallaGames/mcpscope) in `.github/workflows/mcp-audit.yml`.

---

## License

MIT License — see [LICENSE](LICENSE). Built by **TIALLA** ([tialla.org/agentos](https://tialla.org/agentos/)).
