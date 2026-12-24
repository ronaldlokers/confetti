import { useProjectStore } from '~/stores/project'

/** Holds live updates back while `busy`, so a refresh never moves what someone is dragging or editing in a list. */
export function useLiveHold(busy: () => boolean) {
  const store = useProjectStore()
  let held = false
  const hold = (value: boolean) => {
    if (value === held) return
    held = value
    store.liveHolds += value ? 1 : -1
  }
  watch(busy, hold, { flush: 'sync' })
  onScopeDispose(() => hold(false))
}
