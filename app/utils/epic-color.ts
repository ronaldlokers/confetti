import { LABEL_COLORS } from '~~/shared/constants/project'

export const EPIC_COLORS = LABEL_COLORS.map(color => `var(--swatch-${color})`)

/** Deterministic colour for an epic key such as "CF-12": the number modulo the palette size. */
export function epicColor(epicKey: string) {
  const number = Number.parseInt(epicKey.slice(epicKey.lastIndexOf('-') + 1), 10)
  return EPIC_COLORS[(Number.isNaN(number) ? 0 : number) % EPIC_COLORS.length]!
}
