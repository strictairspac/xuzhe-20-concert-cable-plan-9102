export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type ItemOrigin = { kind: 'survey'; receiptId: string; teamId: string; teamName: string; code: string }
export type Item = { id: string; name: string; group: string; values: Record<string, InputValue>; note: string; origin?: ItemOrigin }
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack' }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'
export type Snapshot = {
  id: string; at: string; scenario: string; parameters: Parameters; inputs: string[]; result: Result
  shelved?: ShelvedLine[]
  merge?: { pendingSegments: string[]; verifiedSegments: string[]; source?: 'merge' }
}
export type Handoff = { runId: string; at: string; note: string }

/* ---- 离线测绘合并领域模型 ---- */

export type TeamRef = { teamId: string; teamName: string; sourceCode?: string }

/** 一次带回的测绘文件回执（同一内容指纹只登记一次） */
export type SurveyReceipt = {
  id: string
  fileName: string
  fingerprint: string
  drawingVersion: string
  teamId: string
  teamName: string
  importedAt: string
  counts: { trays: number; junctions: number; lines: number; reports: number }
}

/** 接点：挂在某条原槽（trayKey）的指定米数处，米数按毫米取整做稳定身份 */
export type Junction = {
  id: string
  trayKey: string
  trayItemId: string
  meters: number
  label: string
  teams: TeamRef[]
  receiptIds: string[]
  note?: string
  createdAt: string
}

/** 某组对同一槽段上报的一份容量报数；冲突时全部保留 */
export type CapacityReport = {
  id: string
  segmentKey: string
  trayItemId: string
  teamId: string
  teamName: string
  value: number
  receiptId: string
  fileName: string
  sourceCode?: string
  reportedAt?: string
  at: string
}

/** 容量核定结论：选定某份报数或录入核定值；原始报数不删除 */
export type CapacityVerdict = {
  segmentKey: string
  value: number
  reportId?: string
  byRole: Role
  byLabel: string
  at: string
  note?: string
}

export type MergeOp =
  | { kind: 'upsertReceipt'; key: string; receipt: SurveyReceipt }
  | { kind: 'upsertItem'; key: string; item: Item }
  | { kind: 'upsertJunction'; key: string; junction: Junction }
  | { kind: 'upsertReport'; key: string; report: CapacityReport }

export type CapacityConflict = {
  segmentKey: string
  trayItemId: string
  trayName: string
  values: number[]
  reports: CapacityReport[]
  verdict?: CapacityVerdict
}

export type MergeSummary = {
  files: number
  traysAdded: number
  traysMatched: number
  linesAdded: number
  junctionsAdded: number
  junctionsMerged: number
  reportsAdded: number
  conflicts: number
  warnings: string[]
}

export type MergePlan = {
  id: string
  fingerprint: string
  drawingVersion: string
  files: { name: string; fingerprint: string; teamId: string; teamName: string }[]
  ops: MergeOp[]
  summary: MergeSummary
  conflicts: CapacityConflict[]
  errors: string[]
  createdAt: string
}

/** 持久化的合并会话：预览即落盘，中途退出后可凭同一指纹重试且不重复建实体 */
export type MergeSession = {
  id: string
  fingerprint: string
  status: 'ready' | 'applied'
  plan: MergePlan
  appliedKeys: string[]
  createdAt: string
  updatedAt: string
}

/** 演算时因待核槽段而被搁置（存在绕行/核定后路径）的线路 */
export type ShelvedLine = {
  id: string
  name: string
  from: string
  to: string
  pendingSegmentKeys: string[]
  reason: string
}

export type MergeContext = {
  junctions: Junction[]
  reports: CapacityReport[]
  verdicts: Record<string, CapacityVerdict>
}

export type State = {
  items: Item[]
  runs: Snapshot[]
  handoffs: Handoff[]
  role: Role
  surveys: SurveyReceipt[]
  junctions: Junction[]
  capacityReports: CapacityReport[]
  verdicts: Record<string, CapacityVerdict>
  mergeSessions: MergeSession[]
}
