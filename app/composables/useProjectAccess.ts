import { roleAllows, type ProjectMemberRole } from '#shared/constants/project'

/** The person's role in the project the current page belongs to, set by the layout; null while unknown or outside a project. */
export const useProjectRole = () => useState<ProjectMemberRole | null>('project-role', () => null)

/**
 * What the person may change in the open project. Hiding is for clarity: the server checks every action.
 * An unknown role allows everything (a project created this session is not in the layout's list yet).
 */
export function useProjectAccess() {
  const archived = useArchivedProject()
  const role = useProjectRole()
  const can = (minimum: ProjectMemberRole) => computed(() => !archived.value && (!role.value || roleAllows(role.value, minimum)))

  return { role, canEdit: can('member'), canManage: can('owner') }
}
