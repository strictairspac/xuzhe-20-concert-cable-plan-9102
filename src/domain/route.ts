export type Edge = { id: string; label: string; from: string; to: string; length: number; quota: number; path: string }
type Candidate = { at: string; meters: number; cost: number; edges: Edge[] }

export function shortestEdgePath(edges: Edge[], from: string, to: string, meters: number, penalty: number) {
  const candidates: Candidate[] = [{ at: from, meters: 0, cost: 0, edges: [] }]
  while (candidates.length) {
    candidates.sort((a, b) => a.cost - b.cost || a.meters - b.meters)
    const current = candidates.shift()!
    if (current.at === to) return current
    for (const edge of edges) {
      if (edge.from !== current.at && edge.to !== current.at) continue
      const next = edge.from === current.at ? edge.to : edge.from
      const earlier = current.edges.some(previous => previous.from === next || previous.to === next) || next === from
      const length = current.meters + edge.length
      if (earlier || length > meters) continue
      candidates.push({ at: next, meters: length, cost: current.cost + edge.length + (edge.path === '横跨' ? penalty : 0), edges: [...current.edges, edge] })
    }
  }
}
