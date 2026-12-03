import type { Field, Scenario } from '../core/types'

export const controls: Field[] = [
  { key: 'north', label: '北通道', type: 'select', options: ['开放', '封闭'] },
  { key: 'penalty', label: '横跨等效代价', type: 'number', unit: 'm', min: 0, max: 90 },
  { key: 'allowance', label: '线盘预留', type: 'number', unit: 'm', min: 0, max: 15 },
]

export const scenarios: Scenario[] = [
  { name: '常规装台', description: '双通道开放，为每卷保留 2 米两端余线。', values: { north: '开放', penalty: 8, allowance: 2 } },
  { name: '北通道临时封闭', description: '装台车停在北侧，关键线路先抢西侧线位。', values: { north: '封闭', penalty: 8, allowance: 2 } },
  { name: '多留舞台盘线', description: '所有支路预留 9 米，查验接近长度上限的线盘。', values: { north: '开放', penalty: 8, allowance: 9 } },
]
