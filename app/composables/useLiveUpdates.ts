import { useProjectStore } from '~/stores/project'

const RETRY_AFTER = 5000

/** Counts the changes heard in any project, for pages that reach across them. */
export const useProjectSignals = () => useState('project-signals', () => 0)

/**
 * Listens to the server's change signals (GET /api/v1/live) as long as the layout is on screen, and has the store read
 * what changed. A hidden tab does not listen: browsers allow only a few connections per site.
 */
export function useLiveUpdates() {
  const store = useProjectStore()
  const notifications = useNotifications()
  const projectSignals = useProjectSignals()
  let source: EventSource | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  // ponytail: a change between loading the page and the first `ready` shows up with the next signal. If that matters,
  // sync on the first one too, at the cost of loading every page twice.
  let connectedBefore = false

  function connect() {
    disconnect()
    if (document.hidden) return
    source = new EventSource('/api/v1/live')
    source.addEventListener('ready', () => {
      // Signals sent while the connection was gone are lost.
      if (connectedBefore) {
        store.sync()
        projectSignals.value++
        void notifications.refresh()
      }
      connectedBefore = true
    })
    source.addEventListener('project', (event) => {
      store.sync(event.data)
      projectSignals.value++
    })
    source.addEventListener('user', () => void notifications.refresh())
    source.addEventListener('error', () => {
      // The browser reconnects by itself after a lost connection, but not after an error answer (a proxy's 502).
      if (source?.readyState === EventSource.CLOSED) retry = setTimeout(connect, RETRY_AFTER)
    })
  }

  function disconnect() {
    clearTimeout(retry)
    source?.close()
    source = undefined
  }

  onMounted(() => {
    connect()
    document.addEventListener('visibilitychange', connect)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', connect)
    disconnect()
  })
}
