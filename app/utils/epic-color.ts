export const EPIC_COLORS = [
  '#a855ff', '#3b82f6', '#ec4899', '#eab308', '#ff8a00', '#14b8a6', '#22c55e', '#f43f5e'
] as const

/** Deterministic colour for an epic key such as "CF-12": the number modulo the palette size. */
export function epicColor(epicKey: string) {
  const number = Number.parseInt(epicKey.slice(epicKey.lastIndexOf('-') + 1), 10)
  return EPIC_COLORS[(Number.isNaN(number) ? 0 : number) % EPIC_COLORS.length]!
}
