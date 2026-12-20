import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import os from 'node:os'
import { rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = path.resolve(TEST_DIR, '..')
const WORKSPACE = await fs.mkdtemp(path.join(os.tmpdir(), 'agentos-suite-'))
process.once('exit', () => rmSync(WORKSPACE, { recursive: true, force: true }))
const FIXTURES = path.join(WORKSPACE, '.agentos-test-fixtures')
const TEST_DATA = path.join(WORKSPACE, '.agentos-test-data')
process.env.AGENTOS_WORKSPACE_ROOT = WORKSPACE
process.env.AGENTOS_DATA_DIR = TEST_DATA
process.env.ELECTRON_RUN_AS_NODE = '1'

const { handlers, tools } = await import('../server/tools.js')
const { hashFile, runProcess } = await import('../server/lib.js')
const checks = []
const passed = (name, detail = '') => {
  checks.push({ name, passed: true, detail })
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`)
}

async function cleanup() {
  await fs.rm(FIXTURES, { recursive: true, force: true })
  await fs.rm(TEST_DATA, { recursive: true, force: true })
}

async function testMcp() {
  const child = spawn(process.execPath, [path.join(PLUGIN_DIR, 'server/server.js')], {
    env: { ...process.env, AGENTOS_WORKSPACE_ROOT: WORKSPACE, AGENTOS_DATA_DIR: TEST_DATA, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let buffer = ''
  let stderr = ''
  const responses = new Map()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''
    for (const line of lines) {
      if (!line.trim()) continue
      const message = JSON.parse(line)
      if (message.id !== undefined) responses.set(message.id, message)
    }
  })
  child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`)
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'agentos-test', version: '1.0' } } })
  send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'taskledger_list', arguments: {} } })
  const started = Date.now()
  while ((!responses.has(1) || !responses.has(2) || !responses.has(3)) && Date.now() - started < 10000) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  child.stdin.end()
  child.kill()
  assert.equal(stderr, '')
  assert.equal(responses.get(1)?.result.serverInfo.name, 'agentos-local')
  assert.equal(responses.get(2)?.result.tools.length, tools.length)
  assert.ok(Array.isArray(responses.get(3)?.result.structuredContent.tasks))
  passed('MCP initialize / tools/list / tools/call', `${tools.length} 个工具`)
}

await cleanup()
await fs.mkdir(FIXTURES, { recursive: true })
const relativeFixture = path.relative(WORKSPACE, FIXTURES).replaceAll(path.sep, '/')
const taskFile = path.join(FIXTURES, 'task.txt')
await fs.writeFile(taskFile, 'revision-one', 'utf8')
const checkpoint = await handlers.taskledger_checkpoint({
  taskId: 'test-task', projectPath: '.', objective: '验证真实任务恢复', nextStep: '修改文件并检测失效',
  decisions: ['保留真实哈希'], commands: ['initial-command'], tests: ['initial-test'],
  files: [`${relativeFixture}/task.txt`],
})
assert.equal(checkpoint.saved, true)
assert.equal(checkpoint.fileCount, 1)
let resume = await handlers.taskledger_resume({ taskId: 'test-task', tokenBudget: 900 })
assert.deepEqual(resume.staleFiles, [])
await fs.writeFile(taskFile, 'revision-two', 'utf8')
resume = await handlers.taskledger_resume({ taskId: 'test-task', tokenBudget: 900 })
assert.deepEqual(resume.staleFiles, [`${relativeFixture}/task.txt`])
const smallResume = await handlers.taskledger_resume({ taskId: 'test-task', tokenBudget: 256 })
assert.ok(smallResume.estimatedTokens <= smallResume.tokenBudget)
assert.ok(!smallResume.markdown.includes('\n\n\n'))
await handlers.taskledger_event({ taskId: 'test-task', kind: 'test', summary: '失效检测已通过' })
const taskList = await handlers.taskledger_list()
assert.equal(taskList.tasks.length, 1)
passed('TaskLedger 持久化、事件与文件失效检测')

