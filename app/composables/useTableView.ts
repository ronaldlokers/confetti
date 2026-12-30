type TableView = { hidden: string[], sort: string, direction: 'asc' | 'desc' }

const DEFAULT: TableView = { hidden: [], sort: 'key', direction: 'asc' }

/**
 * The table's columns and sort, remembered per project in this browser. Hidden columns are stored, not shown ones, so a
 * new custom field shows up by itself. `ready` turns true once the stored view is read, which only the browser can.
 */
export function useTableView(projectId: string) {
  const storageKey = `confetti-table-${projectId}`
  const view = ref<TableView>({ ...DEFAULT })
  const ready = ref(false)

  onMounted(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Partial<TableView>
      view.value = {
        hidden: Array.isArray(stored.hidden) ? stored.hidden.filter(id => typeof id === 'string') : [],
        sort: typeof stored.sort === 'string' ? stored.sort : DEFAULT.sort,
        direction: stored.direction === 'desc' ? 'desc' : 'asc'
      }
    } catch {
      // Unreadable (edited by hand, or storage is blocked): the default view.
    }
    ready.value = true
  })

  function set(next: Partial<TableView>) {
    view.value = { ...view.value, ...next }
    try {
      localStorage.setItem(storageKey, JSON.stringify(view.value))
    } catch {
      // Full or blocked storage: the view still works, it is just not remembered.
    }
  }

  const sortBy = (column: string) => set({ sort: column, direction: view.value.sort === column && view.value.direction === 'asc' ? 'desc' : 'asc' })
  const toggleColumn = (column: string) => set({
    hidden: view.value.hidden.includes(column) ? view.value.hidden.filter(id => id !== column) : [...view.value.hidden, column]
  })
  const reset = () => set({ hidden: [] })

  return { view, ready, sortBy, toggleColumn, reset }
}
