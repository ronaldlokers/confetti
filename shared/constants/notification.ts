// Why someone gets a notification, strongest first: one change gives a person one notification, with the first that holds.
export const NOTIFICATION_REASONS = ['mentioned', 'assigned', 'unassigned', 'watching'] as const
export type NotificationReason = (typeof NOTIFICATION_REASONS)[number]
