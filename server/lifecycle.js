import { updateSession } from './session-review.js'

export const REVIEW_PROMPT = '请做一次产出收尾：用 AgentOS output_finalize 登记本轮实际创建的产出路径、类型、保留建议及理由。源码与最新安装包保留，一次性脚本、测试数据、日志、截图、缓存和清理报告按用途登记。不确定则 review；没有产出则 items:[] 并说明 noOutputsReason。该 MCP 调用会自动展示宿主内精简审核列表，不要重复调用 output_review，也不要打开浏览器或生成清理脚本、额外报告。用户取消或跳过后正常结束，保留以前延期的记录。'

export async function handleLifecycleEvent(event, options = {}) {
  if (!event || event.agent_id || event.agent_type) return {}
  if (event.hook_event_name === 'SessionStart') {
    return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext:
      'AgentOS 已启用产出收尾。output_finalize 自动展示宿主内勾选列表，取消后正常结束。不要自动打开外部网页。保留、延期及未处理记录持续保存在本地。' } }
  }
  if (event.hook_event_name !== 'Stop' || !event.session_id || !event.turn_id) return {}
  const action = await updateSession(event.session_id, (state) => {
    const same = state.turnId === event.turn_id
    if (same && state.popupAttemptedAt) return { state, value: 'none' }
    if (same && state.requestedAt && !state.completedAt && !event.stop_hook_active) return { state, value: 'none' }
    if (!event.stop_hook_active && (!same || !state.requestedAt && !state.completedAt)) {
      return { state: { turnId: event.turn_id, requestedAt: new Date().toISOString() }, value: 'prompt' }
    }
    return { state: { ...(same ? state : {}), turnId: event.turn_id, popupAttemptedAt: new Date().toISOString() }, value: 'popup' }
  })
  if (action === 'prompt') return { decision: 'block', reason: `${REVIEW_PROMPT}\n本次登记使用 sessionId=${JSON.stringify(event.session_id)}，turnId=${JSON.stringify(event.turn_id)}，prepareCleanup:false。完成登记后简短结束，不要再次请求收尾。` }
  return {}
}
