import { randomUUID } from 'node:crypto'
import { getToolsForProfile, handlers } from './tools.js'
import { reviewOutputs, approvePlan } from './native-review.js'

const profileIndex = process.argv.indexOf('--profile')
const profile = (profileIndex >= 0 && process.argv[profileIndex + 1]) || process.env.AGENTOS_PROFILE || 'full'
const tools = getToolsForProfile(profile)
const names = new Set(tools.map(tool => tool.name))
const requests = new Map()
const calls = new Map()
let capabilities = {}
let input = ''
let inputEnded = false
let queue = Promise.resolve()
function send(message) { process.stdout.write(JSON.stringify(message) + '\n') }
function error(id, code, message) { send({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }) }
function supportsForm(params) {
  const elicitation = (params?._meta?.['io.modelcontextprotocol/clientCapabilities'] || capabilities).elicitation
  return Boolean(!inputEnded && elicitation && typeof elicitation === 'object' &&
    (Object.hasOwn(elicitation, 'form') || Object.keys(elicitation).length === 0))
}
function elicit(params, signal) {
  if (signal.aborted) return Promise.resolve({ action: 'cancel' })
  return new Promise((resolve) => {
    const id = 'agentos-review-' + randomUUID()
    function finish(result) { requests.delete(id); signal.removeEventListener('abort', cancel); resolve(result) }
    function cancel() {
      send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'The parent task was cancelled.' } })
      finish({ action: 'cancel' })
    }
    requests.set(id, (response) => finish(response.error ? { action: 'cancel' } : response.result))
    signal.addEventListener('abort', cancel, { once: true })
    send({ jsonrpc: '2.0', id, method: 'elicitation/create', params })
  })
}
async function handle(message) {
  const { id, method, params = {} } = message
  if (id === undefined) return
  if (method === 'initialize') {
    capabilities = params.capabilities || {}
    const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
    send({ jsonrpc: '2.0', id, result: { protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
      capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'agentos-local', version: '0.6.0' },
      instructions: 'Register outputs before delivery. output_finalize automatically shows a compact native review form when supported. output_review reopens it. Do not open an external review browser unless requested. Only direct host elicitation responses authorize cleanup; tool arguments do not substitute for user approval.' } })
  } else if (method === 'ping') send({ jsonrpc: '2.0', id, result: {} })
  else if (method === 'tools/list') send({ jsonrpc: '2.0', id, result: { tools } })
  else if (method === 'tools/call') {
    if (!names.has(params.name)) { calls.delete(id); return error(id, -32602, 'Unknown tool: ' + params.name) }
    const controller = calls.get(id) || new AbortController()
    calls.set(id, controller)
    const native = supportsForm(params) ? { elicit: (data) => elicit(data, controller.signal) } : {}
    try {
      if (controller.signal.aborted) {
        send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '已取消，操作未执行。' }], structuredContent: { status: 'cancelled', executed: false }, isError: false } })
        return
      }
      const args = params.arguments || {}
      let result
      if (params.name === 'output_review') result = await reviewOutputs(args, native)
      else if (['output_clean', 'output_purge'].includes(params.name) && args.dryRun === false) result = await approvePlan(params.name, args, native)
      else {
        result = await handlers[params.name](args)
        if (params.name === 'output_finalize' && !result.rejected.length && !controller.signal.aborted) {
          try { result.review = await reviewOutputs({}, native) }
          catch (reviewError) { result.review = { status: 'review-required', message: reviewError.message, saved: true } }
        }
      }
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false } })
    } catch (failure) {
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'AgentOS tool error: ' + failure.message }], isError: true } })
    } finally { calls.delete(id) }
  } else error(id, -32601, 'Method not found: ' + method)
}
function accept(line) {
  if (!line.trim()) return
  let message
  try { message = JSON.parse(line) } catch { return error(null, -32700, 'Invalid JSON') }
  if (!message || message.jsonrpc !== '2.0') return error(message?.id, -32600, 'Invalid JSON-RPC request')
  // 表单响应绕过工具串行队列，避免等待用户的调用阻塞自己的响应。
  if (!message.method && requests.has(message.id)) return requests.get(message.id)(message)
  if (!message.method) return
  if (message.method === 'notifications/cancelled') { calls.get(message.params?.requestId)?.abort(); return }
  if (message.method === 'tools/call' && message.id !== undefined) {
    if (calls.has(message.id)) return error(message.id, -32600, 'Duplicate active request ID')
    calls.set(message.id, new AbortController())
  }
  if (message.method === 'ping') { void handle(message); return }
  queue = queue.then(() => handle(message)).catch((failure) => {
    process.stderr.write('AgentOS MCP error: ' + failure.message + '\n')
    if (message.id !== undefined) error(message.id, -32603, 'Internal error')
  })
}
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  input += chunk
  const lines = input.split(/\r?\n/); input = lines.pop() || ''
  for (const line of lines) accept(line)
})
process.stdin.on('end', () => {
  inputEnded = true
  if (input.trim()) accept(input)
  for (const respond of requests.values()) respond({ result: { action: 'cancel' } })
})
