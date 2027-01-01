import type { ProjectDetailResponse } from '#shared/contracts/project'

/** The project's Main card types, in menu order. Client-only, like the other lists behind the card menus. */
export function useMainCardTypes(projectId: string) {
  const { data, refresh } = useLazyFetch<ProjectDetailResponse>(`/api/v1/projects/${projectId}`, {
    key: `card-types-${projectId}`,
    server: false
  })
  const all = computed(() => data.value?.cardTypes ?? [])
  const types = computed(() => all.value.filter(type => type.level === 'issue'))

  return { all, types, refresh }
}
