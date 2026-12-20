import { realpath } from 'node:fs/promises'

let input = ''
for await (const chunk of process.stdin) {
  input += chunk
  if (input.length > 1024 * 1024) throw new Error('Hook input too large')
}
try {
  const event = JSON.parse(input)
  process.env.AGENTOS_WORKSPACE_ROOT = await realpath(event.cwd || process.cwd())
  delete process.env.AGENTOS_DATA_DIR
  const { handleLifecycleEvent } = await import('../server/lifecycle.js')
  process.stdout.write(JSON.stringify(await handleLifecycleEvent(event)) + '\n')
} catch (error) {
  process.stdout.write(JSON.stringify({ systemMessage: 'AgentOS 收尾未完成：' + error.message }) + '\n')
}
