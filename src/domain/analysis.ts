import { shortestEdgePath } from './route'
import type { Edge } from './route'
import type { Finding, Item, Parameters, Result } from '../core/types'

export function evaluate(items: Item[], parameters: Parameters): Result {
  const edges: Edge[] = items.filter(item => item.values.type === '线槽').map(item => ({
    id: item.id, label: item.name, from: String(item.values.from).trim(), to: String(item.values.to).trim(),
    length: Number(item.values.length), quota: Math.floor(Number(item.values.quota)), path: String(item.values.path),
  })).filter(edge => edge.from !== edge.to && (parameters.north !== '封闭' || edge.path !== '北通道'))
  const signals = items.filter(item => item.values.type === '线路').sort((a, b) => Number(a.values.quota) - Number(b.values.quota))
  const occupation = new Map<string, number>()
  let count = 0
  let longest = 0
  const findings: Finding[] = []
  for (const signal of signals) {
    const available = edges.filter(edge => (occupation.get(edge.id) ?? 0) < edge.quota)
    const from = String(signal.values.from).trim()
    const to = String(signal.values.to).trim()
    const path = from === to ? undefined : shortestEdgePath(available, from, to, Number(signal.values.length) - Number(parameters.allowance), Number(parameters.penalty))
    if (!path) {
      findings.push({ id: signal.id, title: signal.name, detail: from + ' → ' + to + ' 无满足余量与线盘长度的可用路径。', value: '待改线', tone: 'warn' })
      continue
    }
    for (const edge of path.edges) occupation.set(edge.id, (occupation.get(edge.id) ?? 0) + 1)
    count++
    longest = Math.max(longest, path.meters)
    findings.push({ id: signal.id, title: signal.name, detail: path.edges.map(edge => edge.label).join(' → '), value: path.meters + ' m', tone: 'good' })
  }
  const open = signals.length - count
  return {
    headline: !signals.length ? '没有入选信号端口' : open ? open + ' 条信号待安排' : '可铺设全部入选信号',
    summary: '按优先级依次分配，每条路径经过的线槽会预占一格。卷长预留直接计入可用长度。',
    metrics: [
      { label: '已分配', value: String(count), detail: '具备完整路径' },
      { label: '最长路径', value: longest + ' m', detail: '实际经过的线槽长度' },
      { label: '满槽', value: String(edges.filter(edge => occupation.get(edge.id) === edge.quota).length), detail: '没有剩余线位' },
    ],
    findings,
    plot: { title: '启用线槽的占位与容量', unit: '根', variant: 'stack', marks: edges.map(edge => ({ label: edge.label, value: occupation.get(edge.id) ?? 0, limit: edge.quota })) },
  }
}
