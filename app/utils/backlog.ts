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

// Lower case, trimmed and without diacritics, so "cafe" finds "Café".
const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function matchesBacklogSearch(card: Pick<CardSummaryResponse, 'key' | 'title'>, term: string) {
  const needle = fold(term.trim())
  return !needle || fold(`${card.key} ${card.title}`).includes(needle)
}

// Filters every section but keeps the sections themselves and the stored order of the cards.
export function filterBacklogSections(
  cardsBySection: Record<string, CardSummaryResponse[]>,
  term: string
): Record<string, CardSummaryResponse[]> {
  if (!term.trim()) return cardsBySection
  return Object.fromEntries(Object.entries(cardsBySection)
    .map(([section, cards]) => [section, cards.filter(card => matchesBacklogSearch(card, term))]))
}

export const BACKLOG_SORTS = ['rank', 'updated', 'key', 'status'] as const
export type BacklogSort = typeof BACKLOG_SORTS[number]
const STATUS_ORDER: Record<string, number> = { in_progress: 0, todo: 1, done: 2 }
const compare: Record<Exclude<BacklogSort, 'rank'>, (a: CardSummaryResponse, b: CardSummaryResponse) => number> = {
  updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  key: (a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }),
  status: (a, b) => STATUS_ORDER[a.status]! - STATUS_ORDER[b.status]!
}

// A view order only: sorts copies of each section, so stored ranks never change. Ties keep the rank order.
export function sortBacklogSections(
  cardsBySection: Record<string, CardSummaryResponse[]>,
  sort: BacklogSort
): Record<string, CardSummaryResponse[]> {
  if (sort === 'rank') return cardsBySection
  return Object.fromEntries(Object.entries(cardsBySection).map(([section, cards]) => [section, cards.toSorted(compare[sort])]))
}
