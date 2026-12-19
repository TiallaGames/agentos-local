import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tools } from '../server/tools.js'

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'kimi.plugin.json'), 'utf8'))
const config = manifest.mcpServers?.['agentos-local']
assert.ok(config?.command, 'kimi.plugin.json must declare agentos-local')

const child = spawn(config.command, config.args, {
  env: { ...process.env, ...config.env },
  stdio: ['pipe', 'pipe', 'pipe'],
})
const responses = new Map()
let buffer = ''
let stderr = ''
let parseError = ''
let exited = false
child.stdout.setEncoding('utf8')
child.stdout.on('data', (chunk) => {
  buffer += chunk
  const lines = buffer.split(/\r?\n/)
  buffer = lines.pop() || ''
  for (const line of lines) {
    if (!line.trim()) continue
    try {
      const message = JSON.parse(line)
      if (message.id !== undefined) responses.set(message.id, message)
    } catch {
      parseError ||= `MCP stdout contained non-JSON output: ${line}`
    }
  }
})
child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
child.on('exit', () => { exited = true })
child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'manifest-smoke', version: '1.0' } } })}\n`)
child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`)

const started = Date.now()
while ((!responses.has(1) || !responses.has(2)) && !parseError && !exited && Date.now() - started < 10000) {
  await new Promise((resolve) => setTimeout(resolve, 20))
}
child.stdin.end()
child.kill()
assert.equal(parseError, '')
assert.equal(responses.get(1)?.result?.serverInfo?.name, 'agentos-local', `Manifest MCP launch failed; stderr=${stderr}; exited=${exited}`)
assert.equal(responses.get(2)?.result?.tools?.length, tools.length, `Manifest tools/list failed; stderr=${stderr}`)
console.log(JSON.stringify({ success: true, check: 'manifest-mcp-launch', toolCount: tools.length, command: config.command }, null, 2))
