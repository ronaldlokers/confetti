import { CARD_BACKLOG_DISPLAY_ORDER, type CardBacklogSection } from '#shared/constants/card'
import type { CardSummaryResponse } from '#shared/contracts/card'

export function previewBoundaryMove(
  sourceCards: CardSummaryResponse[],
  fromSection: CardBacklogSection,
  toSection: CardBacklogSection,
  cardKeys: string[]
) {
  const movedKeys = new Set(cardKeys)
  const assignments = new Map(cardKeys.map(key => [key, toSection]))
  const movedCards = sourceCards.filter(card => movedKeys.has(card.key))
  const remainingCards = sourceCards.filter(card => !movedKeys.has(card.key))
  const targetIndexes = remainingCards
    .map((card, index) => card.backlogSection === toSection ? index : -1)
    .filter(index => index >= 0)
  const fromIndex = CARD_BACKLOG_DISPLAY_ORDER.indexOf(fromSection)
  const toIndex = CARD_BACKLOG_DISPLAY_ORDER.indexOf(toSection)
  const insertionIndex = targetIndexes.length
    ? (toIndex < fromIndex ? targetIndexes.at(-1)! + 1 : targetIndexes[0]!)
    : remainingCards.length
  const previewCards = [...remainingCards]
  previewCards.splice(insertionIndex, 0, ...movedCards)

  return previewCards.map(card => ({
    ...card,
    backlogSection: assignments.get(card.key) ?? card.backlogSection
  }))
}

export function boundaryPreview(
  sourceCards: CardSummaryResponse[],
  upperSection: CardBacklogSection,
  lowerSection: CardBacklogSection,
  movingDown: boolean,
  pointerY: number,
  getRow: (cardKey: string) => HTMLElement | null
) {
  const upperIndex = CARD_BACKLOG_DISPLAY_ORDER.indexOf(upperSection)
  const lowerIndex = CARD_BACKLOG_DISPLAY_ORDER.indexOf(lowerSection)
  const cardsToInspect = sourceCards.filter((card) => {
    const sectionIndex = CARD_BACKLOG_DISPLAY_ORDER.indexOf(card.backlogSection)
    return movingDown ? sectionIndex >= lowerIndex : sectionIndex <= upperIndex
  })
  const crossedCards = cardsToInspect.filter((card) => {
    const row = getRow(card.key)
    if (!row) return false

    const midpoint = row.getBoundingClientRect().top + row.offsetHeight / 2
    return movingDown ? midpoint <= pointerY : midpoint >= pointerY
  })

  return {
    cardKeys: crossedCards.map(card => card.key),
    movingDown,
    previewSection: crossedCards.at(movingDown ? -1 : 0)?.backlogSection
      ?? (movingDown ? lowerSection : upperSection)
  }
}
