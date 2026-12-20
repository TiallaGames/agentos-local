import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('原生勾选表单：延期、取消、隔离、指纹变化与永久清除确认', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'agentos-native-'))
  process.env.AGENTOS_WORKSPACE_ROOT = workspace
  process.env.AGENTOS_DATA_DIR = path.join(workspace, '.agentos')
  const ledger = await import('../server/outputledger.js')
  const { reviewOutputs, approvePlan } = await import('../server/native-review.js')
  async function track(name) {
    await fs.writeFile(path.join(workspace, name), 'temporary fixture')
    await ledger.outputTrack({ path: name, kind: 'test', disposition: 'disposable', reason: '一次性测试夹具' })
  }
  try {
    await track('native.tmp')
    let firstForm
    await reviewOutputs({}, { elicit: async form => {
      firstForm = form
      return { action: 'accept', content: { operation: 'defer', item_0: true } }
    } })
    assert.equal(firstForm.mode, 'form')
    assert.equal(firstForm.requestedSchema.properties.item_0.default, false)
    assert.equal((await ledger.outputReview()).deferredCount, 1)
    let round = 0
    const cancelled = await reviewOutputs({}, { elicit: async () => ++round === 1
      ? { action: 'accept', content: { operation: 'quarantine', item_0: true } } : { action: 'cancel' } })
    assert.equal(cancelled.status, 'cancelled')
    assert.equal((await ledger.outputReview()).deferredCount, 1)
    assert.equal(await fs.readFile(path.join(workspace, 'native.tmp'), 'utf8'), 'temporary fixture')
    round = 0
    const isolated = await reviewOutputs({}, { elicit: async () => ++round === 1
      ? { action: 'accept', content: { operation: 'quarantine', item_0: true } } : { action: 'accept', content: { confirm: true } } })
    assert.equal(isolated.status, 'quarantined')
    await assert.rejects(fs.stat(path.join(workspace, 'native.tmp')), { code: 'ENOENT' })
    const purge = await ledger.outputPurge({ batchIds: [isolated.result.batchId], olderThanDays: 0 })
    assert.equal((await approvePlan('output_purge', { dryRun: false, planId: purge.planId, approvalDigest: purge.approvalDigest })).executed, false)
    assert.equal((await approvePlan('output_purge', { dryRun: false, planId: purge.planId, approvalDigest: purge.approvalDigest },
      { elicit: async () => ({ action: 'accept', content: { confirm: true } }) })).executed, false)
    const removed = await approvePlan('output_purge', { dryRun: false, planId: purge.planId, approvalDigest: purge.approvalDigest },
      { elicit: async () => ({ action: 'accept', content: { confirmation: '永久删除' } }) })
    assert.equal(removed.purged, 1)
    await track('changed.tmp')
    const refused = await reviewOutputs({}, { elicit: async () => {
      await fs.writeFile(path.join(workspace, 'changed.tmp'), 'changed since displayed')
      return { action: 'accept', content: { operation: 'quarantine', item_0: true } }
    } })
    assert.equal(refused.status, 'blocked')
    assert.equal(await fs.readFile(path.join(workspace, 'changed.tmp'), 'utf8'), 'changed since displayed')
    const inline = await reviewOutputs()
    assert.equal(inline.mode, 'inline-list')
    assert.equal(inline.status, 'review-required')
  } finally { await fs.rm(workspace, { recursive: true, force: true }) }
})

