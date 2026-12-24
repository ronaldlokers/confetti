/** The part of a card's address that points at one comment. */
export const commentHash = (id: string) => `#comment-${id}`

export const commentIdOf = (hash: string) => /^#comment-([\da-f-]{36})$/.exec(hash)?.[1]
