import { describe, expect, test } from 'vitest'

import { renderMarkdown } from './render-markdown'

describe('renderMarkdown', () => {
  test('renders useful Markdown without allowing active content', () => {
    const rendered = renderMarkdown(`# Details

<script>alert('unsafe')</script>

[Confetti](/cards/CF-1)
[Outside](https://example.com)
[Unsafe](javascript:alert('unsafe'))

![Diagram](https://example.com/diagram.png)

\`\`\`ts
const key = 'CF-1'
\`\`\`
`)

    expect(rendered).toContain('<h2>Details</h2>')
    expect(rendered).toContain('&lt;script&gt;')
    expect(rendered).not.toContain('<script>')
    expect(rendered).toContain('<a href="/cards/CF-1">Confetti</a>')
    expect(rendered).toContain('target="_blank" rel="noopener noreferrer"')
    expect(rendered).toContain('[Unsafe](javascript:alert(')
    expect(rendered).toContain('![Diagram](https://example.com/diagram.png)')
    expect(rendered).not.toContain('<img')
    expect(rendered).toContain('const key = \'CF-1\'')
  })
})
