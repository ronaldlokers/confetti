import MarkdownIt from 'markdown-it'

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

export function renderMarkdown(value: string) {
  return markdown.render(value)
}
