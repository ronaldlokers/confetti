import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { useProjectStore } from './project'

const apiFetch = vi.fn()
const sectionItems = [
  { key: 'ready', name: 'Ready', position: 0 },
  { key: 'sprint-13', name: 'Sprint 13', position: 1 },
  { key: 'inbox', name: 'Inbox', position: 2 }
]
const sectionsFetch = vi.fn(() => Promise.resolve({ items: sectionItems }))

vi.stubGlobal('ref', ref)
vi.stubGlobal('nextTick', () => Promise.resolve())
// Sections have their own endpoint; keep them out of the ordered mocks of the other requests.
vi.stubGlobal('useRequestFetch', () => (url: string, ...rest: unknown[]) =>
  url.endsWith('/sections') ? sectionsFetch() : apiFetch(url, ...rest))

const toastAdd = vi.fn()
const refreshNuxtData = vi.fn()
vi.stubGlobal('useToast', () => ({ add: toastAdd }))
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
vi.stubGlobal('refreshNuxtData', refreshNuxtData)

const card = {
  id: '00000000-0000-4000-8000-000000000001',
  key: 'CF-1',
  type: 'issue' as const,
  title: 'Original title',
  backlogSection: 'inbox' as const,
  status: 'todo' as const,
  rank: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

describe('project store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    apiFetch.mockReset()
    sectionsFetch.mockClear()
    toastAdd.mockClear()
    refreshNuxtData.mockClear()
  })

  test('tells the person their role does not allow a refused action and reloads the role', async () => {
    const store = useProjectStore()
    apiFetch.mockRejectedValueOnce({ statusCode: 403 })

    await expect(store.updateCard('CF-1', { title: 'New' })).rejects.toBeDefined()

    expect(toastAdd).toHaveBeenCalledTimes(1)
    expect(toastAdd.mock.calls[0]![0]).toMatchObject({ title: 'projects.roles.refused.title', color: 'error' })
    expect(refreshNuxtData).toHaveBeenCalledWith(['sidebar-projects', 'archived-projects'])
  })

  test('loads the stored sections with the cards and names them, falling back to the key', async () => {
    apiFetch.mockResolvedValueOnce([card])
    const store = useProjectStore()

    await store.load('project-a')
    await store.load('project-a')

    expect(store.sections).toEqual(sectionItems)
    expect(sectionsFetch).toHaveBeenCalledTimes(1)
    expect(store.sectionName('sprint-13')).toBe('Sprint 13')
    expect(store.sectionName('deleted-key')).toBe('deleted-key')
  })

  test('moves a section optimistically, renumbers the cards to follow it, and restores both when the API fails', async () => {
    const inboxCard = { ...card, key: 'CF-2', id: '00000000-0000-4000-8000-000000000002', rank: 3, backlogSection: 'inbox' as const }
    const readyCard = { ...card, key: 'CF-1', rank: 1, backlogSection: 'ready' as const }
    const sprintCard = { ...card, key: 'CF-3', id: '00000000-0000-4000-8000-000000000003', rank: 2, backlogSection: 'sprint-13' as const }
    apiFetch.mockResolvedValueOnce([readyCard, sprintCard, inboxCard])
    const store = useProjectStore()
    await store.load('project-a')

    let fail!: (error: Error) => void
    apiFetch.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const moving = store.moveSection('project-a', 'inbox', 'sprint-13')
    expect(store.sections.map(item => [item.key, item.position])).toEqual([['ready', 0], ['inbox', 1], ['sprint-13', 2]])
    expect(store.cards.map(item => [item.key, item.rank])).toEqual([['CF-1', 1], ['CF-2', 2], ['CF-3', 3]])
    expect(apiFetch).toHaveBeenLastCalledWith('/api/v1/projects/project-a/sections/inbox/position', { method: 'PATCH', body: { beforeKey: 'sprint-13' } })

    fail(new Error('boom'))
    await expect(moving).rejects.toThrow('boom')
    expect(store.sections).toEqual(sectionItems)
    expect(store.cards.map(item => [item.key, item.rank])).toEqual([['CF-1', 1], ['CF-3', 2], ['CF-2', 3]])

    // Nothing moves above or out of the section that feeds the board, and no request is made.
    apiFetch.mockClear()
    await store.moveSection('project-a', 'inbox', 'ready')
    await store.moveSection('project-a', 'ready', null)
    expect(apiFetch).not.toHaveBeenCalled()
    expect(store.sections).toEqual(sectionItems)
  })

  test('isolates cards when switching projects', async () => {
    apiFetch.mockResolvedValueOnce([card]).mockResolvedValueOnce([])
    const store = useProjectStore()

    await store.load('project-a')
    await store.load('project-b')
    await store.load('project-a')

    expect(store.projectId).toBe('project-a')
    expect(store.cards).toEqual([card])
  })

  test('loads ready cards for the board, including completed cards', async () => {
    const completed = { ...card, status: 'done' as const, backlogSection: 'ready' as const }
    apiFetch.mockResolvedValueOnce([completed])
    const store = useProjectStore()

    await store.loadBoard('project-a')

    expect(store.boardCards).toEqual([completed])
    expect(store.boardLoaded).toBe(true)
  })

  test('optimistically moves a board card and rolls it back on failure', async () => {
    const secondCard = {
      ...card,
      id: '00000000-0000-4000-8000-000000000002',
      key: 'CF-2',
      status: 'in_progress' as const,
      rank: 2
    }
    apiFetch.mockResolvedValueOnce([card, secondCard]).mockRejectedValueOnce(new Error('offline'))
    const store = useProjectStore()
    await store.loadBoard('project-a')

    await expect(store.moveBoardCard('CF-1', {
      status: 'in_progress',
      beforeCardKey: 'CF-2'
    })).rejects.toThrow('offline')

    expect(store.boardCards).toEqual([card, secondCard])
  })

  test('restores a boundary move when the API fails', async () => {
    apiFetch.mockResolvedValueOnce([card]).mockRejectedValueOnce(new Error('offline'))
    const store = useProjectStore()
    await store.load('project-a')

    await expect(store.moveBoundary('project-a', {
      fromSection: 'inbox',
      toSection: 'ready',
      cardKeys: ['CF-1']
    })).rejects.toThrow('offline')

    expect(store.cards[0]?.backlogSection).toBe('inbox')
  })

  test('rolls back an optimistic update when the API fails', async () => {
    apiFetch.mockResolvedValueOnce([card]).mockRejectedValueOnce(new Error('offline'))
    const store = useProjectStore()
    await store.load('project-a')

    await expect(store.updateCard('CF-1', { title: 'Changed title' })).rejects.toThrow('offline')
    expect(store.cards[0]?.title).toBe('Original title')
  })

  test('keeps summary and detail views synchronized', async () => {
    const detail = {
      ...card,
      description: null,
      project: { id: 'project-a', name: 'Confetti' }
    }
    apiFetch.mockResolvedValueOnce(detail).mockResolvedValueOnce({
      ...card,
      title: 'Updated title'
    })
    const store = useProjectStore()

    await store.loadCard('CF-1')
    await store.updateCard('CF-1', { title: 'Updated title' })

    expect(store.cards[0]?.title).toBe('Updated title')
    expect(store.cardDetailByKey('CF-1')?.title).toBe('Updated title')
  })

  test('does not add completed cards to the backlog when loading their detail', async () => {
    apiFetch.mockResolvedValueOnce({
      ...card,
      status: 'done',
      description: null,
      project: { id: 'project-a', name: 'Confetti' }
    })
    const store = useProjectStore()

    await store.loadCard('CF-1')

    expect(store.cards).toEqual([])
    expect(store.cardDetailByKey('CF-1')?.status).toBe('done')
  })

  test('a created task that a live update already brought in is listed once', async () => {
    const task = { ...card, id: '00000000-0000-4000-8000-000000000002', key: 'CF-2', type: 'task' as const }
    apiFetch.mockResolvedValueOnce({ ...card, project: { id: 'project-a', name: 'Confetti' }, tasks: [task] })
    const store = useProjectStore()
    await store.loadCard('CF-1')

    apiFetch.mockResolvedValueOnce(task)
    await store.createTask('CF-1', task.title)

    expect(store.cardDetailByKey('CF-1')?.tasks.map(item => item.key)).toEqual(['CF-2'])
  })

  test('keeps epic details out of the issue backlog and board', async () => {
    apiFetch.mockResolvedValueOnce({
      ...card,
      type: 'epic',
      backlogSection: 'ready',
      description: null,
      project: { id: 'project-a', name: 'Confetti' },
      tasks: [],
      issues: []
    })
    const store = useProjectStore()

    await store.loadCard('CF-1')

    expect(store.cardDetailByKey('CF-1')?.type).toBe('epic')
    expect(store.cards).toEqual([])
    expect(store.boardCards).toEqual([])
  })

  test('keeps the backlog list when a detail request resolves during loading', async () => {
    const secondCard = { ...card, id: '00000000-0000-4000-8000-000000000002', key: 'CF-2', rank: 2 }
    let resolveList!: (value: typeof card[]) => void
    const listResponse = new Promise<typeof card[]>((resolve) => {
      resolveList = resolve
    })
    const detail = {
      ...card,
      description: null,
      project: { id: 'project-a', name: 'Confetti' }
    }
    apiFetch
      .mockReturnValueOnce(listResponse)
      .mockResolvedValueOnce(detail)

    const store = useProjectStore()
    const listLoad = store.load('project-a')
    await store.loadCard('CF-1')
    resolveList([card, secondCard])
    await listLoad

    expect(store.cards).toEqual([card, secondCard])
    expect(store.cardDetailByKey('CF-1')).toEqual(detail)
  })

  test('keeps the newest update when responses resolve out of order', async () => {
    let resolveFirst!: (value: typeof card) => void
    const firstResponse = new Promise<typeof card>((resolve) => {
      resolveFirst = resolve
    })
    apiFetch
      .mockResolvedValueOnce([card])
      .mockReturnValueOnce(firstResponse)
      .mockResolvedValueOnce({ ...card, title: 'Newest title' })

    const store = useProjectStore()
    await store.load('project-a')
    const firstUpdate = store.updateCard('CF-1', { title: 'Old title' })
    await Promise.resolve()
    const secondUpdate = store.updateCard('CF-1', { title: 'Newest title' })

    resolveFirst({ ...card, title: 'Old title' })
    await Promise.all([firstUpdate, secondUpdate])

    expect(store.cards[0]?.title).toBe('Newest title')
  })

  test('ignores a project response that arrives after switching projects', async () => {
    let resolveFirst!: (value: typeof card[]) => void
    let firstSignal!: AbortSignal
    const firstResponse = new Promise<typeof card[]>((resolve) => {
      resolveFirst = resolve
    })
    apiFetch
      .mockImplementationOnce((_url: string, options: { signal: AbortSignal }) => {
        firstSignal = options.signal
        return firstResponse
      })
      .mockResolvedValueOnce([])

    const store = useProjectStore()
    const firstLoad = store.load('project-a')
    await store.load('project-b')
    resolveFirst([card])
    await firstLoad

    expect(firstSignal.aborted).toBe(true)
    expect(store.projectId).toBe('project-b')
    expect(store.cards).toEqual([])
  })

  test('refreshes instead of waiting behind an in-flight load', async () => {
    let resolveInitial!: (value: typeof card[]) => void
    const initialResponse = new Promise<typeof card[]>((resolve) => {
      resolveInitial = resolve
    })
    apiFetch.mockReturnValueOnce(initialResponse).mockResolvedValueOnce([card])

    const store = useProjectStore()
    const initialLoad = store.load('project-a')
    await store.refresh()
    resolveInitial([])
    await initialLoad

    expect(store.cards).toEqual([card])
  })

  describe('live updates', () => {
    const server = (title: string) => apiFetch.mockImplementation((url: string) => Promise.resolve(
      url.endsWith('/statuses') ? { items: [] } : url === '/api/v1/cards/CF-1' ? { ...card, title, tasks: [] } : [{ ...card, title }]
    ))
    const settled = () => new Promise(resolve => setTimeout(resolve))

    async function loadedStore() {
      const store = useProjectStore()
      server('Original title')
      await store.load('project')
      await store.loadBoard('project')
      apiFetch.mockClear()
      server('Changed elsewhere')
      return store
    }

    test('read the loaded lists and the open card again, without a loading state', async () => {
      const store = await loadedStore()
      store.openCardKey = 'CF-1'
      store.sync('project')
      expect([store.loading, store.boardLoading]).toEqual([false, false])
      await settled()
      expect(store.cards[0]!.title).toBe('Changed elsewhere')
      expect(store.boardCards[0]!.title).toBe('Changed elsewhere')
      expect(store.cardDetailByKey('CF-1')?.title).toBe('Changed elsewhere')
      expect(store.liveVersion).toBe(1)
    })

    test('of another project change nothing here, and without a project everything is read', async () => {
      const store = await loadedStore()
      store.sync('other')
      await settled()
      expect(apiFetch).not.toHaveBeenCalled()
      store.sync()
      await settled()
      expect(store.cards[0]!.title).toBe('Changed elsewhere')
    })

    test('wait until nothing is held, and several count as one', async () => {
      const store = await loadedStore()
      store.liveHolds++
      store.sync('project')
      store.sync('project')
      await settled()
      expect(apiFetch).not.toHaveBeenCalled()
      store.liveHolds--
      await settled()
      expect(store.cards[0]!.title).toBe('Changed elsewhere')
      expect(store.liveVersion).toBe(1)
    })

    test('wait for a save, and what was read before one is read again', async () => {
      const store = await loadedStore()
      const answers: ((cards: unknown) => void)[] = []
      let saved = (_card: unknown) => {}
      apiFetch.mockImplementation((_url: string, options?: { method?: string }) => new Promise((resolve) => {
        if (options?.method === 'PATCH') saved = resolve
        else answers.push(resolve)
      }))
      store.sync('project')
      expect(answers).toHaveLength(2)
      const saving = store.updateCard('CF-1', { title: 'Mine' })
      for (const answer of answers) answer([{ ...card, title: 'Too old' }])
      await settled()
      expect(store.cards[0]!.title).toBe('Mine')
      expect(answers).toHaveLength(2)

      server('Mine, and more')
      saved({ ...card, title: 'Mine' })
      await saving
      await settled()
      expect(store.cards[0]!.title).toBe('Mine, and more')
    })
  })
})
