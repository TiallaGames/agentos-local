import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import http from 'node:http'

test('会话只追加一次收尾，累计、重启恢复、内容变化和人工确认边界', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'agentos-review-'))
  process.env.AGENTOS_WORKSPACE_ROOT = workspace
  process.env.AGENTOS_DATA_DIR = path.join(workspace, '.agentos')
  const { outputTrack, outputFinalize, outputReview, outputClean } = await import('../server/outputledger.js')
  const { handleLifecycleEvent, REVIEW_PROMPT } = await import('../server/lifecycle.js')
  const { startReviewUi } = await import('../server/ui.js')
  const { openReview } = await import('../server/review-launcher.js')
  let server
  try {
    let popups = 0
    const options = { openReview: async () => { popups++ } }
    const event = { hook_event_name: 'Stop', session_id: 'session-1', turn_id: 'turn-1', stop_hook_active: false }
    assert.equal((await handleLifecycleEvent(event, options)).reason.includes(REVIEW_PROMPT), true)
    assert.deepEqual(await handleLifecycleEvent(event, options), {})
    assert.equal(popups, 0)
    await fs.writeFile(path.join(workspace, 'qa.js'), 'one')
    await outputFinalize({ sessionId: 'session-1', turnId: 'turn-1', prepareCleanup: false,
      items: [{ path: 'qa.js', kind: 'test', disposition: 'disposable', reason: '一次性 QA 脚本' }] })
    assert.deepEqual(await handleLifecycleEvent({ ...event, stop_hook_active: true }, options), {})
    assert.equal(popups, 0)
    await handleLifecycleEvent({ ...event, stop_hook_active: true }, options)
    assert.equal(popups, 0)
    const first = (await outputReview()).items[0]
    await outputReview({ action: 'decide', path: 'qa.js', fingerprint: first.current.fingerprint, decision: 'deferred' })
    assert.equal((await outputReview()).deferredCount, 1)
    assert.equal((await outputClean({ paths: ['qa.js'] })).planned, false)
    await outputTrack({ path: 'qa.js', kind: 'test', disposition: 'disposable', reason: '重复登记' })
    assert.equal((await outputReview()).deferredCount, 1)
    const registry = JSON.parse(await fs.readFile(path.join(workspace, '.agentos/outputs/registry.json'), 'utf8'))
    assert.equal(registry.artifacts.length, 1)
    await fs.writeFile(path.join(workspace, 'qa.js'), 'changed')
    await assert.rejects(outputReview({ action: 'decide', path: 'qa.js', fingerprint: first.current.fingerprint, decision: 'kept' }), /变化/)
    await outputTrack({ path: 'qa.js', kind: 'test', disposition: 'disposable', reason: '内容更新重新登记' })
    assert.equal((await outputReview()).pendingCount, 1)
    const current = (await outputReview()).items[0]
    await outputReview({ action: 'decide', path: 'qa.js', fingerprint: current.current.fingerprint, decision: 'kept' })
    assert.equal((await outputClean({ paths: ['qa.js'] })).planned, false)
    await outputFinalize({ sessionId: 'session-1', turnId: 'turn-2', items: [], noOutputsReason: '只读问答' })
    await handleLifecycleEvent({ ...event, turn_id: 'turn-2' }, options)
    assert.equal(popups, 0)
    await handleLifecycleEvent({ ...event, agent_id: 'child', turn_id: 'child' }, options)
    assert.equal(popups, 0)

    const cli = fileURLToPath(new URL('../server/cli.js', import.meta.url))
    const childResult = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cli, 'output_list', '{}'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
      let text = ''; child.stdout.on('data', (chunk) => { text += chunk })
      child.on('error', reject); child.on('exit', (code) => code ? reject(new Error('CLI failed')) : resolve(JSON.parse(text)))
    })
    assert.equal(childResult.artifacts[0].userReview.state, 'kept')
    server = await startReviewUi({ port: 0 })
    const origin = `http://127.0.0.1:${server.address().port}`
    assert.equal((await openReview({ openBrowser: false })).url, origin + '/')
    const html = await (await fetch(origin)).text()
    assert(html.includes('稍后处理'))
    const csrf = /const CSRF = "([a-f0-9]+)"/.exec(html)[1]
    assert.equal((await fetch(origin + '/api/review/decide', { method: 'POST', body: '{}' })).status, 403)
    const foreignHost = await new Promise((resolve, reject) => {
      const request = http.get(origin + '/api/overview', { headers: { Host: 'attacker.example' } }, (response) => {
        response.resume(); resolve(response.statusCode)
      })
      request.on('error', reject)
    })
    assert.equal(foreignHost, 403)
    const result = await fetch(origin + '/api/review/decide', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AgentOS-Token': csrf },
      body: JSON.stringify({ path: 'qa.js', fingerprint: current.current.fingerprint, decision: 'pending' }) })
    assert.equal(result.status, 200)
    assert.equal((await (await fetch(origin + '/api/overview')).json()).reviewQueue.pendingCount, 1)
    assert.equal(await fs.readFile(path.join(workspace, 'qa.js'), 'utf8'), 'changed')

    await Promise.all(Array.from({ length: 12 }, async (_, index) => {
      const file = 'parallel-' + index + '.log'
      await fs.writeFile(path.join(workspace, file), 'fixture')
      await outputTrack({ path: file, kind: 'log', disposition: 'review', reason: '并发写入' })
    }))
    assert.equal((await outputReview()).items.length, 13)
    await fs.mkdir(path.join(workspace, 'bundle'))
    await fs.writeFile(path.join(workspace, 'bundle/source.js'), 'protected source')
    await outputTrack({ path: 'bundle/source.js', kind: 'source', disposition: 'protected', reason: '项目源码' })
    await outputTrack({ path: 'bundle', kind: 'scratch', disposition: 'disposable', reason: '父目录候选' })
    assert.equal((await outputClean({ paths: ['bundle'] })).planned, false)
    await fs.mkdir(path.join(workspace, 'folder'))
    await fs.writeFile(path.join(workspace, 'folder/a.log'), 'temporary')
    await outputTrack({ path: 'folder/a.log', kind: 'log', disposition: 'disposable', reason: '临时日志' })
    await outputTrack({ path: 'folder', kind: 'scratch', disposition: 'disposable', reason: '临时目录' })
    const folder = (await outputReview()).items.find((item) => item.path === 'folder')
    assert(!(await outputReview()).items.some((item) => item.path === 'folder/a.log'))
    await outputReview({ action: 'decide', path: folder.path, fingerprint: folder.current.fingerprint, decision: 'deferred' })
    assert.equal((await outputClean({ paths: ['folder/a.log'] })).planned, false)
    assert.equal((await outputReview()).deferredCount, 1)

    const children = Array.from({ length: 5 }, (_, i) => new Promise(async (resolve, reject) => {
      const name = 'process-' + i + '.log'
      await fs.writeFile(path.join(workspace, name), 'fixture')
      const child = spawn(process.execPath, [cli, 'output_track', JSON.stringify({ path: name, kind: 'log', disposition: 'review', reason: '跨进程登记' })], { env: process.env, stdio: 'ignore' })
      child.on('error', reject); child.on('exit', (code) => code ? reject(new Error('Concurrent registration failed')) : resolve())
    }))
    await Promise.all(children)
    assert.equal((await outputReview()).items.length, 20)
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    await fs.rm(workspace, { recursive: true, force: true })
  }
})
