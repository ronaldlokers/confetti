import type { ProjectDetailResponse } from '#shared/contracts/project'

/** The project's Main card types, in menu order. Client-only, like the other lists behind the card menus. */
export function useMainCardTypes(projectId: string) {
  const { data, refresh } = useLazyFetch<ProjectDetailResponse>(`/api/v1/projects/${projectId}`, {
    key: `card-types-${projectId}`,
    server: false
  })
  const types = computed(() => data.value?.cardTypes?.filter(type => type.level === 'issue') ?? [])

  return { types, refresh }
}
