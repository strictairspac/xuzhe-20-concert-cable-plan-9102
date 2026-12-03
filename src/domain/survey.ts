/**
 * 离线测绘文件解析。
 *
 *  canonical 格式（xq-survey/1，两组各自导出的 JSON）：
 * {
 *   "format": "xq-survey", "version": 1,
 *   "drawingVersion": "DWG-XZ-20",          // 两组持有的同一版线槽图
 *   "team": { "id": "jia", "name": "甲测绘组" },
 *   "surveyedAt": "2026-12-03T15:40:00+08:00",
 *   "trays": [ { "code": "C4", "name": "北转角到舞台", "from": "北角", "to": "台口",
 *                "length": 12, "capacity": 2, "path": "场边" } ],
 *   "junctions": [ { "code": "JA-1", "trayCode": "C4", "meters": 4.5, "label": "甲组接点 C4+4.5" } ],
 *   "lines": [ { "code": "LA-1", "name": "甲组舞台左支路", "from": "北角",
 *                "to": "jct:C4:4500", "length": 8, "priority": 2, "path": "端口" } ],
 *   "capacityReports": [ { "trayCode": "C4", "value": 2 } ]   // 可选，缺省取 trays[].capacity
 * }
 *
 * 同时兼容：中文字段别名、裸记录数组 / { items|records } 记录包（type 为 线槽|线路|接点）、
 * 以及 "C4+4.5m" 这类米数引用。
 */

export type RawSurveyFile = { name: string; text: string }

export type SurveyTray = {
  code: string
  name: string
  from: string
  to: string
  length: number
  capacity?: number
  path: string
  note?: string
}
export type SurveyJunction = {
  code?: string
  trayCode: string
  meters: number
  label: string
  teamId?: string
  teamName?: string
  note?: string
}
export type SurveyLine = {
  code: string
  name: string
  from: string
  to: string
  length: number
  priority: number
  path: string
  note?: string
}
export type SurveyReport = { trayCode: string; value: number; sourceCode?: string }
export type SurveyFile = {
  drawingVersion: string
  teamId: string
  teamName: string
  surveyedAt?: string
  trays: SurveyTray[]
  junctions: SurveyJunction[]
  lines: SurveyLine[]
  reports: SurveyReport[]
  warnings: string[]
}
export type ParseOutcome = { ok: true; survey: SurveyFile; fingerprint: string } | { ok: false; error: string }

/* ---------- 工具 ---------- */

export function fingerprintText(text: string): string {
  // FNV-1a 32bit + 长度，足够区分同批文件内容；同内容重试得到同一指纹
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return 'fnv' + (hash >>> 0).toString(16).padStart(8, '0') + '-' + text.length.toString(36)
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && record[key] !== '') return record[key]
  }
  return undefined
}

function textOf(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join('/')
  const record = asRecord(value)
  return record ? textOf(pick(record, ['name', 'label', 'id', 'code'])) : ''
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const matched = value.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
    if (matched) return Number(matched[0])
  }
  return undefined
}

const PATH_ALIASES: Record<string, string> = {
  '北通道': '北通道', 北: '北通道', north: '北通道', 'north-channel': '北通道',
  '场边': '场边', 边: '场边', 场边通道: '场边', edge: '场边', side: '场边',
  '横跨': '横跨', 跨: '横跨', cross: '横跨', crossing: '横跨',
  '端口': '端口', 端口线路: '端口', port: '端口', terminal: '端口',
}
function normalizePath(value: unknown, fallback: string) {
  const raw = textOf(value)
  if (!raw) return fallback
  const hit = PATH_ALIASES[raw.trim()] ?? PATH_ALIASES[raw.trim().toLowerCase()]
  return hit ?? raw
}

/** 解析 "4.5"、"4.5m"、"C4+4.5"、"C4:4.5m"、{meters:4.5} 等米数表达 */
export function parseMeters(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const record = asRecord(value)
  if (record) return numberOf(pick(record, ['meters', 'meter', 'offset', 'mileage', 'position', 'value', '米数', '位置']))
  if (typeof value === 'string') {
    const plus = value.split(/[+＋:：]/).pop() ?? value
    return numberOf(plus) ?? numberOf(value)
  }
  return undefined
}

