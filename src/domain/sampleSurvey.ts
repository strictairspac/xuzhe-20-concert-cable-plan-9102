import type { RawSurveyFile, SurveyJunction, SurveyLine, SurveyTray } from './survey'

/**
 * 内置演示用的两组离线测绘文件：
 * - 两组持同一版图 DWG-XZ-2026-12，均复述 C1..C6 原槽；
 * - 甲、乙在同一条原槽 C4 的不同米数（4.5m / 9.0m）各加一个接点；
 * - 两组对 C4 分别报容量 2 与 4（冲突待核），其余槽段报数一致；
 * - 甲组新增 C7（北角→左灯位）与左灯线路，乙组新增 C8（台口→右灯位）与右灯线路，
 *   用于验证“其余已合并改动照常演算”；
 * - 两组各有一条线路接到自己在 C4 上的接点米数，C4 待核期间被搁置，核定后接回。
 */

export const SAMPLE_DRAWING_VERSION = 'DWG-XZ-2026-12'

const baseTrays: Array<SurveyTray & { capacity: number }> = [
  { code: 'C1', name: '控台到北转角', from: 'FOH', to: '北角', length: 14, path: '北通道', capacity: 3 },
  { code: 'C2', name: '控台到西转角', from: 'FOH', to: '西角', length: 18, path: '场边', capacity: 1 },
  { code: 'C3', name: '北侧勾连西转角', from: '北角', to: '西角', length: 7, path: '横跨', capacity: 2 },
  { code: 'C4', name: '北转角到舞台', from: '北角', to: '台口', length: 12, path: '场边', capacity: 3 },
  { code: 'C5', name: '西转角到舞台', from: '西角', to: '台口', length: 14, path: '场边', capacity: 2 },
  { code: 'C6', name: '舞台到字幕工作位', from: '台口', to: '字幕位', length: 7, path: '场边', capacity: 2 },
]

type TeamExtra = { trays?: SurveyTray[]; junctions?: SurveyJunction[]; lines?: SurveyLine[] }

function teamFile(team: { id: string; name: string }, fileName: string, capacityC4: number, extra: TeamExtra): RawSurveyFile {
  const trays: Array<SurveyTray & { capacity: number }> = [
    ...baseTrays.map(tray => ({ ...tray, capacity: tray.code === 'C4' ? capacityC4 : tray.capacity })),
    ...(extra.trays ?? []).map(tray => ({ ...tray, capacity: tray.capacity ?? 1 })),
  ]
  const payload = {
    format: 'xq-survey',
    version: 1,
    drawingVersion: SAMPLE_DRAWING_VERSION,
    team,
    surveyedAt: '2026-12-03T15:40:00+08:00',
    note: '同一版线槽图离线测绘带回',
    trays,
    junctions: extra.junctions ?? [],
    lines: extra.lines ?? [],
  }
  return { name: fileName, text: JSON.stringify(payload, null, 2) }
}

export function sampleSurveyFiles(): RawSurveyFile[] {
  const jia = teamFile(
    { id: 'jia', name: '甲测绘组' },
    '测绘带回-甲组.json',
    2,
    {
      trays: [
        { code: 'C7', name: '北转角到左灯位', from: '北角', to: '左灯位', length: 9, capacity: 2, path: '场边', note: '甲组补测新槽段' },
      ],
      junctions: [
        { code: 'JA-J1', trayCode: 'C4', meters: 4.5, label: '甲组接点 C4+4.5', note: '舞台左面分流点' },
      ],
      lines: [
        { code: 'JA-L1', name: '甲组·舞台左支路', from: '北角', to: 'C4+4.5', length: 8, priority: 2, path: '端口', note: '线路接到甲组标的 4.5m 接点' },
        { code: 'JA-L2', name: '甲组·左灯联络', from: 'FOH', to: '左灯位', length: 26, priority: 3, path: '端口', note: '经甲组新增 C7 槽段' },
      ],
    },
  )
  const yi = teamFile(
    { id: 'yi', name: '乙测绘组' },
    '测绘带回-乙组.json',
    4,
    {
      trays: [
        { code: 'C8', name: '舞台到右灯位', from: '台口', to: '右灯位', length: 5, capacity: 2, path: '场边', note: '乙组补测新槽段' },
      ],
      junctions: [
        { code: 'YB-J1', trayCode: 'C4', meters: 9, label: '乙组接点 C4+9.0', note: '舞台右面分流点' },
      ],
      lines: [
        { code: 'YB-L1', name: '乙组·舞台右支路', from: 'C4+9', to: '台口', length: 6, priority: 2, path: '端口', note: '线路接到乙组标的 9.0m 接点' },
        { code: 'YB-L2', name: '乙组·右灯联络', from: '台口', to: '右灯位', length: 12, priority: 3, path: '端口', note: '经乙组新增 C8 槽段' },
      ],
    },
  )
  return [jia, yi]
}
