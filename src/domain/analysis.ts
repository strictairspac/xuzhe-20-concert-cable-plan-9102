import { shortestEdgePath } from './route'
import type { Edge } from './route'
import { effectiveCapacity, pendingSegmentKeys, trayKeyOf } from './merge'
import type {
  Finding, Item, MergeContext, Parameters, Result, ShelvedLine,
} from '../core/types'

type Point = { pos: number; node: string; short: string; junction: boolean }

type BuiltGraph = {
  edges: Edge[]
  traySegments: Map<string, Edge[]>
  pendingKeys: Set<string>
  nodeLabels: Map<string, string>
}

function northClosed(parameters: Parameters) {
  return parameters.north === '封闭'
}

/**
 * 把线槽记录展开为路由边：
 * - 同一原槽上的每个接点（不同米数）都成为图节点，原槽被切成若干槽段；
 * - 容量冲突且未核定的槽段整体回避（includePending=false）；
 * - includePending=true 时用于判断“核定后是否存在路径”，即识别搁置线路。
 */
export function buildGraph(items: Item[], parameters: Parameters, context: MergeContext | undefined, includePending: boolean): BuiltGraph {
  const ctx: MergeContext = context ?? { junctions: [], reports: [], verdicts: {} }
  const reportState = { capacityReports: ctx.reports, verdicts: ctx.verdicts }
  const pending = pendingSegmentKeys(reportState)
  const edges: Edge[] = []
  const traySegments = new Map<string, Edge[]>()
  const nodeLabels = new Map<string, string>()

  for (const item of items) {
    if (String(item.values.type ?? '') !== '线槽') continue
    const trayName = item.name
    const from = String(item.values.from).trim()
    const to = String(item.values.to).trim()
    const length = Number(item.values.length)
    if (!from || !to || from === to || !Number.isFinite(length) || length <= 0) continue
    const pathKind = String(item.values.path ?? '场边')
    if (northClosed(parameters) && pathKind === '北通道') continue

    const trayKey = trayKeyOf(item)
    nodeLabels.set(from, from)
    nodeLabels.set(to, to)

    const isPending = pending.has(trayKey)
    if (isPending && !includePending) continue

    let quota: number
    if (isPending) {
      // 假设性图：容量不构成约束，仅验证几何与线盘长度
      quota = Number.POSITIVE_INFINITY
    } else {
      const resolved = effectiveCapacity(reportState, trayKey, Math.floor(Number(item.values.quota)))
      quota = Math.max(1, Math.round(resolved ?? (Math.floor(Number(item.values.quota)) || 1)))
    }

    const points: Point[] = [{ pos: 0, node: from, short: from, junction: false }]
    const junctions = ctx.junctions
      .filter(junction => junction.trayKey === trayKey)
      .sort((a, b) => a.meters - b.meters)
    for (const junction of junctions) {
      const pos = Math.min(Math.max(junction.meters, 0), length)
      nodeLabels.set(junction.id, junction.label)
      points.push({ pos, node: junction.id, short: `${trayKey}+${Number(pos.toFixed(3))}m`, junction: true })
    }
    points.push({ pos: length, node: to, short: to, junction: false })
    points.sort((a, b) => a.pos - b.pos)

    const segments: Edge[] = []
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]
      const b = points[i + 1]
      const segmentLength = Math.round((b.pos - a.pos) * 1000) / 1000
      if (segmentLength <= 1e-6) continue
      const label = points.length === 2
        ? trayName
        : `${trayName}[${a.short}→${b.short}]`
      const edge: Edge = {
        id: `${trayKey}#seg${i}`,
        label,
        from: a.node,
        to: b.node,
        length: segmentLength,
        quota: Number.isFinite(quota) ? quota : 9999,
        path: pathKind,
      }
      segments.push(edge)
      edges.push(edge)
    }
    traySegments.set(trayKey, segments)
  }
  return { edges, traySegments, pendingKeys: pending, nodeLabels }
}

export function evaluate(items: Item[], parameters: Parameters): Result {
  return evaluateWithMerge(items, parameters, undefined).result
}

