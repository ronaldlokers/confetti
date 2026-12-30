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

// Named colours for labels and epics, each a --swatch-<name> token in theme.css. Epics take them in this order by
// issue number, so new colours go at the end. A label starts slate.
export const LABEL_COLORS = ['blue', 'orange', 'lime', 'purple', 'pink', 'teal', 'amber', 'slate', 'red', 'green'] as const
export type LabelColor = (typeof LABEL_COLORS)[number]
export const DEFAULT_LABEL_COLOR: LabelColor = 'slate'
export const LABEL_NAME_MAX_LENGTH = 50

// A field's type is fixed once it exists. single_select picks one of the field's options.
export const CUSTOM_FIELD_TYPES = ['text', 'number', 'url', 'currency', 'date', 'checkbox', 'single_select', 'range'] as const
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number]
// What both ends of a range field are.
export const CUSTOM_FIELD_RANGE_TYPES = ['date', 'number', 'currency'] as const
export type CustomFieldRangeType = (typeof CUSTOM_FIELD_RANGE_TYPES)[number]
export const CUSTOM_FIELD_NAME_MAX_LENGTH = 40
export const CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH = 40
// An ISO 4217 code; only currency fields have one.
export const CURRENCY_CODE_REGEX = /^[A-Z]{3}$/
// Per project (active fields) and per single-select field.
export const CUSTOM_FIELD_MAX_FIELDS = 50
export const CUSTOM_FIELD_MAX_OPTIONS = 50
// Active fields per project that show on board cards.
export const CUSTOM_FIELD_MAX_ON_CARD = 4

// What a person may do in a project; the order is lowest to highest. Fixed for now, see docs/project-decisions.md.
export const PROJECT_MEMBER_ROLES = ['viewer', 'member', 'owner'] as const
export type ProjectMemberRole = (typeof PROJECT_MEMBER_ROLES)[number]

/** Whether `role` is `minimum` or higher. The one place that decides what a role may do. */
export function roleAllows(role: ProjectMemberRole, minimum: ProjectMemberRole) {
  return PROJECT_MEMBER_ROLES.indexOf(role) >= PROJECT_MEMBER_ROLES.indexOf(minimum)
}

/** What a token may do in a project: what was chosen, limited by the person's role now (null: not in the project). */
export function tokenCapabilities(chosen: { read: boolean, write: boolean }, role: ProjectMemberRole | null) {
  return { read: chosen.read && role !== null, write: chosen.write && role !== null && roleAllows(role, 'member') }
}