test('双向 MCP：自动弹表单、等待时响应 ping、用户取消和无表单宿主降级', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'agentos-protocol-'))
  const executable = fileURLToPath(new URL('../bin/agentos-local.js', import.meta.url))
  const children = []
  function client(capabilities, onForm) {
    const child = spawn(process.execPath, [executable, 'mcp'], { cwd: workspace,
      env: { ...process.env, AGENTOS_WORKSPACE_ROOT: workspace, AGENTOS_DATA_DIR: path.join(workspace, '.agentos') }, stdio: ['pipe','pipe','pipe'] })
    children.push(child)
    const pending = new Map(); let serial = 0; let buffer = ''
    const send = value => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n')
    const call = (method, params) => {
      const id = ++serial
      return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); send({ id, method, params }) })
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      buffer += chunk; const lines = buffer.split('\n'); buffer = lines.pop()
      for (const line of lines.filter(Boolean)) {
        const value = JSON.parse(line)
        if (value.method === 'elicitation/create') {
          Promise.resolve(onForm?.(value, { call, send, currentId: serial })).then(result => { if (result) send({ id: value.id, result }) })
        } else if (pending.has(value.id)) {
          const handler = pending.get(value.id); pending.delete(value.id)
          value.error ? handler.reject(new Error(value.error.message)) : handler.resolve(value.result)
        }
      }
    })
    child.once('exit', () => { for (const handler of pending.values()) handler.reject(new Error('Server exited')); pending.clear() })
    return { child, call, init: () => call('initialize', { protocolVersion: '2025-11-25', capabilities, clientInfo: { name: 'native-form-test', version: '1' } }) }
  }
  try {
    await fs.writeFile(path.join(workspace, 'protocol.tmp'), 'fixture')
    let forms = 0
    const native = client({ elicitation: { form: {} } }, async (_form, { call }) => {
      forms++
      assert.deepEqual(await call('ping', {}), {})
      return { action: 'accept', content: { operation: 'defer', item_0: true } }
    })
    await native.init()
    const saved = await native.call('tools/call', { name: 'output_finalize', arguments: { prepareCleanup: false,
      items: [{ path: 'protocol.tmp', kind: 'test', disposition: 'disposable', reason: '协议测试' }] } })
    assert.equal(saved.isError, false)
    assert.equal(saved.structuredContent.review.status, 'deferred')
    assert.equal(forms, 1)
    let queuedResult
    const queued = client({ elicitation: { form: {} } }, async (_form, { call, send, currentId }) => {
      const pending = call('tools/call', { name: 'output_track', arguments: { path: 'does-not-exist.tmp', kind: 'test', disposition: 'disposable', reason: '应在排队时取消' } })
      send({ method: 'notifications/cancelled', params: { requestId: currentId + 1 } })
      queuedResult = pending
      return { action: 'cancel' }
    })
    await queued.init()
    await queued.call('tools/call', { name: 'output_review', arguments: {} })
    assert.equal((await queuedResult).structuredContent.status, 'cancelled')
    const cancelled = client({ elicitation: { form: {} } }, (_form, { send, currentId }) => {
      send({ method: 'notifications/cancelled', params: { requestId: currentId } })
    })
    await cancelled.init()
    const stopped = await cancelled.call('tools/call', { name: 'output_review', arguments: {} })
    assert.equal(stopped.isError, false)
    assert.equal(stopped.structuredContent.status, 'cancelled')
    const legacy = client({}, () => assert.fail('不支持表单的宿主不应收到表单请求'))
    await legacy.init()
    const fallback = await legacy.call('tools/call', { name: 'output_review', arguments: {} })
    assert.equal(fallback.structuredContent.mode, 'inline-list')
    const forged = await legacy.call('tools/call', { name: 'output_clean', arguments: { dryRun: false, planId: 'forged', approvalDigest: 'forged', approved: true } })
    assert.equal(forged.structuredContent.executed, false)
    assert.equal(await fs.readFile(path.join(workspace, 'protocol.tmp'), 'utf8'), 'fixture')
  } finally {
    for (const child of children) child.kill()
    await Promise.all(children.map(child => child.exitCode !== null ? Promise.resolve() : new Promise(resolve => child.once('exit', resolve))))
    await fs.rm(workspace, { recursive: true, force: true })
  }
})

test('Codex 与 Claude 的通用回调命令均能加载，Claude 收尾不循环', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'agentos-hooks-'))
  const root = fileURLToPath(new URL('..', import.meta.url))
  const config = JSON.parse(await fs.readFile(path.join(root, 'hooks/hooks.json'), 'utf8'))
  const command = config.hooks.Stop[0].hooks[0].command
  const script = command.slice(command.indexOf('"') + 1, command.lastIndexOf('"'))
  try {
    for (const variable of ['PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT']) {
      const env = { ...process.env }; delete env.PLUGIN_ROOT; delete env.CLAUDE_PLUGIN_ROOT; env[variable] = root
      const run = event => JSON.parse(execFileSync(process.execPath, ['--input-type=commonjs', '-e', script], {
        cwd: workspace, env, input: JSON.stringify({ cwd: workspace, session_id: 'session-' + variable, ...event }), encoding: 'utf8' }))
      assert.equal(run({ hook_event_name: 'SessionStart' }).hookSpecificOutput.additionalContext.includes('不要自动打开外部网页'), true)
      const stop = run({ hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'done' })
      assert.equal(stop.decision, 'block')
      assert.equal(stop.reason.includes('output_finalize'), true)
      assert.deepEqual(run({ hook_event_name: 'Stop', stop_hook_active: true, last_assistant_message: 'reviewed' }), {})
    }
  } finally { await fs.rm(workspace, { recursive: true, force: true }) }
})
