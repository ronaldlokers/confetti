import tabler from '@iconify-json/tabler/icons.json'
import { describe, expect, test } from 'vitest'

import { CONNECTOR_ICONS, connectorPageSchema, connectorResultSchema } from './connectors'

const schema = connectorPageSchema('i-tabler-puzzle')
const accepts = (...children: unknown[]) => schema.safeParse({ children }).success
const text = { type: 'text', text: 'Text' }
const nested = (levels: number): unknown => levels === 1 ? text : { type: 'stack', children: [nested(levels - 1)] }

describe('connector page', () => {
  test('a page with every primitive is valid', () => {
    const page = {
      description: 'What this connector does',
      children: [
        { type: 'stack', boxed: true, children: [
          { type: 'row', children: [
            { type: 'icon', name: 'i-tabler-check', tone: 'success' },
            { type: 'icon', name: 'i-tabler-puzzle' },
            { type: 'heading', text: 'Heading' },
            { type: 'text', text: 'Text', tone: 'neutral' },
            { type: 'badge', text: 'Badge', tone: 'warning' },
            { type: 'link', text: 'Outside', href: 'https://example.test/path?a=1' },
            { type: 'link', text: 'Inside', href: '/projects' }
          ] }
        ] },
        { type: 'notice', text: 'Notice', tone: 'error' },
        { type: 'emptyState', title: 'Nothing here', text: 'Add something', icon: 'i-tabler-plug' },
        { type: 'copyField', label: 'Address', value: 'https://example.test/<num>' },
        { type: 'textField', name: 'title', label: 'Title', value: 'a', placeholder: 'b', hint: 'c' },
        { type: 'select', name: 'size', label: 'Size', value: 's', options: [{ value: 's', label: 'Small' }], action: 'save' },
        { type: 'checkboxList', name: 'items', label: 'Items', options: [{ value: 'a', label: 'A', checked: true }] },
        { type: 'button', text: 'Save', action: 'save', params: { id: '1' }, tone: 'primary', icon: 'i-tabler-check', disabled: true },
        { type: 'button', text: 'Remove', label: 'Remove this', action: 'remove', confirm: { title: 'Remove?', text: 'Gone.', button: 'Remove' } },
        { type: 'button', text: 'Add', action: 'add', dialog: { title: 'Add', text: 'Pick one', children: [text], button: 'Add' } }
      ],
      openDialog: { type: 'button', text: 'Choose', action: 'choose', dialog: { title: 'Choose', children: [text], button: 'Choose' } }
    }
    expect(schema.parse(page)).toEqual(page)
  })

  test.each([
    'javascript:alert(1)', 'http://example.test', '//evil.test', '/\\evil.test', '/\t/evil.test', '/\n/evil.test', 'data:text/html,x', 'projects', ''
  ])('refuses the link %j', (href) => {
    expect(accepts({ type: 'link', text: 'Link', href })).toBe(false)
  })

  test.each([
    ['an unknown icon', { type: 'icon', name: 'i-tabler-ghost' }],
    ['an unknown type', { type: 'html', text: '<b>x</b>' }],
    ['an unknown tone', { ...text, tone: 'pink' }],
    ['an extra property', { ...text, class: 'fixed' }],
    ['a text over 2000 characters', { type: 'text', text: 'x'.repeat(2001) }],
    ['a confirmation together with a dialog', {
      type: 'button', text: 'Add', action: 'add',
      confirm: { title: 'a', text: 'b', button: 'c' },
      dialog: { title: 'a', children: [], button: 'c' }
    }]
  ])('refuses %s', (_, node) => {
    expect(accepts(text)).toBe(true)
    expect(accepts(node)).toBe(false)
  })

  test('allows 8 levels and 500 nodes, dialogs included', () => {
    const inDialog = (levels: number) => ({ type: 'button', text: 'a', action: 'a', dialog: { title: 'a', button: 'a', children: [nested(levels)] } })
    expect(accepts(nested(8))).toBe(true)
    expect(accepts(nested(9))).toBe(false)
    expect(accepts(inDialog(7))).toBe(true)
    expect(accepts(inDialog(8))).toBe(false)
    expect(accepts(...Array(500).fill(text))).toBe(true)
    expect(accepts(...Array(501).fill(text))).toBe(false)
  })

  test('checks a dialog that opens by itself like the rest of the page', () => {
    const opens = (dialog: object | undefined) => schema.safeParse({ children: [], openDialog: { type: 'button', text: 'a', action: 'a', dialog } }).success
    const withChildren = (...children: unknown[]) => opens({ title: 'a', button: 'a', children })
    expect(withChildren(nested(7))).toBe(true)
    expect(withChildren(nested(8))).toBe(false)
    expect(withChildren({ type: 'icon', name: 'i-tabler-ghost' })).toBe(false)
    expect(opens(undefined)).toBe(false)
  })

  test('every icon exists', () => {
    expect(CONNECTOR_ICONS.filter(name => !(name.replace('i-tabler-', '') in tabler.icons))).toEqual([])
  })
})

describe('connector result', () => {
  test('redirects only to https', () => {
    const redirect = (url: string) => connectorResultSchema.safeParse({ redirect: { url, fields: { a: 'b' } } }).success
    expect(redirect('https://example.test/new')).toBe(true)
    expect(redirect('http://example.test/new')).toBe(false)
    expect(redirect('javascript:alert(1)')).toBe(false)
    expect(redirect('/projects')).toBe(false)
  })
})
