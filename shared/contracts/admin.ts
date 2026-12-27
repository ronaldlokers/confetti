import { z } from 'zod'

import { THEMES } from '../constants/themes.ts'

export const defaultThemesSchema = z.object({
  lightTheme: z.enum(THEMES.light.map(theme => theme.id)),
  darkTheme: z.enum(THEMES.dark.map(theme => theme.id))
})
export const defaultThemesInputSchema = defaultThemesSchema.partial()

export const adminUserListResponseSchema = z.object({
  items: z.array(z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    isAdmin: z.boolean(),
    createdAt: z.iso.datetime(),
    lastActiveAt: z.iso.datetime().nullable()
  }))
})

export const administratorListResponseSchema = z.object({ names: z.array(z.string()) })

export type AdminUserListResponse = z.infer<typeof adminUserListResponseSchema>
export type AdministratorListResponse = z.infer<typeof administratorListResponseSchema>
export type DefaultThemes = z.infer<typeof defaultThemesSchema>
export type DefaultThemesInput = z.infer<typeof defaultThemesInputSchema>
