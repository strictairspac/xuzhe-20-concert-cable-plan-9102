import { fingerprintText, junctionNodeId, parseJunctionRef, resolveEndpointRef } from './survey'
import type { SurveyFile } from './survey'
import type {
  CapacityConflict, CapacityReport, CapacityVerdict, InputValue, Item, Junction, MergeOp, MergePlan,
  MergeSummary, State, SurveyReceipt,
} from '../core/types'

export type PreparedSurveyFile = { name: string; text: string; survey: SurveyFile; fingerprint: string }

/** 容量报数与核定结论的最小结构（State 与 MergeContext 都满足） */
export type ReportState = {
  capacityReports: CapacityReport[]
  verdicts: Record<string, CapacityVerdict>
}

export function trayKeyOf(item: Item): string {
  const code = item.values.code
  return code !== undefined && String(code).trim() !== '' ? String(code).trim() : item.id
}

function safeIdPart(value: string): string {
  return value.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 48) || 'x'
}

function nowIso() { return new Date().toISOString() }

function upsertById<T extends { id: string }>(list: T[], entity: T): T[] {
  const index = list.findIndex(row => row.id === entity.id)
  if (index === -1) return [...list, entity]
  const next = [...list]
  next[index] = entity
  return next
}

export function applyOp(state: State, op: MergeOp): State {
  switch (op.kind) {
    case 'upsertReceipt':
      return { ...state, surveys: upsertById(state.surveys, op.receipt) }
    case 'upsertItem':
      return { ...state, items: upsertById(state.items, op.item) }
    case 'upsertJunction':
      return { ...state, junctions: upsertById(state.junctions, op.junction) }
    case 'upsertReport':
      return { ...state, capacityReports: upsertById(state.capacityReports, op.report) }
  }
}

/** 当前状态下的全部容量冲突（每份报数都保留；已核定的附带结论） */
export function selectConflicts(state: ReportState): CapacityConflict[] {
  const groups = new Map<string, CapacityReport[]>()
  for (const report of state.capacityReports) {
    const list = groups.get(report.segmentKey) ?? []
    list.push(report)
    groups.set(report.segmentKey, list)
  }
  const conflicts: CapacityConflict[] = []
  for (const [segmentKey, reports] of groups) {
    const values = [...new Set(reports.map(report => report.value))].sort((a, b) => a - b)
    if (values.length < 2) continue
    const trayItemId = reports[0].trayItemId
    const trayName = reports[0].segmentKey
    conflicts.push({
      segmentKey, trayItemId, trayName, values,
      reports: [...reports].sort((a, b) => a.teamId.localeCompare(b.teamId) || a.at.localeCompare(b.at)),
      verdict: state.verdicts[segmentKey],
    })
  }
  return conflicts.sort((a, b) => a.segmentKey.localeCompare(b.segmentKey, 'zh-CN'))
}

/** 尚未核定的冲突槽段键 —— 演算必须避开 */
export function pendingSegmentKeys(state: ReportState): Set<string> {
  return new Set(selectConflicts(state).filter(conflict => !conflict.verdict).map(conflict => conflict.segmentKey))
}

/** 槽段生效容量：核定结论 > 两组一致报数 > 录入原值；冲突未核定时返回 undefined */
export function effectiveCapacity(
  state: ReportState,
  segmentKey: string,
  fallback: number,
): number | undefined {
  const verdict = state.verdicts[segmentKey]
  if (verdict) return verdict.value
  const reports = state.capacityReports.filter(report => report.segmentKey === segmentKey)
  if (reports.length) {
    const values = [...new Set(reports.map(report => report.value))]
    if (values.length === 1) return values[0]
    return undefined
  }
  return fallback
}

/* ---------- 合并规划 ---------- */

