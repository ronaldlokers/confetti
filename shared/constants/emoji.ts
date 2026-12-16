import groups from 'unicode-emoji-json/data-by-group.json'

/** The picker's fixed top row, thumbs up first. */
export const QUICK_REACTIONS = ['👍', '👏', '🎉', '❤️', '😂', '🔥', '👀', '🙏'] as const

/** Unicode groups the picker offers, in tab order; components and flags are left out. */
const SHOWN_GROUPS = ['smileys_emotion', 'people_body', 'animals_nature', 'food_drink', 'activities', 'travel_places', 'objects', 'symbols']

export const EMOJI_GROUPS = SHOWN_GROUPS.map((slug) => {
  const group = groups.find(candidate => candidate.slug === slug)!
  return { slug, emojis: group.emojis.map(({ emoji, name }) => ({ emoji, name })) }
})

/** Every emoji a reaction may use: no custom emoji in V1. */
export const REACTION_EMOJI: ReadonlySet<string> = new Set(EMOJI_GROUPS.flatMap(group => group.emojis.map(entry => entry.emoji)))
