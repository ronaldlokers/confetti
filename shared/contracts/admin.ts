import { z } from 'zod'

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
