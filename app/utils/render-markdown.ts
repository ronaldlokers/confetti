import MarkdownIt from 'markdown-it'
import type { Token } from 'markdown-it'

import type { CardStatus, CardType } from '#shared/constants/card'
import type { CardReference } from '#shared/contracts/card'
import { typeIconClass } from './card-type-icon'
import { STATUS_PILL } from './status-pill'

const markdown = new MarkdownIt({ html: false, linkify: true })

for (const tokenType of ['heading_open', 'heading_close']) {
  markdown.renderer.rules[tokenType] = (tokens, index, options, environment, renderer) => {
    const token = tokens[index]!
    const level = Number(token.tag.slice(1))
    token.tag = `h${Math.min(level + 1, 6)}`

    return renderer.renderToken(tokens, index, options)
  }
}

markdown.renderer.rules.link_open = (tokens, index, options, environment, renderer) => {
  const token = tokens[index]!
  const href = token.attrGet('href')

  if (typeof href === 'string' && /^(?:https?:)?\/\//i.test(href)) {
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
  }

  return renderer.renderToken(tokens, index, options)
}

markdown.renderer.rules.image = (tokens, index) => {
  const token = tokens[index]
  const source = token?.attrGet('src') ?? ''
  const title = token?.attrGet('title')
  const syntax = `![${token?.content ?? ''}](${source}${title ? ` "${title}"` : ''})`

  return markdown.utils.escapeHtml(syntax)
}

/** A link to a card: `[CF-12](/cards/CF-12)`. Only this exact form, so the Markdown stays portable. */
export const CARD_HREF = /^\/cards\/([A-Z][A-Z0-9]*-[1-9]\d*)$/

/** A mention is a link to a person: `[@Mila Bakker](/people/<user id>)`. The path only identifies them; there is no such page. */
export const MENTION_HREF = /^\/people\/([\w-]+)$/

/** The Markdown of a mention. Characters that would end the link text or start code are left out of the stored name. */
export const mentionMarkdown = (id: string, name: string) => `[@${name.replace(/[[\]\\`\n]/g, '')}](/people/${id})`

/** The keys of the cards a Markdown text links to, to resolve them in one request. */
export function cardLinkKeys(value: string) {
  return [...new Set([...value.matchAll(/\]\(\/cards\/([A-Z][A-Z0-9]*-[1-9]\d*)\)/g)].map(match => match[1]!))]
}

export type CardLinkOptions = {
  /** The card behind a key: undefined while loading, null when deleted or not visible to the reader. */
  reference: (key: string) => CardReference | null | undefined
  labels: {
    type: Record<CardType, string>
    status: Record<CardStatus, string>
    /** Hover text of a link to a card the reader cannot open. */
    unavailable: string
    /** Screen reader suffix of that link. */
    unavailableSuffix: string
  }
}

function typeIcon(type: CardType, label?: string) {
  const role = label ? `role="img" aria-label="${escape(label)}"` : 'aria-hidden="true"'
  return `<span class="card-ref-icon ${typeIconClass(type)}" ${role}></span>`
}

const escape = (value: string) => markdown.utils.escapeHtml(value)

function cardLinkHtml(key: string, text: string, options: CardLinkOptions) {
  const card = options.reference(key)
  const href = `/cards/${key}`
  // Not loaded yet: a plain link with the author's text, which never holds the card's title.
  if (card === undefined) return `<a href="${href}" data-card-ref="${key}">${escape(text)}</a>`
  if (card === null) {
    return text === key
      ? `<span class="card-ref card-ref-gone" title="${escape(options.labels.unavailable)}" data-card-ref-gone="${key}"><s>${key}</s><span class="sr-only">${escape(options.labels.unavailableSuffix)}</span></span>`
      : `<span data-card-ref-gone="${key}">${escape(text)}</span>`
  }

  const status = `<span class="card-ref-status ${STATUS_PILL[card.status]}">${escape(options.labels.status[card.status])}</span>`
  if (text === key) {
    return `<a class="card-ref" href="${href}" data-card-ref="${key}">${typeIcon(card.type, options.labels.type[card.type])}<span class="card-ref-key">${key}</span><span class="card-ref-title">${escape(card.title)}</span>${status}</a>`
  }
  return `<a class="card-link" href="${href}" data-card-ref="${key}">${typeIcon(card.type)}${escape(text)}<span class="sr-only"> (${escape(options.labels.type[card.type].toLowerCase())} ${key})</span>${status}</a>`
}

/** What a mention shows: the person's current name, and where a click goes. */
export type MentionTarget = { name: string, href?: string, you: boolean }

export type MentionOptions = {
  /** The person behind an id: undefined while loading, null when they are not in the project. */
  person: (id: string) => MentionTarget | null | undefined
  /** Hover text of a mention of someone who is not in the project. */
  gone: string
}

function mentionHtml(id: string, text: string, options?: MentionOptions) {
  const person = options?.person(id)
  // The stored name stands in while loading and for people who left.
  if (!person) {
    return person === null
      ? `<span class="mention mention-gone" tabindex="0" title="${escape(options!.gone)}" data-mention="${id}">${escape(text)}</span>`
      : `<span class="mention" data-mention="${id}">${escape(text)}</span>`
  }
  const you = person.you ? ' mention-you' : ''
  const name = `@${escape(person.name)}`
  return person.href
    ? `<a class="mention${you}" href="${escape(person.href)}" data-mention="${id}">${name}</a>`
    : `<span class="mention${you}" data-mention="${id}">${name}</span>`
}

/** Replaces each link that `replace` returns HTML for with one HTML token. */
function replaceLinks(children: Token[], TokenClass: new (type: string, tag: string, nesting: -1 | 0 | 1) => Token, replace: (href: string, inner: Token[]) => string | undefined) {
  const result: Token[] = []
  for (let index = 0; index < children.length; index++) {
    const open = children[index]!
    const close = open.type === 'link_open' ? children.findIndex((token, at) => at > index && token.type === 'link_close') : -1
    const html = close < 0 ? undefined : replace(String(open.attrGet('href') ?? ''), children.slice(index + 1, close))
    if (html === undefined) {
      result.push(open)
      continue
    }
    const token = new TokenClass('html_inline', '', 0)
    token.content = html
    result.push(token)
    index = close
  }
  return result
}

markdown.core.ruler.push('app_links', (state) => {
  const { cardLinks, mentions } = state.env as { cardLinks?: CardLinkOptions, mentions?: MentionOptions }
  for (const token of state.tokens) {
    if (token.type !== 'inline' || !token.children) continue
    token.children = replaceLinks(token.children, state.Token, (href, inner) => {
      const text = inner.map(part => part.content).join('')
      const id = MENTION_HREF.exec(href)?.[1]
      if (id && text.startsWith('@')) return mentionHtml(id, text, mentions)
      const key = CARD_HREF.exec(href)?.[1]
      // Only plain text becomes a chip; a link with its own formatting stays as it is.
      return key && cardLinks && inner.every(part => part.type === 'text') ? cardLinkHtml(key, text, cardLinks) : undefined
    })
  }
})

/** Renders Markdown; with `cardLinks`, links to cards become reference chips, and with `mentions`, mentions show who they name. */
export function renderMarkdown(value: string, cardLinks?: CardLinkOptions, mentions?: MentionOptions) {
  return markdown.render(value, { cardLinks, mentions })
}
