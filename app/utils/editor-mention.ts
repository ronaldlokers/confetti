import { Node } from '@tiptap/core'
import { watchEffect } from 'vue'

import { mentionMarkdown, type MentionOptions } from './render-markdown'

const MENTION = /^\[@([^\]\n]+)\]\(\/people\/([\w-]+)\)/

/** A mention as one unit in the editor, so typing next to it or deleting it never leaves half a name. */
export const EditorMention = Node.create<MentionOptions>({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,

  addOptions: () => ({ person: () => undefined, gone: '' }),

  addAttributes: () => ({
    id: { parseHTML: (element: HTMLElement) => element.dataset.mention },
    name: { parseHTML: (element: HTMLElement) => element.textContent?.replace(/^@/, '') }
  }),
  parseHTML: () => [{ tag: '[data-mention]' }],
  renderHTML: ({ node }) => ['span', { 'class': 'mention', 'data-mention': node.attrs.id }, `@${node.attrs.name}`],
  renderText: ({ node }) => `@${node.attrs.name}`,

  markdownTokenName: 'mention',
  markdownTokenizer: {
    name: 'mention',
    level: 'inline',
    start: (source: string) => source.indexOf('[@'),
    tokenize(source: string) {
      const match = MENTION.exec(source)
      return match ? { type: 'mention', raw: match[0], name: match[1], id: match[2] } : undefined
    }
  },
  parseMarkdown: (token, helpers) => helpers.createNode('mention', { id: token.id, name: token.name }),
  renderMarkdown: node => mentionMarkdown(node.attrs?.id, node.attrs?.name),

  // The chip follows the person: their current name, or dashed when they are not in the project.
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span')
      dom.dataset.mention = node.attrs.id
      const stop = watchEffect(() => {
        const person = this.options.person(node.attrs.id)
        dom.className = `mention${person === null ? ' mention-gone' : person?.you ? ' mention-you' : ''}`
        dom.title = person === null ? this.options.gone : ''
        dom.textContent = `@${person?.name ?? node.attrs.name}`
      })
      return { dom, ignoreMutation: () => true, destroy: stop }
    }
  }
})
