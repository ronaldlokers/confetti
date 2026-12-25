import { sql } from 'drizzle-orm'
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

import { session, user } from './auth.ts'

// The tables of Better Auth's OAuth server for MCP (its jwt, mcp and cimd plugins). The names of the tables and columns
// in code are the plugin's. What a person allowed an app is not here but in connected-app.ts.

const id = () => text('id').primaryKey()
const clientId = () => text('client_id').notNull().references(() => oauthClient.clientId, { onDelete: 'cascade' })
const userId = () => text('user_id').references(() => user.id, { onDelete: 'cascade' })
const sessionId = () => text('session_id').references(() => session.id, { onDelete: 'set null' })

/** The keys that sign access tokens. The private keys are encrypted with CONFETTI_AUTH_SECRET. */
export const jwks = pgTable('jwks', {
  id: id(),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
  createdAt: timestamp('created_at').notNull(),
  expiresAt: timestamp('expires_at'),
  alg: text('alg'),
  crv: text('crv')
})

/** An app that asked for access, as its client ID metadata document describes it. */
export const oauthClient = pgTable('oauth_client', {
  id: id(),
  clientId: text('client_id').notNull().unique(),
  clientSecret: text('client_secret'),
  clientDiscoveryId: text('client_discovery_id'),
  disabled: boolean('disabled').default(false),
  skipConsent: boolean('skip_consent'),
  enableEndSession: boolean('enable_end_session'),
  subjectType: text('subject_type'),
  scopes: text('scopes').array(),
  clientCredentialsScopes: text('client_credentials_scopes').array().default(sql`'{}'::text[]`),
  userId: userId(),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
  name: text('name'),
  uri: text('uri'),
  icon: text('icon'),
  contacts: text('contacts').array(),
  tos: text('tos'),
  policy: text('policy'),
  softwareId: text('software_id'),
  softwareVersion: text('software_version'),
  softwareStatement: text('software_statement'),
  redirectUris: text('redirect_uris').array().notNull(),
  postLogoutRedirectUris: text('post_logout_redirect_uris').array(),
  backchannelLogoutUri: text('backchannel_logout_uri'),
  backchannelLogoutSessionRequired: boolean('backchannel_logout_session_required'),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
  applicationType: text('application_type'),
  jwks: text('jwks'),
  jwksUri: text('jwks_uri'),
  grantTypes: text('grant_types').array(),
  responseTypes: text('response_types').array(),
  requirePKCE: boolean('require_pkce'),
  dpopBoundAccessTokens: boolean('dpop_bound_access_tokens').default(false),
  referenceId: text('reference_id'),
  metadata: jsonb('metadata')
}, table => [index('oauth_client_user_idx').on(table.userId)])

/** What access tokens are for. The only one is this server's /mcp. */
export const oauthResource = pgTable('oauth_resource', {
  id: id(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean('dpop_bound_access_tokens_required').default(false),
  disabled: boolean('disabled').default(false),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
  policyVersion: integer('policy_version').default(1),
  metadata: jsonb('metadata')
})

export const oauthClientResource = pgTable('oauth_client_resource', {
  id: id(),
  clientId: clientId(),
  resourceId: text('resource_id').notNull().references(() => oauthResource.identifier, { onDelete: 'cascade' }),
  metadata: jsonb('metadata'),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('oauth_client_resource_unique').on(table.clientId, table.resourceId),
  index('oauth_client_resource_resource_idx').on(table.resourceId)
])

/** Only hashes of the tokens are stored. */
export const oauthRefreshToken = pgTable('oauth_refresh_token', {
  id: id(),
  token: text('token').notNull().unique(),
  clientId: clientId(),
  sessionId: sessionId(),
  userId: userId().notNull(),
  referenceId: text('reference_id'),
  authorizationCodeId: text('authorization_code_id'),
  resources: text('resources').array(),
  requestedUserInfoClaims: text('requested_user_info_claims').array(),
  expiresAt: timestamp('expires_at'),
  createdAt: timestamp('created_at'),
  revoked: timestamp('revoked'),
  rotatedAt: timestamp('rotated_at'),
  rotationReplayResponse: text('rotation_replay_response'),
  rotationReplayExpiresAt: timestamp('rotation_replay_expires_at'),
  authTime: timestamp('auth_time'),
  confirmation: jsonb('confirmation'),
  scopes: text('scopes').array().notNull()
}, table => [
  index('oauth_refresh_token_client_idx').on(table.clientId),
  index('oauth_refresh_token_session_idx').on(table.sessionId),
  index('oauth_refresh_token_user_idx').on(table.userId),
  index('oauth_refresh_token_code_idx').on(table.authorizationCodeId)
])

export const oauthAccessToken = pgTable('oauth_access_token', {
  id: id(),
  token: text('token').unique(),
  clientId: clientId(),
  sessionId: sessionId(),
  userId: userId(),
  referenceId: text('reference_id'),
  authorizationCodeId: text('authorization_code_id'),
  resources: text('resources').array(),
  requestedUserInfoClaims: text('requested_user_info_claims').array(),
  refreshId: text('refresh_id').references(() => oauthRefreshToken.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at'),
  createdAt: timestamp('created_at'),
  revoked: timestamp('revoked'),
  confirmation: jsonb('confirmation'),
  scopes: text('scopes').array().notNull()
}, table => [
  index('oauth_access_token_client_idx').on(table.clientId),
  index('oauth_access_token_session_idx').on(table.sessionId),
  index('oauth_access_token_user_idx').on(table.userId),
  index('oauth_access_token_code_idx').on(table.authorizationCodeId),
  index('oauth_access_token_refresh_idx').on(table.refreshId)
])

export const oauthConsent = pgTable('oauth_consent', {
  id: id(),
  clientId: clientId(),
  userId: userId(),
  referenceId: text('reference_id'),
  resources: text('resources').array(),
  requestedUserInfoClaims: text('requested_user_info_claims').array(),
  scopes: text('scopes').array().notNull(),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('oauth_consent_client_idx').on(table.clientId),
  index('oauth_consent_user_idx').on(table.userId)
])

/** Used client assertions, so that none is accepted twice. */
export const oauthClientAssertion = pgTable('oauth_client_assertion', {
  id: id(),
  expiresAt: timestamp('expires_at').notNull()
})
