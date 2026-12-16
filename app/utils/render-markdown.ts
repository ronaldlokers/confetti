import MarkdownIt from 'markdown-it'
import type { Token } from 'markdown-it'

import type { CardStatus, CardType } from '#shared/constants/card'
import type { CardReference } from '#shared/contracts/card'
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

// Tabler's filled icons per card type: stack-2 (epic), circle-dot (issue), square-check (task).
const TYPE_ICON_PATHS: Record<CardType, string> = {
  epic: '<path d="M20.894 15.553a1 1 0 0 1-.447 1.341l-8 4a1 1 0 0 1-.894 0l-8-4a1 1 0 0 1 .894-1.788L12 18.88l7.554-3.775a1 1 0 0 1 1.341.447m0-4a1 1 0 0 1-.447 1.341l-8 4a1 1 0 0 1-.894 0l-8-4a1 1 0 0 1 .894-1.788L12 14.88l7.554-3.775a1 1 0 0 1 1.341.447M12.008 3q.056 0 .111.007l.111.02l.086.024l.012.006l.012.002l.029.014l.05.019l.016.009l.012.005l8 4a1 1 0 0 1 0 1.788l-8 4a1 1 0 0 1-.894 0l-8-4a1 1 0 0 1 0-1.788l8-4l.011-.005l.018-.01l.078-.032l.011-.002l.013-.006l.086-.024l.11-.02l.056-.005z"/>',
  issue: '<path d="M17 3.34a10 10 0 1 1-14.995 8.984L2 12l.005-.324A10 10 0 0 1 17 3.34M12 10a2 2 0 0 0-1.977 1.697l-.018.154L10 12l.005.15A2 2 0 1 0 12 10"/>',
  task: '<path d="M18.333 2c1.96 0 3.56 1.537 3.662 3.472l.005.195v12.666c0 1.96-1.537 3.56-3.472 3.662l-.195.005H5.667a3.667 3.667 0 0 1-3.662-3.472L2 18.333V5.667c0-1.96 1.537-3.56 3.472-3.662L5.667 2zm-2.626 7.293a1 1 0 0 0-1.414 0L11 12.585l-1.293-1.292l-.094-.083a1 1 0 0 0-1.32 1.497l2 2l.094.083a1 1 0 0 0 1.32-.083l4-4l.083-.094a1 1 0 0 0-.083-1.32"/>'
}

export function typeIcon(type: CardType, label?: string) {
  const role = label ? `role="img" aria-label="${escape(label)}"` : 'aria-hidden="true"'
  return `<svg class="card-ref-icon" ${role} viewBox="0 0 24 24" fill="currentColor">${TYPE_ICON_PATHS[type]}</svg>`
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

/** Replaces each link to a card, when its text is plain, with one HTML token: a reference chip or a link with status. */
function replaceCardLinks(children: Token[], options: CardLinkOptions, TokenClass: new (type: string, tag: string, nesting: -1 | 0 | 1) => Token) {
  const result: Token[] = []
  for (let index = 0; index < children.length; index++) {
    const open = children[index]!
    const key = open.type === 'link_open' ? CARD_HREF.exec(String(open.attrGet('href') ?? ''))?.[1] : undefined
    const close = key ? children.findIndex((token, at) => at > index && token.type === 'link_close') : -1
    const inner = children.slice(index + 1, close)
    if (!key || close < 0 || !inner.every(token => token.type === 'text')) {
      result.push(open)
      continue
    }
    const token = new TokenClass('html_inline', '', 0)
    token.content = cardLinkHtml(key, inner.map(text => text.content).join(''), options)
    result.push(token)
    index = close
  }
  return result
}

markdown.core.ruler.push('card_links', (state) => {
  const options = (state.env as { cardLinks?: CardLinkOptions }).cardLinks
  if (!options) return
  for (const token of state.tokens) {
    if (token.type === 'inline' && token.children) token.children = replaceCardLinks(token.children, options, state.Token)
  }
})

/** Renders Markdown; with `cardLinks`, links to cards become reference chips. */
export function renderMarkdown(value: string, cardLinks?: CardLinkOptions) {
  return markdown.render(value, { cardLinks })
}
