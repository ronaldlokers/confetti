import type { CardAssignee } from '#shared/contracts/card'

/** The signed-in person, set by the layout from its session; null while signed out. */
export const useSessionUser = () => useState<Pick<CardAssignee, 'id' | 'name' | 'image'> | null>('session-user', () => null)
