import type { CardResponse } from '#shared/contracts/card'

export function cannotStart(card: Pick<CardResponse, 'status' | 'blockers'>, status: string) {
  return status !== card.status && status !== 'todo' && !!card.blockers?.some(item => item.active)
}
