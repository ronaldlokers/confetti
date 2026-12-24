import { describe, expect, test } from 'vitest'

import type { CardReference } from '#shared/contracts/card'
import { cardLinkKeys, mentionMarkdown, renderMarkdown, type CardLinkOptions, type MentionOptions } from './render-markdown'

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

  const references: Record<string, CardReference | null> = {
    'CF-12': { key: 'CF-12', type: 'issue', title: 'Assign <b>epics</b>', status: 'in_progress', epic: null, taskCount: 0, doneTaskCount: 0 },
    'CF-31': null
  }
  const cardLinks: CardLinkOptions = {
    reference: key => references[key],
    labels: {
      type: { issue: 'Issue', epic: 'Epic', task: 'Task' },
      status: { todo: 'To do', in_progress: 'In progress', done: 'Done' },
      unavailable: 'Deleted, or you can\'t see this card',
      unavailableSuffix: ' (unavailable)'
    }
  }

  test('renders a card link as a reference chip with type, key, escaped title and status', () => {
    const rendered = renderMarkdown('See [CF-12](/cards/CF-12).', cardLinks)

    expect(rendered).toContain('<a class="card-ref" href="/cards/CF-12" data-card-ref="CF-12">')
    expect(rendered).toContain('aria-label="Issue"')
    expect(rendered).toContain('<span class="card-ref-title">Assign &lt;b&gt;epics&lt;/b&gt;</span>')
    expect(rendered).toContain('>In progress</span></a>.')
  })

  test('renders a card link with its own text as a link with the type icon and status', () => {
    const rendered = renderMarkdown('[the follow-up](/cards/CF-12)', cardLinks)

    expect(rendered).toContain('<a class="card-link" href="/cards/CF-12" data-card-ref="CF-12">')
    expect(rendered).toContain('the follow-up<span class="sr-only"> (issue CF-12)</span>')
    expect(rendered).not.toContain('Assign')
  })

  test('a link to an unavailable card shows only its struck-through key, or the author\'s text', () => {
    const chip = renderMarkdown('[CF-31](/cards/CF-31)', cardLinks)
    const text = renderMarkdown('[old proposal](/cards/CF-31)', cardLinks)

    expect(chip).toContain('<s>CF-31</s><span class="sr-only"> (unavailable)</span>')
    expect(chip).not.toContain('href')
    expect(text).toContain('<span data-card-ref-gone="CF-31">old proposal</span>')
    expect(text).not.toContain('href')
  })

  test('a card link stays a plain link until its card is loaded, and other links are untouched', () => {
    const rendered = renderMarkdown('[CF-40](/cards/CF-40) [**bold**](/cards/CF-12) [web](https://example.com/cards/CF-12)', cardLinks)

    expect(rendered).toContain('<a href="/cards/CF-40" data-card-ref="CF-40">CF-40</a>')
    expect(rendered).toContain('<a href="/cards/CF-12"><strong>bold</strong></a>')
    expect(rendered).toContain('<a href="https://example.com/cards/CF-12" target="_blank"')
  })

  const people: Record<string, ReturnType<MentionOptions['person']>> = {
    mila: { name: 'Mila <b>', href: '/projects/1/settings?tab=members', you: false },
    me: { name: 'Me', href: '/account', you: true },
    bot: { name: 'Bot', you: false },
    left: null
  }
  const mentions: MentionOptions = { person: id => people[id], gone: 'Not a member of this project' }

  test('renders a mention with the person\'s current, escaped name', () => {
    expect(renderMarkdown('Hi [@Old name](/people/mila)!', undefined, mentions))
      .toBe('<p>Hi <a class="mention" href="/projects/1/settings?tab=members" data-mention="mila">@Mila &lt;b&gt;</a>!</p>\n')
    expect(renderMarkdown('[@Me](/people/me)', undefined, mentions)).toContain('<a class="mention mention-you" href="/account"')
    expect(renderMarkdown('[@Bot](/people/bot)', undefined, mentions)).toContain('<span class="mention" data-mention="bot">@Bot</span>')
  })

  test('a mention shows the stored name without a link while loading and for someone who left', () => {
    expect(renderMarkdown('[@Joris *x* & co](/people/new)')).toContain('<span class="mention" data-mention="new">@Joris x &amp; co</span>')
    const gone = renderMarkdown('[@Joris](/people/left)', undefined, mentions)
    expect(gone).toContain('title="Not a member of this project" data-mention="left">@Joris</span>')
    expect(gone).not.toContain('href')
    // Not a mention: no @, or another site.
    expect(renderMarkdown('[Joris](/people/left) [@Joris](https://x.y/people/left)', undefined, mentions)).not.toContain('data-mention')
  })

  test('a name cannot break out of the mention', () => {
    expect(renderMarkdown(mentionMarkdown('left', 'A](https://evil.example) `b\\'), undefined, mentions))
      .toContain('data-mention="left">@A(https://evil.example) b</span>')
  })

  test('finds the keys of linked cards once each', () => {
    expect(cardLinkKeys('[CF-1](/cards/CF-1) [x](/cards/TST2-30) [CF-1](/cards/CF-1) [no](https://x.y/cards/CF-9)'))
      .toEqual(['CF-1', 'TST2-30'])
  })
})