/** 把 "C4+4.5" / "junction:C4:4500" / 接点引用统一成节点引用描述 */
export function parseJunctionRef(value: unknown): { trayCode?: string; meters?: number; code?: string; nodeId?: string } | undefined {
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    const trayCode = textOf(pick(record, ['trayCode', 'tray', 'trayId', '槽号', '原槽'])) || undefined
    const meters = parseMeters(pick(record, ['meters', 'offset', 'position', '米数']))
    const code = textOf(pick(record, ['code', 'id', 'junctionCode', '接点编号'])) || undefined
    const nodeId = textOf(pick(record, ['nodeId', 'node', 'junctionId'])) || undefined
    if (trayCode || meters !== undefined || code || nodeId) return { trayCode, meters, code, nodeId }
    return undefined
  }
  if (typeof value !== 'string') return undefined
  const raw = value.trim()
  let match = raw.match(/^jct:(.+):(-?\d+)$/)
  if (match) return { trayCode: match[1], meters: Number(match[2]) / 1000, nodeId: raw }
  match = raw.match(/^junction:(.+)$/i)
  if (match) return { code: match[1] }
  match = raw.match(/^(.+?)[+＋](-?\d+(?:\.\d+)?)\s*m?$/)
  if (match) return { trayCode: match[1].trim(), meters: Number(match[2]) }
  match = raw.match(/^(.+?)[:：](-?\d+(?:\.\d+)?)\s*m?$/)
  if (match && /\d/.test(match[2])) return { trayCode: match[1].trim(), meters: Number(match[2]) }
  return undefined
}

/* ---------- 记录包（旧/通用 JSON）适配 ---------- */

function surveyFromRecordBundle(records: unknown[], fileName: string, warnings: string[]): SurveyFile {
  const stem = fileName.replace(/\.(json|txt)$/i, '').trim() || '未命名测绘组'
  const teamId = 'file:' + fingerprintText(JSON.stringify(records)).slice(4, 12)
  const trays: SurveyTray[] = []
  const junctions: SurveyJunction[] = []
  const lines: SurveyLine[] = []
  const reports: SurveyReport[] = []
  for (const rawRecord of records) {
    const item = asRecord(rawRecord)
    if (!item) continue
    // 既可能是应用 Item 形态 { id,name,group,values:{...} }，也可能是平铺字段
    const values = asRecord(item.values) ?? item
    const type = textOf(pick(values, ['type', '记录类型', 'kind'])) || textOf(item.group)
    const id = textOf(item.id) || textOf(pick(values, ['code', 'id']))
    const name = textOf(item.name) || textOf(pick(values, ['name', '名称'])) || id
    const common = {
      note: textOf(item.note) || textOf(pick(values, ['note', '备注'])) || undefined,
    }
    if (type.includes('接点') || type === 'junction' || type === 'tap') {
      const trayCode = textOf(pick(values, ['trayCode', 'tray', 'trayId', '槽号', '原槽', '槽']))
      const meters = parseMeters(pick(values, ['meters', 'offset', 'mileage', 'position', '米数', '位置', 'at']))
      if (!trayCode || meters === undefined) { warnings.push(`接点「${name}」缺少原槽或米数，已跳过。`); continue }
      junctions.push({ code: id || undefined, trayCode, meters, label: name || `${trayCode}+${meters}m 接点`, ...common })
    } else if (type.includes('线路') || type === 'line' || type === 'signal') {
      lines.push({
        code: id || name, name,
        from: textOf(pick(values, ['from', 'start', '起点'])) || 'FOH',
        to: textOf(pick(values, ['to', 'end', '终点'])) || '',
        length: numberOf(pick(values, ['length', '实长', '线盘长', '长度'])) ?? 0,
        priority: numberOf(pick(values, ['quota', 'priority', '优先级'])) ?? 5,
        path: normalizePath(pick(values, ['path', 'pathType', '路径类型', '通道']), '端口'),
        ...common,
      })
    } else if (type.includes('线槽') || type === 'tray' || type === 'edge') {
      const code = textOf(pick(values, ['code', 'trayCode', '槽号', '编号'])) || id || name
      const capacity = numberOf(pick(values, ['capacity', 'quota', '容量', '容量报数', '线位']))
      trays.push({
        code, name: name || code,
        from: textOf(pick(values, ['from', 'start', '起点'])),
        to: textOf(pick(values, ['to', 'end', '终点'])),
        length: numberOf(pick(values, ['length', 'meters', '实长', '长度'])) ?? 0,
        capacity,
        path: normalizePath(pick(values, ['path', 'pathType', '路径类型', '通道']), '场边'),
        ...common,
      })
      if (capacity !== undefined) reports.push({ trayCode: code, value: capacity })
    }
  }
  return { drawingVersion: 'record-bundle', teamId, teamName: stem, trays, junctions, lines, reports, warnings }
}

/* ---------- 主解析 ---------- */

