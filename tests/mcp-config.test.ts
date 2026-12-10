import { expect, it } from 'vitest'
import { buildMcpClientConfig } from '../src/core/mcp-config'
const status = { enabled: true, endpoint: 'http://127.0.0.1:36037/mcp', token: 'test-local-token' }
it('exports WorkBuddy streamableHttp JSON with the current endpoint and Bearer token', () => {
  const config = JSON.parse(buildMcpClientConfig(status, 'workbuddy')).mcpServers['patent-workbench-local']
  expect(config).toEqual({ type: 'streamableHttp', url: status.endpoint, headers: { Authorization: 'Bearer test-local-token' } })
})
it('exports a Codex TOML table and correctly escaped headers rather than generic JSON', () => {
  const config = buildMcpClientConfig({ ...status, token: 'test"quoted\\token' }, 'codex')
  expect(config).toContain('[mcp_servers.patent-workbench-local]')
  expect(config).toContain('url = "http://127.0.0.1:36037/mcp"')
  expect(config).toContain('http_headers = { Authorization = "Bearer test\\"quoted\\\\token" }')
  expect(config).not.toContain('mcpServers')
})
it('does not export a disabled, missing or non-local server', () => {
  expect(() => buildMcpClientConfig({ enabled: false }, 'codex')).toThrow(/启用/)
  expect(() => buildMcpClientConfig({ ...status, token: '' }, 'codex')).toThrow(/凭证/)
  expect(() => buildMcpClientConfig({ ...status, endpoint: 'https://example.com/mcp' }, 'workbuddy')).toThrow(/本机/)
  expect(() => buildMcpClientConfig(status, 'invalid' as any)).toThrow(/客户端/)
})