export function buildMergePlan(current: State, files: PreparedSurveyFile[]): MergePlan {
  const at = nowIso()
  const planFingerprint = fingerprintText(files.map(file => file.fingerprint).sort().join('|'))
  const ops: MergeOp[] = []
  const errors: string[] = []
  const warnings: string[] = []

  const receipts: SurveyReceipt[] = files.map(file => ({
    id: 'rcp:' + file.fingerprint,
    fileName: file.name,
    fingerprint: file.fingerprint,
    drawingVersion: file.survey.drawingVersion,
    teamId: file.survey.teamId,
    teamName: file.survey.teamName,
    importedAt: at,
    counts: {
      trays: file.survey.trays.length,
      junctions: file.survey.junctions.length,
      lines: file.survey.lines.length,
      reports: file.survey.reports.length,
    },
  }))
  for (const receipt of receipts) ops.push({ kind: 'upsertReceipt', key: receipt.id, receipt })

  const summary: MergeSummary = {
    files: files.length, traysAdded: 0, traysMatched: 0, linesAdded: 0,
    junctionsAdded: 0, junctionsMerged: 0, reportsAdded: 0, conflicts: 0, warnings,
  }

  // 图版一致性提示
  const versions = [...new Set(files.map(file => file.survey.drawingVersion).filter(v => v && v !== '未标注图版' && v !== 'record-bundle'))]
  if (versions.length > 1) warnings.push('两份文件标注的图纸版本不一致（' + versions.join(' / ') + '），已按同一槽号合并，请先核对是否为同一版线槽图。')
  for (const file of files) warnings.push(...file.survey.warnings.map(w => `「${file.name}」${w}`))

  // 槽号/槽名别名 -> 工作区槽 Item id（含本批新建）
  const trayIndex = new Map<string, string>()
  // Item id -> 规范化槽段键（所有别名最终收敛到同一个 segmentKey）
  const trayCanonical = new Map<string, string>()
  for (const item of current.items) {
    if (String(item.values.type ?? '') === '线槽' || item.group === '线槽') {
      const canonical = trayKeyOf(item)
      trayIndex.set(canonical, item.id)
      if (item.name.trim()) trayIndex.set(item.name.trim(), item.id)
      trayCanonical.set(item.id, canonical)
    }
  }
  const plannedItemIds = new Set<string>()
  const matchedTrayKeys = new Set<string>()

  // 第一遍：线槽（原槽）匹配或新建
  for (const file of files) {
    const survey = file.survey
    for (const tray of survey.trays) {
      const key = tray.code.trim()
      const existingId = trayIndex.get(key)
      if (existingId) {
        const existing = current.items.find(item => item.id === existingId)
        if (existing) {
          const canonicalKey = trayCanonical.get(existingId) ?? key
          const values: Record<string, InputValue> = { ...existing.values, code: canonicalKey }
          if (!String(values.type ?? '')) values.type = '线槽'
          if (!textOrEmpty(values.from) && tray.from) values.from = tray.from
          if (!textOrEmpty(values.to) && tray.to) values.to = tray.to
          if ((values.length === undefined || values.length === '') && tray.length) values.length = tray.length
          if (values.quota === undefined || values.quota === '') values.quota = tray.capacity ?? existing.values.quota ?? 1
          const merged: Item = { ...existing, values }
          ops.push({ kind: 'upsertItem', key: merged.id, item: merged })
          if (!matchedTrayKeys.has(canonicalKey)) { matchedTrayKeys.add(canonicalKey); summary.traysMatched++ }
          continue
        }
      }
      let id = key
      if (current.items.some(item => item.id === id) || plannedItemIds.has(id)) id = 'svy:' + safeIdPart(key) + ':' + file.fingerprint.slice(4, 12)
      plannedItemIds.add(id)
      trayIndex.set(key, id)
      trayCanonical.set(id, key)
      const item: Item = {
        id,
        name: tray.name || key,
        group: '线槽',
        values: {
          type: '线槽', code: key,
          from: tray.from || '', to: tray.to || '',
          length: tray.length,
          quota: tray.capacity ?? 1,
          path: tray.path,
        },
        note: tray.note || `${survey.teamName}离线测绘带回（${file.name}）`,
        origin: { kind: 'survey', receiptId: 'rcp:' + file.fingerprint, teamId: survey.teamId, teamName: survey.teamName, code: key },
      }
      ops.push({ kind: 'upsertItem', key: id, item })
      summary.traysAdded++
    }
  }

  // 接点索引：状态已有 + 本批规划
  const junctionIndex = new Map<string, Junction>() // id -> entity（合并后的规划值）
  for (const junction of current.junctions) junctionIndex.set(junction.id, junction)
  const junctionCodeIndex = new Map<string, string>() // 队伍限定 code 与裸 code
  for (const junction of current.junctions) {
    for (const team of junction.teams) if (team.sourceCode) junctionCodeIndex.set(`${team.teamId}:${team.sourceCode}`, junction.id)
  }

  // 第二遍：接点（同一原槽不同米数 -> 不同稳定节点，全部保留；同米数合并归属）
  for (const file of files) {
    const survey = file.survey
    const localCodeIndex = new Map<string, string>()
    for (const junction of survey.junctions) {
      const aliasKey = junction.trayCode.trim()
      const trayItemId = trayIndex.get(aliasKey)
      if (!trayItemId) {
        errors.push(`接点「${junction.label}」引用的原槽 ${aliasKey} 不在合并范围内，无法挂接。`)
        continue
      }
      const trayKey = trayCanonical.get(trayItemId) ?? aliasKey
      const meters = Math.min(Math.max(junction.meters, 0), Number(
        current.items.find(item => item.id === trayItemId)?.values.length
        ?? survey.trays.find(tray => tray.code === aliasKey)?.length
        ?? junction.meters,
      ))
      const id = junctionNodeId(trayKey, meters)
      const teamId = junction.teamId ?? survey.teamId
      const teamName = junction.teamName ?? survey.teamName
      const receiptId = 'rcp:' + file.fingerprint
      const prior = junctionIndex.get(id)
      if (prior) {
        const teams = [...prior.teams]
        if (!teams.some(team => team.teamId === teamId && (team.sourceCode === junction.code || !junction.code))) {
          teams.push({ teamId, teamName, sourceCode: junction.code })
        }
        const receiptIds = [...new Set([...prior.receiptIds, receiptId])]
        const merged: Junction = {
          ...prior, meters, trayItemId,
          teams, receiptIds,
          label: prior.label || junction.label,
          note: prior.note || junction.note,
        }
        junctionIndex.set(id, merged)
        ops.push({ kind: 'upsertJunction', key: id, junction: merged })
        summary.junctionsMerged++
      } else {
        const entity: Junction = {
          id, trayKey, trayItemId, meters,
          label: junction.label || `${trayKey}+${meters}m 接点`,
          teams: [{ teamId, teamName, sourceCode: junction.code }],
          receiptIds: [receiptId],
          note: junction.note,
          createdAt: at,
        }
        junctionIndex.set(id, entity)
        ops.push({ kind: 'upsertJunction', key: id, junction: entity })
        summary.junctionsAdded++
      }
      if (junction.code) {
        localCodeIndex.set(junction.code, id)
        junctionCodeIndex.set(`${teamId}:${junction.code}`, id)
        junctionCodeIndex.set(junction.code, id)
      }
    }
    // 供本文件线路引用的接点编号
    for (const [code, nodeId] of localCodeIndex) junctionCodeIndex.set(code, nodeId)
  }

  // 第三遍：容量报数（同一槽段多份全部保留；按文件内去重）
  const plannedReportKeys = new Set<string>()
  for (const file of files) {
    const survey = file.survey
    const seen = new Set<string>()
    for (const report of survey.reports) {
      const aliasKey = report.trayCode.trim()
      const dedupeKey = `${aliasKey}|${report.value}|${report.sourceCode ?? ''}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      const trayItemId = trayIndex.get(aliasKey)
      if (!trayItemId) {
        errors.push(`容量报数引用的槽段 ${aliasKey} 不在合并范围内。`)
        continue
      }
      const trayKey = trayCanonical.get(trayItemId) ?? aliasKey
      const id = `cr:${trayKey}:${survey.teamId}:${file.fingerprint.slice(4)}`
      if (plannedReportKeys.has(id)) continue
      plannedReportKeys.add(id)
      const existingReport = current.capacityReports.find(reportRow => reportRow.id === id)
      if (existingReport) continue // 重试同一文件：报数已在状态中，幂等跳过
      const entity: CapacityReport = {
        id, segmentKey: trayKey, trayItemId,
        teamId: survey.teamId, teamName: survey.teamName,
        value: report.value, receiptId: 'rcp:' + file.fingerprint,
        fileName: file.name, sourceCode: report.sourceCode,
        reportedAt: survey.surveyedAt, at,
      }
      ops.push({ kind: 'upsertReport', key: id, report: entity })
      summary.reportsAdded++
    }
  }

  // 第四遍：线路（端点可指向接点米数节点，线路接到各自标的米数）
  const plannedLineIds = new Set<string>()
  for (const file of files) {
    const survey = file.survey
    for (const line of survey.lines) {
      const resolve = (raw: string): string => {
        const ref = parseJunctionRef(raw)
        if (!ref) return raw
        if (ref.nodeId) return ref.nodeId
        if (ref.trayCode && ref.meters !== undefined) return junctionNodeId(ref.trayCode, ref.meters)
        if (ref.code) {
          const qualified = junctionCodeIndex.get(`${survey.teamId}:${ref.code}`)
          if (qualified) return qualified
          const bare = junctionCodeIndex.get(ref.code)
          if (bare) return bare
        }
        return resolveEndpointRef(raw, { junctionByCode: junctionCodeIndex, junctionByPosition: junctionCodeIndex })
      }
      const from = resolve(line.from)
      const to = resolve(line.to)
      const id = 'ln:' + safeIdPart(survey.teamId) + ':' + safeIdPart(line.code)
      const already = current.items.some(item => item.id === id) || plannedLineIds.has(id)
      if (already) continue
      plannedLineIds.add(id)
      const item: Item = {
        id,
        name: line.name,
        group: '端口',
        values: {
          type: '线路', from, to,
          length: line.length,
          quota: Math.min(10, Math.max(1, Math.round(line.priority))),
          path: line.path,
          code: line.code,
        },
        note: line.note || `${survey.teamName}带回 · ${file.name}`,
        origin: { kind: 'survey', receiptId: 'rcp:' + file.fingerprint, teamId: survey.teamId, teamName: survey.teamName, code: line.code },
      }
      ops.push({ kind: 'upsertItem', key: id, item })
      summary.linesAdded++
    }
  }

  // 预览用冲突视图（状态 + 本规划将写入的报数）
  const projected: State = {
    ...current,
    capacityReports: [
      ...current.capacityReports,
      ...ops.filter((op): op is Extract<MergeOp, { kind: 'upsertReport' }> => op.kind === 'upsertReport').map(op => op.report),
    ],
  }
  const conflicts = selectConflicts(projected)
  summary.conflicts = conflicts.filter(conflict => !conflict.verdict).length
  if (summary.conflicts > 0) warnings.push(`发现 ${summary.conflicts} 个槽段两组容量报数不一致，已保留全部报数并标记待核，演算将避开这些槽段。`)

  return {
    id: 'ms:' + planFingerprint,
    fingerprint: planFingerprint,
    drawingVersion: versions[0] ?? files[0]?.survey.drawingVersion ?? '未标注图版',
    files: files.map(file => ({
      name: file.name, fingerprint: file.fingerprint,
      teamId: file.survey.teamId, teamName: file.survey.teamName,
    })),
    ops, summary, conflicts, errors, createdAt: at,
  }
}

function textOrEmpty(value: unknown): boolean {
  return value === undefined || value === null || String(value).trim() === ''
}
