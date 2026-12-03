import { fields, seedRecords } from '../domain/records'
import { controls, scenarios } from '../domain/controls'
import { readState, writeState, emptyMergeCollections } from './storage'
import { createSnapshot } from './snapshots'
import { validateFields } from './validation'
import { parseSurveyText } from '../domain/survey'
import { applyOp, buildMergePlan, selectConflicts } from '../domain/merge'
import { roles } from './workspace'
import type {
  CapacityVerdict, Item, MergeSession, Parameters, Role, State,
} from './types'
import type { RawSurveyFile } from '../domain/survey'

export type MergePrepareResult = { error?: string; session?: MergeSession; reused?: boolean }

function roleLabel(role: Role) {
  return roles.find(item => item.value === role)?.label ?? role
}

export function createWorkspace() {
  let current: State = readState() ?? {
    items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator',
    ...emptyMergeCollections(),
  }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  function mergeContext() {
    return { junctions: current.junctions, reports: current.capacityReports, verdicts: current.verdicts }
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run = createSnapshot(items, parameters, scenario, mergeContext())
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },

    /* ---------- 两组离线测绘文件合并 ---------- */

    /** 解析并生成确定性合并方案，同时把会话落盘（中途退出后可凭指纹重试） */
    prepareMerge(files: RawSurveyFile[]): MergePrepareResult {
      if (current.role === 'reader') return { error: '访客身份不能导入测绘文件，请切换到录入员。' }
      if (!files.length) return { error: '请先选择至少一个测绘文件。' }
      const prepared = []
      for (const file of files) {
        const outcome = parseSurveyText(file.text, file.name)
        if (!outcome.ok) return { error: outcome.error }
        prepared.push({ name: file.name, text: file.text, survey: outcome.survey, fingerprint: outcome.fingerprint })
      }
      // 同一批里重复选择同一文件只算一次
      const unique = new Map<string, (typeof prepared)[number]>()
      for (const file of prepared) if (!unique.has(file.fingerprint)) unique.set(file.fingerprint, file)
      const plan = buildMergePlan(current, [...unique.values()])
      if (plan.errors.length) return { error: '合并方案无法成立：' + plan.errors.join('；') }

      const existing = current.mergeSessions.find(session => session.fingerprint === plan.fingerprint)
      if (existing) return { session: existing, reused: true }

      const session: MergeSession = {
        id: plan.id, fingerprint: plan.fingerprint, status: 'ready',
        plan, appliedKeys: [], createdAt: plan.createdAt, updatedAt: plan.createdAt,
      }
      const error = commit({ ...current, mergeSessions: [session, ...current.mergeSessions] })
      return error ? { error } : { session }
    },

    /**
     * 按方案逐操作落盘并记录检查点；每个实体都有确定性稳定键，
     * 中断重试或重复合并时只做幂等 upsert，不会重复建槽或接点。
     */
    applyMerge(sessionId: string): string {
      if (current.role === 'reader') return '访客身份不能执行合并。'
      const session = current.mergeSessions.find(item => item.id === sessionId)
      if (!session) return '合并会话不存在或已被清除，请重新选择测绘文件。'
      let working = current
      let active = session
      for (const op of session.plan.ops) {
        if (active.appliedKeys.includes(op.key)) continue
        working = applyOp(working, op)
        active = { ...active, appliedKeys: [...active.appliedKeys, op.key], updatedAt: new Date().toISOString() }
        working = { ...working, mergeSessions: working.mergeSessions.map(item => item.id === active.id ? active : item) }
        const error = commit(working)
        if (error) return error
      }
      const done: MergeSession = { ...active, status: 'applied', updatedAt: new Date().toISOString() }
      const finalState: State = {
        ...working,
        mergeSessions: working.mergeSessions.map(item => item.id === done.id ? done : item),
      }
      return commit(finalState)
    },

    /** 容量核定：选定某份报数或录入核定值；两份报数继续保留 */
    adjudicate(segmentKey: string, choice: { reportId?: string; value?: number; note?: string }): string {
      if (current.role === 'reader') return '访客身份不能核定容量。'
      const conflict = selectConflicts(current).find(item => item.segmentKey === segmentKey)
      if (!conflict) return '该槽段当前没有待核的容量冲突。'
      let value: number
      let reportId: string | undefined
      if (choice.reportId) {
        const report = conflict.reports.find(item => item.id === choice.reportId)
        if (!report) return '所选容量报数不存在。'
        value = report.value
        reportId = report.id
      } else {
        value = Number(choice.value)
        if (!Number.isFinite(value) || value < 1 || value > 200) return '请填写 1–200 之间的核定容量（根）。'
      }
      const verdict: CapacityVerdict = {
        segmentKey, value, reportId,
        byRole: current.role, byLabel: roleLabel(current.role),
        at: new Date().toISOString(), note: choice.note?.trim() || undefined,
      }
      return commit({ ...current, verdicts: { ...current.verdicts, [segmentKey]: verdict } })
    },

    /** 核定后重新演算：待核槽段恢复参与，原先搁置的线路用既有记录直接接回 */
    reconnect(): { error?: string; runId?: string } {
      if (current.role === 'reader') return { error: '访客不能运行演算。' }
      const previous = current.runs[0]
      const parameters = previous ? { ...previous.parameters } : { ...scenarios[0].values }
      try {
        const run = createSnapshot(current.items, parameters, '容量核定·接回搁置线路', mergeContext())
        const error = commit({ ...current, runs: [run, ...current.runs] })
        return error ? { error } : { runId: run.id }
      } catch {
        return { error: '接回演算未完成，请检查合并后的记录与参数。' }
      }
    },
  }
}

export const workspace = createWorkspace()
