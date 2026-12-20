import { outputReview, outputClean } from './outputledger.js'
import { DATA_DIR, readJson, safeId } from './lib.js'
import { outputPurge } from './outputledger.js'
import path from 'node:path'

function size(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}

export async function approvePlan(name, args, { elicit } = {}) {
  if (!elicit) return { status: 'review-required', executed: false, message: '当前宿主不支持原生确认表单，未执行清理。请升级宿主或改用明确打开的本地审核界面。' }
  const operation = name === 'output_purge' ? 'purge' : 'quarantine'
  const plan = await readJson(path.join(DATA_DIR, 'outputs/plans', safeId(args.planId || '', 'plan') + '.json'), null)
  if (!plan || plan.status !== 'planned' || plan.operation !== operation || plan.approvalDigest !== args.approvalDigest) throw new Error('找不到匹配的待确认清理计划')
  if (plan.items.length > 20) return { status: 'review-required', executed: false, message: '请拆分为每批最多 20 项的计划，再在宿主内逐批确认。' }
  const permanent = operation === 'purge'
  const answer = await elicit({ mode: 'form', message: `AgentOS · ${permanent ? '永久删除' : '移入隔离区'} ${plan.items.length} 项（${size(plan.totalBytes)}）\n${plan.items.map(item => item.path + ' · ' + size(item.sizeBytes)).join('\n')}\n${permanent ? '永久删除无法恢复。' : '隔离可恢复，不会立即释放磁盘空间。'}`,
    requestedSchema: { type: 'object', properties: permanent
      ? { confirmation: { type: 'string', title: '输入“永久删除”确认', minLength: 4, maxLength: 4 } }
      : { confirm: { type: 'boolean', title: '确认隔离以上项目', default: false } }, required: [permanent ? 'confirmation' : 'confirm'] } })
  if (answer?.action !== 'accept' || (permanent ? answer.content?.confirmation !== '永久删除' : answer.content?.confirm !== true)) return { status: 'cancelled', executed: false, message: '已取消，文件未改变。' }
  return permanent ? outputPurge(args) : outputClean(args)
}

export async function reviewOutputs(args = {}, { elicit } = {}) {
  const queue = await outputReview()
  const all = queue.items.filter(item => args.includeKept === true || item.reviewState !== 'kept')
  const limit = Number.isInteger(args.limit) ? Math.max(1, Math.min(args.limit, 20)) : 12
  const offset = Number.isInteger(args.offset) ? Math.max(0, args.offset) : 0
  const items = all.slice(offset, offset + limit)
  const compact = items.map(item => ({ path: item.path, sizeBytes: item.current?.sizeBytes || 0,
    state: item.reviewState, suggestion: item.disposition, reason: item.reason }))
  const summary = { mode: elicit ? 'native-form' : 'inline-list', total: all.length, displayed: items.length,
    nextOffset: offset + items.length < all.length ? offset + items.length : null, items: compact }
  if (!items.length) return { ...summary, status: 'empty', message: '没有待审核项目。' }
  if (!elicit) return { ...summary, status: 'review-required', message: '宿主未声明原生表单能力。请在会话内展示此精简列表并等待用户选择；没有打开外部网页，也没有移动文件。' }
  const properties = {
    operation: { type: 'string', title: '对勾选项目执行',
      oneOf: [{ const: 'defer', title: '稍后处理' }, { const: 'keep', title: '保留' }, { const: 'quarantine', title: '移入隔离区' }], default: 'defer' },
  }
  for (const [index, item] of items.entries()) properties[`item_${index}`] = {
    type: 'boolean', title: `${item.path} · ${size(item.current?.sizeBytes)}${item.reviewState === 'deferred' ? ' · 已延期' : ''}`,
    description: `${item.disposition === 'disposable' ? '建议清理' : '需核实'}：${item.reason}`.slice(0, 400), default: false,
  }
  const answer = await elicit({ mode: 'form', message: `AgentOS · 累计待审核 ${all.length} 项，本页 ${items.length} 项。勾选后选择操作；取消则保留队列。隔离可恢复，不会立即释放磁盘空间。`,
    requestedSchema: { type: 'object', properties, required: ['operation'] } })
  if (answer?.action !== 'accept') return { ...summary, status: 'cancelled', message: '已跳过，全部记录继续保留。' }
  const operation = answer.content?.operation
  if (!['defer', 'keep', 'quarantine'].includes(operation)) throw new Error('宿主返回了无效的审核操作')
  const selected = items.filter((_item, index) => answer.content[`item_${index}`] === true)
  if (!selected.length) return { ...summary, status: 'unchanged', message: '没有勾选项目，文件与审核决定均未改变。' }
  if (operation !== 'quarantine') {
    for (const item of selected) await outputReview({ action: 'decide', path: item.path,
      fingerprint: item.current.fingerprint, decision: operation === 'keep' ? 'kept' : 'deferred' })
    return { ...summary, status: operation === 'keep' ? 'kept' : 'deferred', count: selected.length,
      paths: selected.map(item => item.path), message: '选择已保存，没有移动或删除文件。' }
  }
  const reopened = []
  async function restoreDeferred() {
    for (const item of reopened) await outputReview({ action: 'decide', path: item.path,
      fingerprint: item.current.fingerprint, decision: 'deferred' })
  }
  let executed = false
  try {
    for (const item of selected) if (item.reviewState === 'deferred') {
      await outputReview({ action: 'decide', path: item.path, fingerprint: item.current.fingerprint, decision: 'pending' })
      reopened.push(item)
    }
    const plan = await outputClean({ paths: selected.map(item => item.path), dryRun: true })
    if (!plan.planned || plan.rejected.length || plan.items.some(item => selected.find(record => record.path === item.path)?.current.fingerprint !== item.fingerprint)) {
      return { ...summary, status: 'blocked', rejected: plan.rejected, message: '部分项目不满足清理条件或已变化，整批未执行。请先核实并重新登记。' }
    }
    const confirm = await elicit({ mode: 'form', message: `确认将 ${plan.itemCount} 项（${size(plan.totalBytes)}）移入本地隔离区？\n${plan.items.map(item => `${item.path} · ${size(item.sizeBytes)}`).join('\n')}\n可恢复；本操作不永久删除，也不释放磁盘空间。`,
      requestedSchema: { type: 'object', properties: { confirm: { type: 'boolean', title: '确认隔离以上项目', default: false } }, required: ['confirm'] } })
    if (confirm?.action !== 'accept' || confirm.content?.confirm !== true) return { ...summary, status: 'cancelled', message: '隔离已取消，原文件保留。' }
    const result = await outputClean({ dryRun: false, planId: plan.planId, approvalDigest: plan.approvalDigest })
    executed = true
    return { ...summary, status: 'quarantined', result, message: '已移入隔离区，可使用恢复工具取回；没有永久删除。' }
  } finally {
    if (!executed) await restoreDeferred()
  }
}
