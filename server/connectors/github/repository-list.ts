import type { ConnectorRequest } from '#shared/contracts/connectors'

import type { Repository } from './api'

// What someone may choose from after GitHub sent them back. Kept as a secret, for that person in that project, and
// only for a short while: their access may change at any moment.
const KEEP_FOR = 10 * 60_000
const PREFIX = 'repositories '

interface StoredList { listedAt: number, repositories: Repository[] }
type Asker = Pick<ConnectorRequest, 'project' | 'user'>

const nameOf = ({ project, user }: Asker) => `${PREFIX}${project!.id} ${user.id}`

const read = (value: string) => {
  const { listedAt, repositories } = JSON.parse(value) as StoredList
  return Date.now() - listedAt < KEEP_FOR ? repositories : undefined
}

export const storedList = (asker: Asker, repositories: Repository[]) => ({ [nameOf(asker)]: JSON.stringify({ listedAt: Date.now(), repositories } satisfies StoredList) })

export const forgottenList = (asker: Asker) => ({ [nameOf(asker)]: null })

/** Undefined when there is none, or when it is too old. */
export function readList(request: Asker & Pick<ConnectorRequest, 'secrets'>) {
  const value = request.secrets[nameOf(request)]
  return value ? read(value) : undefined
}

/** Deletes everyone's old lists. */
export const expiredLists = (secrets: Record<string, string>): Record<string, null> => Object.fromEntries(
  Object.entries(secrets).filter(([name, value]) => name.startsWith(PREFIX) && !read(value)).map(([name]) => [name, null])
)
