import { expect, inject, test } from 'vitest'

import { setupE2e } from '~~/test/e2e'

const origin = new URL(inject('e2eHost')).origin
const resource = `${origin}/mcp`

await setupE2e()

test('an app finds out where to sign in', async () => {
  const refused = await fetch(resource, { method: 'POST' })
  expect(refused.status).toBe(401)
  expect(refused.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`)

  for (const path of ['oauth-protected-resource/mcp', 'oauth-protected-resource']) {
    const metadata = await fetch(`${origin}/.well-known/${path}`)
    expect(await metadata.json()).toMatchObject({ resource, authorization_servers: [origin] })
  }

  const server = await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json()
  expect(server).toMatchObject({
    issuer: origin,
    authorization_endpoint: `${origin}/api/auth/oauth2/authorize`,
    token_endpoint: `${origin}/api/auth/oauth2/token`,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['mcp', 'offline_access'],
    grant_types_supported: ['authorization_code', 'refresh_token']
  })
  expect(server.token_endpoint_auth_methods_supported).toEqual(expect.arrayContaining(['none', 'private_key_jwt']))
  expect(server).not.toHaveProperty('registration_endpoint')
})

test('the REST API does not send an app to the sign-in for MCP', async () => {
  const refused = await fetch(`${origin}/api/v1/projects`)
  expect(refused.status).toBe(401)
  expect(refused.headers.has('www-authenticate')).toBe(false)
})

test.each(['consent', 'continue', 'register', 'create-client', 'get-clients', 'introspect', 'userinfo'])(
  'the endpoint %s of the sign-in library is closed', async (name) => {
    for (const method of ['GET', 'POST']) {
      expect((await fetch(`${origin}/api/auth/oauth2/${name}`, { method })).status).toBe(404)
    }
  })