const sourceContent = await fs.readFile(path.join(PLUGIN_DIR, 'server/taskledger.js'), 'utf8')
const ingested = await handlers.evidence_ingest({
  topic: 'AgentOS 实现', source: 'agentos-local/server/taskledger.js', title: 'TaskLedger 真实实现源码',
  kind: 'file', content: sourceContent, note: '这是实现证据，不是独立市场验证。',
})
assert.ok(ingested.chunkCount > 1)
const evidence = await handlers.evidence_pack({ topic: 'AgentOS 实现', query: 'sha256 文件 哈希', tokenBudget: 1800 })
assert.ok(evidence.returnedChunks > 0)
assert.ok(evidence.fragments.every((fragment) => sourceContent.includes(fragment.quote)))
const evidenceSources = await handlers.evidence_list({ topic: 'AgentOS 实现' })
assert.equal(evidenceSources.sources.length, 1)
assert.equal(evidenceSources.sources[0].chunks, undefined)
passed('EvidencePack 全文落盘、相关片段检索与来源列表', `${ingested.chunkCount} 个片段`)

await fs.mkdir(path.join(WORKSPACE, 'app'))
await fs.writeFile(path.join(WORKSPACE, 'app/package.json'), JSON.stringify({ scripts: { lint: 'node lint.js', build: 'node lint.js' } }))
await fs.writeFile(path.join(WORKSPACE, 'app/lint.js'), 'process.exit(0)\n')
const diagnosis = await handlers.env_diagnose({ projectPath: 'app', log: 'npm error ERESOLVE unable to resolve dependency tree' })
assert.equal(diagnosis.runtimes.node.available, true)
assert.equal(diagnosis.runtimes.npm.available, true)
assert.equal(diagnosis.runtimes.python.available, true)
assert.ok(diagnosis.manifest.scripts.includes('build'))
assert.equal(diagnosis.issues[0].code, 'NPM_DEPENDENCY_CONFLICT')
passed('EnvDoctor 真实运行时、项目清单与日志诊断', diagnosis.runtimes.node.version)

const lint = await handlers.env_verify({ projectPath: 'app', check: 'lint', timeoutMs: 120000 })
assert.equal(lint.exitCode, 0, lint.output)
assert.equal(lint.success, true)
passed('EnvDoctor 真实 npm run lint 验证', `${lint.durationMs} ms`)

const { generateFixtures } = await import('./make_fixtures.mjs')
await generateFixtures(FIXTURES)
const ppt = await handlers.artifact_qa({ filePath: `${relativeFixture}/broken-relationship.pptx` })
assert.ok(ppt.issues.some((item) => item.code === 'BROKEN_RELATIONSHIP'))
assert.equal(ppt.summary.slideCount, 1)
assert.equal(ppt.engine, 'node-native')
const xlsx = await handlers.artifact_qa({ filePath: `${relativeFixture}/formula-errors.xlsx` })
assert.ok(xlsx.issues.some((item) => item.code === 'XLSX_FORMULA_REF_ERROR'))
assert.ok(xlsx.issues.some((item) => item.code === 'XLSX_MANUAL_CALCULATION'))
const pdf = await handlers.artifact_qa({ filePath: `${relativeFixture}/blank-page.pdf` })
assert.equal(pdf.summary.pageCount, 1)
assert.ok(pdf.issues.some((item) => item.code === 'PDF_NO_EXTRACTABLE_TEXT'))
passed('ArtifactQA 零依赖纯 Node.js PPTX / XLSX / PDF 解析', `${ppt.issues.length + xlsx.issues.length + pdf.issues.length} 项测试问题`)

const server = http.createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify({ data: { status: 'done', count: 2 } }))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
const url = `http://127.0.0.1:${address.port}/receipt`
const sha256 = await hashFile(taskFile)
const receipt = await handlers.receipt_verify({
  object: '本地文件与测试 HTTP 服务', intent: '验证写入后的真实状态',
  assertions: [
    { type: 'file_exists', path: `${relativeFixture}/task.txt` },
    { type: 'file_contains', path: `${relativeFixture}/task.txt`, text: 'revision-two' },
    { type: 'file_sha256', path: `${relativeFixture}/task.txt`, sha256 },
    { type: 'http_status', url, expected: 200 },
    { type: 'http_json_equals', url, jsonPath: 'data.status', expected: 'done' },
  ],
})
await new Promise((resolve) => server.close(resolve))
assert.equal(receipt.verdict, 'confirmed')
assert.equal(receipt.passed, 5)
assert.equal(receipt.assertions.length, 5)
passed('AgentReceipt 文件、哈希、HTTP 与 JSON 回读')

