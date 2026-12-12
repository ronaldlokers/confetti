import type { CardSummaryResponse } from '#shared/contracts/card'

export function boundaryPreview(
  sourceCards: CardSummaryResponse[],
  sectionOrder: string[],
  upperSection: string,
  lowerSection: string,
  movingDown: boolean,
  pointerY: number,
  getRow: (cardKey: string) => HTMLElement | null
) {
  const upperIndex = sectionOrder.indexOf(upperSection)
  const lowerIndex = sectionOrder.indexOf(lowerSection)
  const cardsToInspect = sourceCards.filter((card) => {
    const sectionIndex = sectionOrder.indexOf(card.backlogSection)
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

export interface BacklogCardMove {
  backlogSection: string
  beforeCardKey: string | null
}

// One keyboard step for a picked-up card: within its section, or across the neighbouring section boundary.
export function stepCardMove(
  cards: CardSummaryResponse[],
  sectionOrder: string[],
  cardKey: string,
  step: -1 | 1
): BacklogCardMove | undefined {
  const card = cards.find(item => item.key === cardKey)
  if (!card) return
  const inSection = (section: string) => cards.filter(item => item.backlogSection === section)
  const siblings = inSection(card.backlogSection)
  const index = siblings.findIndex(item => item.key === cardKey)
  const inner = index + step
  if (inner >= 0 && inner < siblings.length) {
    return {
      backlogSection: card.backlogSection,
      beforeCardKey: step < 0 ? siblings[inner]!.key : siblings[inner + 1]?.key ?? null
    }
  }

  const neighbour = sectionOrder[sectionOrder.indexOf(card.backlogSection) + step]
  if (!neighbour) return
  return {
    backlogSection: neighbour,
    beforeCardKey: step < 0 ? null : inSection(neighbour)[0]?.key ?? null
  }
}

export function applyCardMove(
  cards: CardSummaryResponse[],
  cardKey: string,
  move: BacklogCardMove
): CardSummaryResponse[] {
  const card = cards.find(item => item.key === cardKey)
  if (!card) return cards
  const remaining = cards.filter(item => item.key !== cardKey)
  const index = move.beforeCardKey
    ? remaining.findIndex(item => item.key === move.beforeCardKey)
    : remaining.findLastIndex(item => item.backlogSection === move.backlogSection) + 1
  remaining.splice(Math.max(index, 0), 0, { ...card, backlogSection: move.backlogSection })
  return remaining
}
