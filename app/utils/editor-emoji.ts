import Emoji, { emojis, shortcodeToEmoji } from '@tiptap/extension-emoji'
import { InputRule } from '@tiptap/core'

import { QUICK_REACTIONS } from '#shared/constants/emoji'

/**
 * The emoji extension, kept for its data and the `:` menu. Emoji are plain Unicode text in the document, so the
 * Markdown holds characters, not `:shortcodes:`: typing `:tada:` writes 🎉, and the extension's own node, menu
 * plugin and paste rule stay unused.
 */
export const EditorEmoji = Emoji.extend({
  addInputRules() {
    return [new InputRule({
      find: /:([a-zA-Z0-9_+-]+):$/,
      handler: ({ range, match, chain }) => {
        const emoji = shortcodeToEmoji(match[1]!, this.options.emojis)?.emoji
        if (emoji) chain().insertContentAt(range, emoji).run()
      }
    })]
  },
  addPasteRules: () => [],
  addProseMirrorPlugins: () => []
})

// The menu scores prefix matches above substring matches, whichever field matched. A leading `·` on keywords keeps
// them from ever counting as a prefix, so shortcodes that start with the typed text come first, then keyword
// matches. Ties go to the shortest shortcode (`fire` before `fireworks`), and the quick reactions lead.
const QUICK = new Set<string>(QUICK_REACTIONS)
export const EDITOR_EMOJIS = emojis
  .filter(item => item.emoji)
  .map(item => ({ ...item, tags: [...item.tags, item.name].map(keyword => `·${keyword}`) }))
  .sort((a, b) => Number(QUICK.has(b.emoji!)) - Number(QUICK.has(a.emoji!))
    || Math.min(...a.shortcodes.map(code => code.length)) - Math.min(...b.shortcodes.map(code => code.length)))