export function evaluateWithMerge(
  items: Item[],
  parameters: Parameters,
  context?: MergeContext,
): { result: Result; shelved: ShelvedLine[]; pendingSegments: string[] } {
  const graph = buildGraph(items, parameters, context, false)
  const hypothetical = buildGraph(items, parameters, context, true)
  const edges = graph.edges
  const signals = items.filter(item => String(item.values.type ?? '') === '线路')
    .sort((a, b) => Number(a.values.quota) - Number(b.values.quota) || a.id.localeCompare(b.id))
  const occupation = new Map<string, number>()
  const trayOccupation = new Map<string, Set<string>>()
  let count = 0
  let longest = 0
  const findings: Finding[] = []
  const shelved: ShelvedLine[] = []

  const maxLengthFor = (signal: Item) => Number(signal.values.length) - Number(parameters.allowance ?? 0)
  const penalty = Number(parameters.penalty ?? 0)

  for (const signal of signals) {
    const available = edges.filter(edge => (occupation.get(edge.id) ?? 0) < edge.quota)
    const from = String(signal.values.from).trim()
    const to = String(signal.values.to).trim()
    const maxLength = maxLengthFor(signal)
    const path = from === to ? undefined : shortestEdgePath(available, from, to, maxLength, penalty)
    if (!path) {
      // 区分“被待核槽段搁置”与“确实无路可走”
      const hypPath = from === to ? undefined : shortestEdgePath(
        hypothetical.edges, from, to, maxLength, penalty,
      )
      const blockedBy = hypPath
        ? [...new Set(hypPath.edges.map(edge => edge.id.split('#')[0]).filter(key => graph.pendingKeys.has(key)))]
        : []
      if (hypPath && blockedBy.length) {
        const reason = '路径经过待核容量槽段 ' + blockedBy.join('、') + '，本次演算已避开；容量核定后可直接接回。'
        shelved.push({ id: signal.id, name: signal.name, from, to, pendingSegmentKeys: blockedBy, reason })
        findings.push({ id: signal.id, title: signal.name, detail: reason, value: '搁置待核', tone: 'warn' })
      } else {
        findings.push({
          id: signal.id, title: signal.name,
          detail: from + ' → ' + to + ' 无满足余量与线盘长度的可用路径。',
          value: '待改线', tone: 'warn',
        })
      }
      continue
    }
    for (const edge of path.edges) {
      occupation.set(edge.id, (occupation.get(edge.id) ?? 0) + 1)
      const trayKey = edge.id.split('#')[0]
      const set = trayOccupation.get(trayKey) ?? new Set<string>()
      set.add(signal.id)
      trayOccupation.set(trayKey, set)
    }
    count++
    longest = Math.max(longest, path.meters)
    findings.push({ id: signal.id, title: signal.name, detail: path.edges.map(edge => edge.label).join(' → '), value: path.meters + ' m', tone: 'good' })
  }

  const open = signals.length - count
  const trayItems = items.filter(item => String(item.values.type ?? '') === '线槽')
  const fullTrays = trayItems.filter(item => {
    const key = trayKeyOf(item)
    const segments = graph.traySegments.get(key) ?? []
    if (!segments.length) return false
    const quota = segments[0].quota
    return segments.every(segment => (occupation.get(segment.id) ?? 0) >= segment.quota) && quota > 0 && quota < 9999
  })

  const plotMarks = trayItems.map(item => {
    const key = trayKeyOf(item)
    const reportState = { capacityReports: context?.reports ?? [], verdicts: context?.verdicts ?? {} }
    const resolved = effectiveCapacity(reportState, key, Math.floor(Number(item.values.quota)))
    const isPending = graph.pendingKeys.has(key)
    const used = trayOccupation.get(key)?.size ?? 0
    const fallbackLimit = Math.max(1, Math.floor(Number(item.values.quota)))
    const limit = isPending && resolved === undefined
      ? Math.max(...reportState.capacityReports.filter(report => report.segmentKey === key).map(report => report.value), fallbackLimit)
      : (resolved ?? fallbackLimit)
    return {
      label: item.name + (isPending ? '（待核）' : ''),
      value: used,
      limit,
      group: isPending ? '待核槽段' : undefined,
    }
  })

  const result: Result = {
    headline: !signals.length ? '没有入选信号端口' : open ? open + ' 条信号待安排' : '可铺设全部入选信号',
    summary: shelved.length
      ? '演算已避开待核容量槽段，其余合并改动照常分配；被搁置的线路在容量核定后可一键接回。'
      : '按优先级依次分配，每条路径经过的线槽会预占一格。卷长预留直接计入可用长度。',
    metrics: [
      { label: '已分配', value: String(count), detail: '具备完整路径' },
      { label: '最长路径', value: longest + ' m', detail: '实际经过的线槽长度' },
      { label: '满槽', value: String(fullTrays.length), detail: '没有剩余线位' },
      ...(shelved.length ? [{ label: '搁置', value: String(shelved.length), detail: '等待容量核定后接回' }] : []),
    ],
    findings,
    plot: { title: '启用线槽的占位与容量', unit: '根', variant: 'stack', marks: plotMarks },
  }

  return { result, shelved, pendingSegments: [...graph.pendingKeys] }
}
