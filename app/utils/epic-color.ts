export const EPIC_COLORS = Array.from({ length: 8 }, (_, index) => `var(--epic-${index + 1})`)

/** Deterministic colour for an epic key such as "CF-12": the number modulo the palette size. */
export function epicColor(epicKey: string) {
  const number = Number.parseInt(epicKey.slice(epicKey.lastIndexOf('-') + 1), 10)
  return EPIC_COLORS[(Number.isNaN(number) ? 0 : number) % EPIC_COLORS.length]!
}
