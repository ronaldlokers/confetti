/** A mention is a link to a person: `[@Mila Bakker](/people/<user id>)`. The path only identifies them; there is no such page. */
export const MENTION_HREF = /^\/people\/([\w-]+)$/
