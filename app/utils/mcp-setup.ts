export const MCP_CLIENTS = ['claudeCode', 'codex', 'cursor'] as const
export type McpClient = (typeof MCP_CLIENTS)[number]

/** What to paste to connect each client with a token. The README shows the same text; its unit spec compares them. */
export function mcpSetup(address: string, token: string) {
  return {
    claudeCode: [{
      id: 'command',
      code: `claude mcp add --transport http confetti \\\n  ${address} \\\n  --header "Authorization: Bearer ${token}"`
    }],
    // Codex reads the token from the environment, so it stays out of the config file.
    codex: [
      { id: 'variable', code: `export CONFETTI_TOKEN="${token}"` },
      { id: 'config', code: `[mcp_servers.confetti]\nurl = "${address}"\nbearer_token_env_var = "CONFETTI_TOKEN"` }
    ],
    cursor: [{
      id: 'config',
      code: JSON.stringify({ mcpServers: { confetti: { url: address, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)
    }]
  } satisfies Record<McpClient, { id: string, code: string }[]>
}