const outputRoot = path.join(FIXTURES, 'output-ledger')
const outputRelative = `${relativeFixture}/output-ledger`
const deliverable = path.join(outputRoot, 'final-report.txt')
const temporary = path.join(outputRoot, 'qa-output.tmp')
const qaDirectory = path.join(outputRoot, 'qa-run')
const unknownFile = path.join(outputRoot, 'notes.txt')
const protectedEnv = path.join(outputRoot, '.env')
await fs.mkdir(qaDirectory, { recursive: true })
await fs.writeFile(deliverable, 'final deliverable', 'utf8')
await fs.writeFile(temporary, 'temporary QA output', 'utf8')
await fs.writeFile(path.join(qaDirectory, 'result.json'), '{"ok":true}', 'utf8')
await fs.writeFile(unknownFile, 'unknown provenance', 'utf8')
await fs.writeFile(protectedEnv, 'TEST_ONLY=1', 'utf8')
const deliverableRelative = `${outputRelative}/final-report.txt`
const temporaryRelative = `${outputRelative}/qa-output.tmp`
const qaRelative = `${outputRelative}/qa-run`
const unknownRelative = `${outputRelative}/notes.txt`
const envRelative = `${outputRelative}/.env`
const finalized = await handlers.output_finalize({
  taskId: 'output-test', createdBy: 'test-agent', prepareCleanup: true,
  items: [
    { path: deliverableRelative, kind: 'deliverable', disposition: 'protected', reason: '最终交付物必须保留', tags: ['qa'] },
    { path: temporaryRelative, kind: 'test', disposition: 'disposable', reason: '一次性 QA 输出，24 小时后可清理', ttlHours: 24 },
    { path: qaRelative, kind: 'test', disposition: 'disposable', reason: '已验收的临时测试目录', ttlHours: 24 },
  ],
})
assert.equal(finalized.readyForDelivery, true)
assert.equal(finalized.counts.deliverables, 1)
assert.equal(finalized.counts.disposable, 2)
assert.equal(finalized.deliverables[0].path, deliverableRelative)
assert.equal(finalized.deliverables[0].disposition, 'protected')
assert.equal(finalized.cleanupPlan.planned, true)
assert.equal(finalized.cleanupPlan.itemCount, 2)
assert.ok(await fs.lstat(temporary))
assert.ok(await fs.lstat(qaDirectory))
await assert.rejects(
  () => handlers.output_track({ path: envRelative, kind: 'scratch', disposition: 'disposable', reason: '试图错误清理配置' }),
  /始终保护/,
)
const outputScan = await handlers.output_scan({ projectPath: outputRelative, minAgeMinutes: 0, includeProtected: false })
assert.deepEqual(new Set(outputScan.items.map((item) => item.path)), new Set([temporaryRelative, qaRelative]))
assert.equal(outputScan.totalsByDisposition.protected, 0)
const outputScanWithProtected = await handlers.output_scan({ projectPath: outputRelative, minAgeMinutes: 0, includeProtected: true })
assert.ok(outputScanWithProtected.items.some((item) => item.path === deliverableRelative && item.disposition === 'protected'))
assert.ok(await fs.lstat(temporary))
assert.ok(await fs.lstat(qaDirectory))
const firstCleanPlan = await handlers.output_clean({
  paths: [temporaryRelative, qaRelative, deliverableRelative, unknownRelative, envRelative],
})
assert.equal(firstCleanPlan.planned, true)
assert.equal(firstCleanPlan.itemCount, 2)
assert.equal(firstCleanPlan.rejected.length, 3)
assert.equal(firstCleanPlan.permanent, false)
const needsReview = await handlers.output_finalize({
  taskId: 'output-review', prepareCleanup: false,
  items: [
    { path: unknownRelative, kind: 'unknown', disposition: 'review', reason: '来源不明，交付前仍需确认' },
    { path: envRelative, kind: 'scratch', disposition: 'disposable', reason: '故意提交错误分类以验证保护' },
  ],
})
assert.equal(needsReview.readyForDelivery, false)
assert.equal(needsReview.counts.review, 1)
assert.equal(needsReview.counts.rejected, 1)
assert.equal(needsReview.cleanupPlan, null)
assert.ok(await fs.lstat(temporary))
assert.ok(await fs.lstat(qaDirectory))
await assert.rejects(
  () => handlers.output_clean({ dryRun: false, planId: firstCleanPlan.planId, approvalDigest: 'wrong-digest' }),
  /确认摘要无效/,
)
await fs.appendFile(temporary, '\nchanged after planning', 'utf8')
await assert.rejects(
  () => handlers.output_clean({ dryRun: false, planId: firstCleanPlan.planId, approvalDigest: firstCleanPlan.approvalDigest }),
  /文件已变化/,
)
assert.ok(await fs.lstat(qaDirectory))
await handlers.output_track({ taskId: 'output-test', path: temporaryRelative, kind: 'test', disposition: 'disposable', reason: '测试内容变化后重新登记并审核' })
const cleanPlan = await handlers.output_clean({ paths: [temporaryRelative, qaRelative] })
const quarantined = await handlers.output_clean({
  dryRun: false, planId: cleanPlan.planId, approvalDigest: cleanPlan.approvalDigest,
})
assert.equal(quarantined.quarantined, 2)
assert.equal(quarantined.freedBytes, 0)
await assert.rejects(() => fs.lstat(temporary))
await assert.rejects(() => fs.lstat(qaDirectory))
for (const item of quarantined.items) assert.ok(await fs.lstat(path.join(WORKSPACE, item.quarantinePath)))
const partialRestore = await handlers.output_restore({ batchId: quarantined.batchId, paths: [temporaryRelative] })
assert.deepEqual(partialRestore.paths, [temporaryRelative])
assert.ok(await fs.lstat(temporary))
await fs.mkdir(qaDirectory)
await fs.writeFile(path.join(qaDirectory, 'new-file.txt'), 'do not overwrite', 'utf8')
await assert.rejects(() => handlers.output_restore({ batchId: quarantined.batchId }), /拒绝覆盖/)
assert.equal(await fs.readFile(path.join(qaDirectory, 'new-file.txt'), 'utf8'), 'do not overwrite')
await fs.rm(qaDirectory, { recursive: true })
const remainingRestore = await handlers.output_restore({ batchId: quarantined.batchId })
assert.deepEqual(remainingRestore.paths, [qaRelative])
assert.equal(await fs.readFile(path.join(qaDirectory, 'result.json'), 'utf8'), '{"ok":true}')
await assert.rejects(() => handlers.output_restore({ batchId: quarantined.batchId }), /没有匹配的待恢复项目/)
const activeOutputs = await handlers.output_list({ taskId: 'output-test', status: 'active' })
assert.equal(activeOutputs.artifactCount, 3)
const secondCleanPlan = await handlers.output_clean({ paths: [temporaryRelative, qaRelative] })
const secondQuarantine = await handlers.output_clean({
  dryRun: false, planId: secondCleanPlan.planId, approvalDigest: secondCleanPlan.approvalDigest,
})
const noRestoredPurge = await handlers.output_purge({ batchIds: [quarantined.batchId], olderThanDays: 0 })
assert.equal(noRestoredPurge.planned, false)
const purgePlan = await handlers.output_purge({ batchIds: [secondQuarantine.batchId], olderThanDays: 0 })
assert.equal(purgePlan.planned, true)
assert.equal(purgePlan.itemCount, 2)
assert.equal(purgePlan.permanent, true)
await assert.rejects(
  () => handlers.output_purge({ dryRun: false, planId: purgePlan.planId, approvalDigest: 'wrong-digest' }),
  /确认摘要无效/,
)
const purged = await handlers.output_purge({
  dryRun: false, planId: purgePlan.planId, approvalDigest: purgePlan.approvalDigest,
})
assert.equal(purged.purged, 2)
assert.ok(purged.freedBytes > 0)
await assert.rejects(() => fs.lstat(temporary))
await assert.rejects(() => fs.lstat(qaDirectory))
for (const item of purgePlan.items) await assert.rejects(() => fs.lstat(path.join(WORKSPACE, item.quarantinePath)))
await assert.rejects(() => handlers.output_restore({ batchId: secondQuarantine.batchId }), /没有匹配的待恢复项目/)
const purgedOutputs = await handlers.output_list({ taskId: 'output-test', status: 'purged' })
assert.equal(purgedOutputs.artifactCount, 2)
assert.ok(purgedOutputs.batches.some((batch) => batch.batchId === secondQuarantine.batchId && batch.status === 'closed'))
passed('OutputLedger 产出登记、扫描、隔离、恢复与永久清除', '仅使用隔离测试夹具')

