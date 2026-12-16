import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState } from '@tiptap/pm/state'
import type { Node } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { shallowRef, watch } from 'vue'

import { typeIconClass } from './card-type-icon'
import { CARD_HREF, type CardLinkOptions } from './render-markdown'
import { STATUS_PILL } from './status-pill'

export const cardRefsKey = new PluginKey<DecorationSet>('cardRefs')

type Options = CardLinkOptions & { load: (keys: string[]) => void }

function element(tag: string, className: string, text?: string) {
  const node = document.createElement(tag)
  node.className = className
  if (text) node.textContent = text
  return node
}

/** Links to a card whose text is its key, as text nodes: the same links the saved Markdown shows as chips. */
function cardLinks(doc: Node) {
  const links: { from: number, to: number, key: string, marks: Node['marks'] }[] = []
  doc.descendants((node, position) => {
    const href = node.isText ? node.marks.find(mark => mark.type.name === 'link')?.attrs.href : undefined
    const key = typeof href === 'string' ? CARD_HREF.exec(href)?.[1] : undefined
    if (key && node.text === key) links.push({ from: position, to: position + key.length, key, marks: node.marks })
  })
  return links
}

function decorations(state: EditorState, options: Options) {
  const result: Decoration[] = []
  for (const { from, to, key, marks } of cardLinks(state.doc)) {
    const card = options.reference(key)
    if (card === undefined) continue
    if (card === null) {
      result.push(Decoration.inline(from, to, { class: 'card-ref-gone-key', title: options.labels.unavailable }))
      continue
    }
    // The key stays editable text; the icon, title and status are widgets inside the same link.
    result.push(
      Decoration.widget(from, () => {
        const icon = element('span', `card-ref-icon ${typeIconClass(card.type)}`)
        icon.setAttribute('role', 'img')
        icon.setAttribute('aria-label', options.labels.type[card.type])
        return icon
      }, { side: 1, marks, key: `${key}-icon-${card.type}` }),
      Decoration.inline(from, to, { class: 'card-ref-key' }),
      Decoration.widget(to, () => {
        const rest = element('span', 'card-ref-rest')
        rest.append(
          element('span', 'card-ref-title', card.title),
          element('span', `card-ref-status ${STATUS_PILL[card.status]}`, options.labels.status[card.status])
        )
        return rest
      }, { side: -1, marks, key: `${key}-rest-${card.status}-${card.title}` })
    )
  }
  return DecorationSet.create(state.doc, result)
}

/** Shows links to cards in the editor as the chips the saved text shows. */
export function cardRefsPlugin(options: Options) {
  return new Plugin<DecorationSet>({
    key: cardRefsKey,
    state: {
      init: (_, state) => decorations(state, options),
      apply: (transaction, set, _, state) => transaction.docChanged || transaction.getMeta(cardRefsKey)
        ? decorations(state, options)
        : set.map(transaction.mapping, transaction.doc)
    },
    props: {
      decorations: state => cardRefsKey.getState(state)
    },
    view(view) {
      // Redraw when a linked card loads, and load the cards each new link points at.
      const keys = () => [...new Set(cardLinks(view.state.doc).map(link => link.key))]
      const current = shallowRef(keys())
      options.load(current.value)
      const stop = watch(() => current.value.map(options.reference), () => {
        if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(cardRefsKey, true))
      })
      return {
        update(_, previous) {
          if (previous.doc === view.state.doc) return
          const next = keys()
          const added = next.filter(key => !current.value.includes(key))
          if (added.length === 0 && next.length === current.value.length) return
          current.value = next
          options.load(added)
        },
        destroy: stop
      }
    }
  })
}
