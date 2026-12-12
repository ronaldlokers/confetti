import { sectionNameSchema } from '#shared/contracts/section'

/** Why a section name cannot be saved, or undefined when it can: blank after trimming, or over 50 characters. */
export function sectionNameProblem(value: string): 'required' | 'tooLong' | undefined {
  if (sectionNameSchema.safeParse(value).success) return undefined
  return value.trim() ? 'tooLong' : 'required'
}
