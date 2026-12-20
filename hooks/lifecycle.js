import { realpath, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'

let input = ''
for await (const chunk of process.stdin) {
  input += chunk
  if (input.length > 1024 * 1024) throw new Error('Hook input too large')
}
try {
  const event = JSON.parse(input)
  if (event.hook_event_name === 'Stop' && !event.turn_id) {
    if (event.stop_hook_active) { process.stdout.write('{}\n'); process.exit(0) }
    const info = typeof event.transcript_path === 'string' ? await stat(event.transcript_path).catch(() => null) : null
    event.turn_id = createHash('sha256').update(JSON.stringify([event.session_id, info?.mtimeMs, info?.size, event.last_assistant_message])).digest('hex').slice(0, 40)
  }
  process.env.AGENTOS_WORKSPACE_ROOT = await realpath(event.cwd || process.cwd())
  delete process.env.AGENTOS_DATA_DIR
  const { handleLifecycleEvent } = await import('../server/lifecycle.js')
  process.stdout.write(JSON.stringify(await handleLifecycleEvent(event)) + '\n')
} catch (error) {
  process.stdout.write(JSON.stringify({ systemMessage: 'AgentOS 收尾未完成：' + error.message }) + '\n')
}
