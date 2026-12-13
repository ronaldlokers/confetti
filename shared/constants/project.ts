export const PROJECT_PREFIX_MAX_LENGTH = 4
export const PROJECT_PREFIX_REGEX = /^[A-Z][A-Z0-9]{1,3}$/

// kanban: one section feeds the board all the time. sprints: the active sprint does, and sections can be planned sprints.
export const PROJECT_MODES = ['kanban', 'sprints'] as const
export type ProjectMode = (typeof PROJECT_MODES)[number]
export const DEFAULT_PROJECT_MODE: ProjectMode = 'kanban'

export const SECTION_TYPES = ['list', 'sprint'] as const
export type SectionType = (typeof SECTION_TYPES)[number]

// Only sprint sections have a state. Starting and completing them come with the cards that add those buttons.
export const SPRINT_STATES = ['planned', 'active', 'completed'] as const
export type SprintState = (typeof SPRINT_STATES)[number]
