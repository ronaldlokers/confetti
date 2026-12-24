import { useProjectStore } from '~/stores/project'

export function useProjectEstimates(projectId: () => string) {
  const store = useProjectStore()
  // The backlog omits completed issues and the board can hide older ones.
  return useLazyFetch(() => `/api/v1/projects/${projectId()}/estimates`, {
    server: false,
    watch: [() => store.activityVersion, () => store.liveVersion, () => store.cards.length]
  }).data
}
