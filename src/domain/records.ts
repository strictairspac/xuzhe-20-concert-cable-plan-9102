import type { Field, Item } from '../core/types'

export const fields: Field[] = [
  { key: 'type', label: '记录类型', type: 'select', options: ['线槽', '线路'] },
  { key: 'from', label: '起点', type: 'text' },
  { key: 'to', label: '终点', type: 'text' },
  { key: 'length', label: '实长 / 线盘长', type: 'number', unit: 'm', min: 1, max: 200 },
  { key: 'quota', label: '容量 / 优先级', type: 'number', min: 1, max: 10 },
  { key: 'path', label: '路径类型', type: 'select', options: ['场边', '北通道', '横跨', '端口'] },
]

export const seedRecords: Item[] = [
  { id: 'C1', name: '控台到北转角', group: '线槽', values: { type: '线槽', from: 'FOH', to: '北角', length: 14, quota: 3, path: '北通道' }, note: '16 时装台车进出' },
  { id: 'C2', name: '控台到西转角', group: '线槽', values: { type: '线槽', from: 'FOH', to: '西角', length: 18, quota: 1, path: '场边' }, note: '仅有一个空线位' },
  { id: 'C3', name: '北侧勾连西转角', group: '线槽', values: { type: '线槽', from: '北角', to: '西角', length: 7, quota: 2, path: '横跨' }, note: '临时跨过推箱通道' },
  { id: 'C4', name: '北转角到舞台', group: '线槽', values: { type: '线槽', from: '北角', to: '台口', length: 12, quota: 3, path: '场边' }, note: '舞台左面接入' },
  { id: 'C5', name: '西转角到舞台', group: '线槽', values: { type: '线槽', from: '西角', to: '台口', length: 14, quota: 2, path: '场边' }, note: '舞台右面接入' },
  { id: 'C6', name: '舞台到字幕工作位', group: '线槽', values: { type: '线槽', from: '台口', to: '字幕位', length: 7, quota: 2, path: '场边' }, note: '线槽靠后挡板' },
  { id: 'P1', name: '返送监听', group: '端口', values: { type: '线路', from: 'FOH', to: '台口', length: 42, quota: 1, path: '端口' }, note: '优先级 1，须先通' },
  { id: 'P2', name: '字幕联络', group: '端口', values: { type: '线路', from: 'FOH', to: '字幕位', length: 45, quota: 2, path: '端口' }, note: '彩排前接入' },
  { id: 'P3', name: '录音回送', group: '端口', values: { type: '线路', from: 'FOH', to: '台口', length: 36, quota: 3, path: '端口' }, note: '普通接入' },
]
