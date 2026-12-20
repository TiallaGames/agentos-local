#!/usr/bin/env node
import path from 'node:path'
import { activateLicenseKey, deactivateLicense, getLicenseStatus } from '../server/license.js'

const args = process.argv.slice(2)
const cmd = args[0]

function flagValue(name) {
  const idx = args.indexOf(name)
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : null
}

const wsFlag = flagValue('--workspace')
if (wsFlag) {
  process.env.AGENTOS_WORKSPACE_ROOT = path.resolve(wsFlag)
}
const profileFlag = flagValue('--profile')
if (profileFlag) {
  process.env.AGENTOS_PROFILE = profileFlag
}

if (!cmd || cmd === 'mcp') {
  await import('../server/server.js')
} else if (cmd === 'install-codex') {
  const { installCodex } = await import('../server/install-codex.js')
  await installCodex()
} else if (cmd === 'review') {
  if (args.includes('--browser')) {
    const { openReview } = await import('../server/review-launcher.js')
    console.log(JSON.stringify(await openReview({ openBrowser: true })))
  } else {
    const { reviewOutputs } = await import('../server/native-review.js')
    console.log(JSON.stringify(await reviewOutputs(), null, 2))
  }
} else if (cmd === 'ui') {
  const port = Number(flagValue('--port') || process.env.AGENTOS_UI_PORT || 4318)
  const { startReviewUi } = await import('../server/ui.js')
  const server = await startReviewUi({ port })
  const addr = server.address()
  console.log(`AgentOS Local Review UI running at http://127.0.0.1:${addr.port}`)
  console.log(`Workspace: ${process.env.AGENTOS_WORKSPACE_ROOT || process.cwd()}`)
  console.log('Press Ctrl+C to stop.')
} else if (cmd === 'scan') {
  const { outputScan } = await import('../server/outputledger.js')
  const minAgeMinutes = Number(flagValue('--min-age') ?? 0)
  const includeProtected = args.includes('--include-protected')
  const result = await outputScan({ projectPath: '.', minAgeMinutes, includeProtected })
  console.log(JSON.stringify(result, null, 2))
} else if (cmd === 'tool') {
  process.argv = [process.argv[0], process.argv[1], ...args.slice(1)]
  await import('../server/cli.js')
} else if (cmd === 'license') {
  const sub = args[1] || 'status'
  if (sub === 'status') {
    console.log(JSON.stringify(await getLicenseStatus(), null, 2))
  } else if (sub === 'activate') {
    const key = args[2]
    if (!key) throw new Error('Usage: agentos-local license activate <AOS1...>')
    console.log(JSON.stringify(await activateLicenseKey(key), null, 2))
  } else if (sub === 'deactivate') {
    console.log(JSON.stringify(await deactivateLicense(), null, 2))
  } else {
    throw new Error(`Unknown license command: ${sub}`)
  }
} else if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
  console.log(`AgentOS Local v0.6.0 — Delivery-Aware AI Workspace Guard

Usage:
  agentos-local [mcp] [--profile delivery|full] [--workspace <dir>]
  agentos-local ui [--port 4318] [--workspace <dir>]
  agentos-local review [--workspace <dir>] [--browser]
  agentos-local install-codex
  agentos-local scan [--min-age 0] [--include-protected] [--workspace <dir>]
  agentos-local tool <tool_name> '<json>'
  agentos-local license <status|activate <key>|deactivate>
`)
} else {
  // Backwards-compatible direct tool invocation
  process.argv = [process.argv[0], process.argv[1], ...args]
  await import('../server/cli.js')
}
