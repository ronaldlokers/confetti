export const EPIC_COLORS = [
  '#a855ff', '#3b82f6', '#ec4899', '#eab308', '#ff8a00', '#06b6d4', '#22c55e', '#94a3b8'
] as const

/** Deterministic colour for an epic key such as "CF-12": the number modulo the palette size. */
export function epicColor(epicKey: string) {
  const number = Number.parseInt(epicKey.slice(epicKey.lastIndexOf('-') + 1), 10)
  return EPIC_COLORS[(Number.isNaN(number) ? 0 : number) % EPIC_COLORS.length]!
}
