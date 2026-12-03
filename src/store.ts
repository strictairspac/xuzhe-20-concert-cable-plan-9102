import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { workspace } from './core/state'

const store = createStore(() => ({ state: workspace.state() }))
workspace.subscribe(() => store.setState({ state: workspace.state() }))

export function useWorkspace() {
  return useStore(store).state
}

export { workspace }

// 便于离线验收脚本与浏览器内排查调用同一套合并/演算逻辑
if (typeof globalThis !== 'undefined') {
  (globalThis as unknown as { __xqWorkspace?: typeof workspace }).__xqWorkspace = workspace
}