export function parseSurveyText(text: string, fileName: string): ParseOutcome {
  const fingerprint = fingerprintText(text)
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, error: `「${fileName}」不是有效的 JSON 文件，请使用录入页导出的测绘 JSON。` }
  }
  const warnings: string[] = []

  // 裸数组 / { items | records | data: [...] } 记录包
  let bundle: unknown[] | undefined
  if (Array.isArray(data)) bundle = data
  else {
    const record = asRecord(data)
    const candidate = record && pick(record, ['items', 'records', 'data', 'list'])
    if (Array.isArray(candidate)) bundle = candidate
  }
  if (bundle) {
    const survey = surveyFromRecordBundle(bundle, fileName, warnings)
    if (!survey.trays.length && !survey.junctions.length && !survey.lines.length)
      return { ok: false, error: `「${fileName}」里没有识别到线槽、接点或线路记录。` }
    return { ok: true, survey, fingerprint }
  }

  const root = asRecord(data)
  if (!root) return { ok: false, error: `「${fileName}」的顶层结构应为对象或记录数组。` }

  const format = textOf(pick(root, ['format', 'type', 'kind']))
  const isSurvey = format.includes('survey') || format.includes('测绘') || !!pick(root, ['trays', 'junctions'])
  if (!isSurvey && !pick(root, ['trays', 'edges', 'segments', '槽段', '线槽', 'junctions', 'taps', '接点']))
    return { ok: false, error: `「${fileName}」缺少 trays / junctions 等测绘内容，无法合并。` }

  const drawingVersion = textOf(pick(root, ['drawingVersion', 'drawing', 'drawing_version', '图纸版本', '图版本', 'version'])) || '未标注图版'
  const teamRaw = pick(root, ['team', 'teamInfo', 'crew', 'group', 'teamName', '测绘组', '小组'])
  let teamId = ''
  let teamName = ''
  const teamRecord = asRecord(teamRaw)
  if (teamRecord) {
    teamId = textOf(pick(teamRecord, ['id', 'teamId', 'code']))
    teamName = textOf(pick(teamRecord, ['name', 'teamName', 'label']))
  } else {
    teamName = textOf(teamRaw)
  }
  if (!teamName) teamName = fileName.replace(/\.(json|txt)$/i, '').trim() || '未署名测绘组'
  if (!teamId) teamId = 'team:' + fingerprint.slice(4, 12)

  const surveyedAt = textOf(pick(root, ['surveyedAt', 'surveyTime', 'at', '测绘时间'])) || undefined

  const trays: SurveyTray[] = []
  const trayRows = pick(root, ['trays', 'traySegments', 'edges', 'segments', '槽段', '线槽'])
  if (Array.isArray(trayRows)) {
    for (const row of trayRows) {
      const record = asRecord(row)
      if (!record) continue
      const code = textOf(pick(record, ['code', 'id', 'trayId', 'segmentKey', '槽号', '编号', 'key']))
      const length = numberOf(pick(record, ['length', 'meters', 'len', '实长', '长度', '米数']))
      if (!code) { warnings.push('存在没有槽号的线槽，已跳过。'); continue }
      if (length === undefined || length <= 0) { warnings.push(`线槽 ${code} 缺少有效长度，已跳过。`); continue }
      const capacity = numberOf(pick(record, ['capacity', 'quota', 'cap', '容量', '容量报数', '线位']))
      trays.push({
        code,
        name: textOf(pick(record, ['name', 'label', '名称'])) || code,
        from: textOf(pick(record, ['from', 'start', 'origin', 'fromNode', '起点'])),
        to: textOf(pick(record, ['to', 'end', 'destination', 'toNode', '终点'])),
        length,
        capacity,
        path: normalizePath(pick(record, ['path', 'pathType', 'channel', 'route', '路径类型', '通道']), '场边'),
        note: textOf(pick(record, ['note', 'remark', '备注'])) || undefined,
      })
    }
  }

  const junctions: SurveyJunction[] = []
  const junctionRows = pick(root, ['junctions', 'taps', 'junctionPoints', 'points', '接点', '接点列表'])
  if (Array.isArray(junctionRows)) {
    for (const row of junctionRows) {
      const record = asRecord(row)
      if (!record) continue
      const trayCode = textOf(pick(record, ['trayCode', 'tray', 'trayId', 'segment', '槽号', '原槽', '所属槽']))
      const meters = parseMeters(pick(record, ['meters', 'meter', 'offset', 'mileage', 'position', 'at', '米数', '位置']))
      if (!trayCode || meters === undefined) { warnings.push(`接点「${textOf(pick(record, ['name', 'label'])) || '未命名'}」缺少原槽或米数，已跳过。`); continue }
      const ownTeam = asRecord(pick(record, ['team']))
      junctions.push({
        code: textOf(pick(record, ['code', 'id', 'junctionId', '接点编号'])) || undefined,
        trayCode,
        meters,
        label: textOf(pick(record, ['label', 'name', '名称'])) || `${trayCode}+${meters}m 接点`,
        teamId: textOf(pick(record, ['teamId', 'team'])) || ownTeam ? textOf(pick(ownTeam!, ['id', 'teamId'])) || undefined : undefined,
        teamName: textOf(pick(record, ['teamName', 'teamLabel'])) || (ownTeam ? textOf(pick(ownTeam, ['name', 'teamName'])) : '') || undefined,
        note: textOf(pick(record, ['note', 'remark', '备注'])) || undefined,
      })
    }
  }

  const lines: SurveyLine[] = []
  const lineRows = pick(root, ['lines', 'signals', 'routes', 'circuits', '线路'])
  if (Array.isArray(lineRows)) {
    for (const row of lineRows) {
      const record = asRecord(row)
      if (!record) continue
      const code = textOf(pick(record, ['code', 'id', 'lineId', '线路编号']))
      const name = textOf(pick(record, ['name', 'label', '名称'])) || code || '未命名线路'
      const from = textOf(pick(record, ['from', 'start', 'origin', '起点']))
      const to = textOf(pick(record, ['to', 'end', 'destination', '终点']))
      const length = numberOf(pick(record, ['length', 'cableLength', 'realLength', '实长', '线盘长', '长度']))
      if (!from || !to) { warnings.push(`线路「${name}」缺少起终点，已跳过。`); continue }
      if (length === undefined || length <= 0) { warnings.push(`线路「${name}」缺少有效实长，已跳过。`); continue }
      lines.push({
        code: code || name, name, from, to, length,
        priority: numberOf(pick(record, ['priority', 'quota', '优先级'])) ?? 5,
        path: normalizePath(pick(record, ['path', 'pathType', '路径类型']), '端口'),
        note: textOf(pick(record, ['note', 'remark', '备注'])) || undefined,
      })
    }
  }

  const reports: SurveyReport[] = []
  const reportRows = pick(root, ['capacityReports', 'capacityReport', 'reports', '容量报数', '容量'])
  if (Array.isArray(reportRows)) {
    for (const row of reportRows) {
      const record = asRecord(row)
      if (!record) continue
      const trayCode = textOf(pick(record, ['trayCode', 'tray', 'trayId', 'segmentKey', '槽号', '原槽']))
      const value = numberOf(pick(record, ['value', 'capacity', 'quota', '容量', '报数']))
      if (trayCode && value !== undefined) reports.push({ trayCode, value, sourceCode: textOf(pick(record, ['code', 'id'])) || undefined })
    }
  }
  // trays[].capacity 也是一份报数
  for (const tray of trays) if (tray.capacity !== undefined) reports.push({ trayCode: tray.code, value: tray.capacity })

  if (!trays.length && !junctions.length && !lines.length && !reports.length)
    return { ok: false, error: `「${fileName}」中没有可合并的测绘内容。` }

  // 米数越界只告警不丢数据，图构建时做防御性夹取
  for (const junction of junctions) {
    const tray = trays.find(item => item.code === junction.trayCode)
    if (tray && (junction.meters < -1e-6 || junction.meters > tray.length + 1e-6))
      warnings.push(`接点「${junction.label}」米数 ${junction.meters} 超出 ${junction.trayCode} 槽长 ${tray.length}，将按槽端处理。`)
  }

  return { ok: true, survey: { drawingVersion, teamId, teamName, surveyedAt, trays, junctions, lines, reports, warnings }, fingerprint }
}

/** 把文件里的接点/引用解析成稳定节点 id（供合并规划与图构建共用） */
export function junctionNodeId(trayKey: string, meters: number): string {
  return `jct:${trayKey}:${Math.round(meters * 1000)}`
}

export function resolveEndpointRef(raw: string, index: {
  junctionByCode: Map<string, string>
  junctionByPosition: Map<string, string>
}): string {
  const ref = parseJunctionRef(raw)
  if (!ref) return raw
  if (ref.nodeId) return ref.nodeId
  if (ref.trayCode && ref.meters !== undefined) return junctionNodeId(ref.trayCode, ref.meters)
  if (ref.code) {
    const byCode = index.junctionByCode.get(ref.code)
    if (byCode) return byCode
    const byPosition = index.junctionByPosition.get(ref.code)
    if (byPosition) return byPosition
  }
  return raw
}