await testMcp()

// Test lean --profile delivery MCP server (8 tools)
{
  const child = spawn(process.execPath, [path.join(PLUGIN_DIR, 'server/server.js'), '--profile', 'delivery'], {
    env: { ...process.env, AGENTOS_WORKSPACE_ROOT: WORKSPACE, AGENTOS_DATA_DIR: TEST_DATA },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let buf = ''
  const resMap = new Map()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (c) => {
    buf += c
    const lines = buf.split(/\r?\n/)
    buf = lines.pop() || ''
    for (const l of lines) if (l.trim()) { const m = JSON.parse(l); if (m.id !== undefined) resMap.set(m.id, m) }
  })
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })}\n`)
  const t0 = Date.now()
  while (!resMap.has(1) && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20))
  child.stdin.end()
  child.kill()
  assert.equal(resMap.get(1)?.result?.tools?.length, 9)
  passed('MCP --profile delivery 精简低 Token 税模式', '9 个核心交付与清理工具')
}

// Test Handoff Report (JSON/MD free, HTML Pro-gated) + Ed25519 Offline License
{
  const crypto = await import('node:crypto')
  const { verifyLicenseKey } = await import('../server/license.js')
  const mdReport = await handlers.output_handoff_report({ taskId: 'output-test', format: 'markdown' })
  assert.equal(mdReport.saved, true)
  assert.ok(mdReport.manifestDigest.length === 64)
  await assert.rejects(() => handlers.output_handoff_report({ taskId: 'output-test', format: 'html' }), /Pro/)

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString('utf8')
  const payloadB64 = Buffer.from(JSON.stringify({
    v: 1, plan: 'pro', seats: 1, email: 'founder@example.com', orderId: 'cs_test_1',
    issuedAt: '2026-12-19T00:00:00Z', updatesUntil: '2027-12-19T00:00:00Z',
  })).toString('base64url')
  const sigB64 = crypto.sign(null, Buffer.from(`AOS1.${payloadB64}`, 'utf8'), privateKey).toString('base64url')
  const goodKey = `AOS1.${payloadB64}.${sigB64}`
  const okRes = verifyLicenseKey(goodKey, { publicKey: pubPem })
  assert.equal(okRes.valid, true)
  assert.equal(okRes.tier, 'pro')
  assert.equal(okRes.features.multiWorkspace, true)
  const badRes = verifyLicenseKey(`AOS1.${payloadB64}x.${sigB64}`, { publicKey: pubPem })
  assert.equal(badRes.valid, false)
  passed('Delivery Handoff 报告 + Ed25519 离线许可证验签')
}

// Test Local Visual Review UI server + CSRF boundary
{
  const { startReviewUi } = await import('../server/ui.js')
  const uiServer = await startReviewUi({ port: 0 })
  const uiPort = uiServer.address().port
  const home = await fetch(`http://127.0.0.1:${uiPort}/`)
  assert.equal(home.status, 200)
  const html = await home.text()
  assert.ok(html.includes('AgentOS Local'))
  const overview = await (await fetch(`http://127.0.0.1:${uiPort}/api/overview`)).json()
  assert.equal(overview.license.tier, 'free')
  const csrfReject = await fetch(`http://127.0.0.1:${uiPort}/api/scan`, { method: 'POST', body: '{}' })
  assert.equal(csrfReject.status, 403)
  await new Promise((r) => uiServer.close(r))
  passed('Local Visual Review UI 启动、总览接口与 CSRF 保护')
}

const cli = await runProcess({
  command: process.execPath, args: [path.join(PLUGIN_DIR, 'server/cli.js'), 'taskledger_list'],
  cwd: PLUGIN_DIR, timeoutMs: 10000, maxOutput: 10000,
})
assert.equal(cli.exitCode, 0, cli.output)
assert.ok(JSON.parse(cli.output).tasks.some((task) => task.taskId === 'test-task'))
passed('CLI 与 MCP 共用真实持久化数据')

await cleanup()
console.log(JSON.stringify({ success: true, passed: checks.length, checks }, null, 2))
