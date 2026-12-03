import { evaluateWithMerge } from '../domain/analysis'
import type { Item, MergeContext, Parameters, Snapshot } from './types'

export function createSnapshot(
  items: Item[],
  values: Parameters,
  scenario: string,
  merge?: MergeContext,
): Snapshot {
  const inputs = items.map(item => item.name + ' · ' + item.id)
  const parameters = { ...values }
  const { result, shelved, pendingSegments } = evaluateWithMerge(items, parameters, merge)
  return {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    scenario, parameters, inputs, result,
    shelved,
    merge: {
      pendingSegments,
      verifiedSegments: Object.keys(merge?.verdicts ?? {}),
      source: merge ? 'merge' : undefined,
    },
  }
}
