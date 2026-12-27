import type { Connector } from '#server/connectors'

// The registry of the e2e build: one connector that draws every primitive and can fail on request.
// Its state is kept per project (or per person for the admin page), because all specs share the server.
const keyOf = (request: { project: { id: string } | null, user: { name: string } }) => request.project?.id ?? `admin ${request.user.name}`

const fixture: Connector = {
  id: 'fixture',
  name: 'Fixture',
  icon: 'i-tabler-puzzle',
  scopes: ['admin', 'project'],
  pullRequestExample: 'https://fixture.example/repository/pull/12',

  async page(request) {
    const key = keyOf(request)
    if (request.secrets[`broken ${key}`]) return { children: [{ type: 'html', text: '<b>Not allowed</b>' }] }
    const finished = request.secrets[`callback ${key}`]
    const saved = request.secrets[`saved ${key}`]
    return {
      description: 'Shows everything a connector can draw.',
      children: [
        { type: 'notice', text: `Finished setups: ${finished ?? 'none'}`, tone: 'warning' },
        { type: 'heading', text: 'Items' },
        { type: 'stack', boxed: true, children: [
          { type: 'row', children: [
            { type: 'icon', name: 'i-tabler-puzzle', tone: 'primary' },
            { type: 'stack', children: [
              { type: 'text', text: request.project ? `Item of ${request.project.key}` : 'Item of everyone' },
              { type: 'text', text: 'A longer line that explains the item, so a phone has something to wrap.', tone: 'neutral' }
            ] },
            { type: 'badge', text: 'Connected', tone: 'success' },
            { type: 'link', text: 'Manage', href: 'https://fixture.example/items/1' },
            { type: 'button', text: 'Remove', action: 'remove', params: { id: '1' }, tone: 'error', icon: 'i-tabler-unlink', confirm: { title: 'Remove this item?', text: 'It can be added again.', button: 'Remove item' } }
          ] },
          { type: 'row', children: [
            { type: 'text', text: 'Nothing to press here' },
            { type: 'button', text: 'Not available', action: 'save', disabled: true }
          ] }
        ] },
        ...request.repositories.map(({ id, name }) => ({ type: 'row', children: [
          { type: 'text', text: name },
          { type: 'button', text: 'Disconnect', label: `Disconnect ${name}`, action: 'disconnect', params: { id } }
        ] })),
        ...request.project ? [{ type: 'cardMoves' } as const] : [],
        { type: 'copyField', label: 'Address', value: `${request.publicUrl}/cards/<num>` },
        { type: 'text', text: `Saved: ${saved ?? 'nothing'}` },
        { type: 'textField', name: 'title', label: 'Title', placeholder: 'A title', hint: 'Shown to everyone.' },
        { type: 'checkboxList', name: 'items', label: 'Which items', options: [{ value: 'a', label: 'Item A', checked: true }, { value: 'b', label: 'Item B' }] },
        { type: 'row', children: [
          { type: 'button', text: 'Save', action: 'save', tone: 'primary' },
          { type: 'button', text: 'Fail', action: 'fail' },
          { type: 'button', text: 'Break', action: 'broken' },
          { type: 'button', text: 'Set up', action: 'redirect' },
          { type: 'button', text: 'Add item', action: 'save', icon: 'i-tabler-plus', dialog: {
            title: 'Add an item',
            text: 'Pick a name.',
            children: [{ type: 'textField', name: 'name', label: 'Name' }],
            button: 'Add'
          } }
        ] },
        { type: 'select', name: 'size', label: 'Size', value: 'small', options: [{ value: 'small', label: 'Small' }, { value: 'large', label: 'Large' }], action: 'save' },
        { type: 'emptyState', title: 'No history yet', text: 'Changes appear here.', icon: 'i-tabler-clock' }
      ],
      openDialog: finished === 'choose'
        ? { type: 'button', text: 'Connect', action: 'connect', dialog: {
            title: 'Choose repositories',
            children: [{ type: 'checkboxList', name: 'repositories', label: 'Repositories', options: ['garlands', 'balloons'].map(value => ({ value, label: value })) }],
            button: 'Connect'
          } }
        : undefined
    }
  },

  async action(request) {
    const key = keyOf(request)
    switch (request.action) {
      case 'save': return { secrets: { [`saved ${key}`]: JSON.stringify(request.values) } }
      case 'remove': return { secrets: { [`saved ${key}`]: `removed ${request.params.id}` } }
      case 'connect': return { repositories: { connect: [request.values.repositories ?? []].flat().map(id => ({ id, name: id, url: `https://fixture.example/${id}` })) } }
      case 'disconnect': return { repositories: { disconnect: [request.params.id] } }
      case 'broken': return { secrets: { [`broken ${key}`]: 'yes' } }
      case 'redirect': return { redirect: { url: 'https://fixture.example/new', fields: { state: request.state, manifest: '{"name":"Confetti"}' } } }
      case 'fail': return { error: 'The fixture refused this.' }
      default: throw new Error(`Unknown action ${request.action}`)
    }
  },

  async callback(request) {
    if (request.query.code === 'refused') return { error: 'Refused' }
    return { secrets: { [`callback ${keyOf(request)}`]: request.query.code ?? 'no code' } }
  },

  async webhook(request) {
    if (request.headers['x-fixture-signature'] !== 'valid') return { status: 400 }
    // A test can put the rest of the answer in the message.
    return { status: 202, secrets: { webhook: request.body }, ...JSON.parse(request.body).answer }
  },

  async refresh() {
    return {}
  },

  async sync() {
    return {}
  },
  // The address names the repository by its id. Number 404 does not exist.
  async pullRequest({ url, repositories }) {
    const [, repositoryId, number] = url.match(/^https:\/\/fixture\.example\/([\w-]+)\/pull\/(\d+)$/) ?? []
    if (!repositoryId) return {}
    if (!repositories.some(({ id }) => id === repositoryId)) return { problem: 'not_connected' }
    if (number === '404') return { problem: 'not_found' }
    return { pullRequest: {
      repositoryId, id: `${repositoryId}-${number}`, number: Number(number), url, title: `Fetched ${number}`, description: '', branch: 'work', base: 'main', defaultBranch: 'main', state: 'open', head: 'one', fork: false, updatedAt: '2026-01-01T10:00:00Z'
    } }
  }
}

export const connectors: Connector[] = [fixture]
