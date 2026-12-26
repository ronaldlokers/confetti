import { z } from 'zod'

export const repositoryResponseSchema = z.object({
  id: z.uuid(),
  connector: z.string().describe('The id of the connector it is connected through.'),
  name: z.string(),
  url: z.url(),
  connectedAt: z.iso.datetime(),
  connectedBy: z.string().nullable().describe('The name of the person who connected it; null once their account is deleted.')
})

export const repositoryListResponseSchema = z.object({ items: z.array(repositoryResponseSchema) })
