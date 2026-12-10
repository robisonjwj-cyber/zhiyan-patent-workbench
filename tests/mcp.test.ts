import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request as httpRequest } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { McpController } from '../src/main/mcp'
import type { McpStatus } from '../src/shared/types'

const roots: string[] = []
const controllers: McpController[] = []
const clients: Client[] = []

async function controller(invoke: (name: string, args: Record<string, unknown>) => Promise<unknown> = async () => [], limits: { sessionIdleTimeoutMs?: number; maxSessions?: number } = {}) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'patent-mcp-'))
  roots.push(dataRoot)
  const server = new McpController({ dataRoot, invoke, ...limits })
  controllers.push(server)
  return { server, dataRoot }
}

async function connect(status: McpStatus) {
  const client = new Client({ name: 'local-integration-test', version: '1.0.0' })
  clients.push(client)
  const transport = new StreamableHTTPClientTransport(new URL(status.endpoint!), {
    requestInit: { headers: { Authorization: `Bearer ${status.token}` } }
  })
  await client.connect(transport)
  return { client, transport }
}

function post(status: McpStatus, headers: Record<string, string> = {}, body = '{}') {
  return fetch(status.endpoint!, {
    method: 'POST', headers: {
      Authorization: `Bearer ${status.token}`, 'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream', ...headers
    }, body
  })
}

const initialization = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
  protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'capacity-test', version: '1.0.0' }
} })

afterEach(async () => {
  await Promise.all(clients.splice(0).map(client => client.close().catch(() => {})))
  await Promise.all(controllers.splice(0).map(server => server.shutdown()))
  await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('local MCP controller', () => {
  it('defaults off, persists its credential, restores the enabled choice and stops its listener', async () => {
    const { server, dataRoot } = await controller()
    expect(server.status()).toEqual({ enabled: false })
    expect(await server.initialize()).toEqual({ enabled: false })
    const started = await server.start()
    expect(started.endpoint).toBe(`http://127.0.0.1:${started.port}/mcp`)
    expect(started.token).toMatch(/^[a-f0-9]{64}$/)
    const config = JSON.parse(started.clientConfig!)
    expect(config.mcpServers['patent-workbench-local']).toEqual({
      url: started.endpoint, headers: { Authorization: `Bearer ${started.token}` }
    })
    expect((await server.start()).endpoint).toBe(started.endpoint)
    const saved = JSON.parse(await readFile(join(dataRoot, 'mcp.json'), 'utf8'))
    expect(saved.enabled).toBe(true)
    expect(saved.token).toBe(started.token)
    expect(await server.stop()).toEqual({ enabled: false })
    await expect(fetch(started.endpoint!, { signal: AbortSignal.timeout(1000) })).rejects.toThrow()
    const restarted = await server.start()
    expect(restarted.token).toBe(started.token)
    await server.stop()
    await writeFile(join(dataRoot, 'mcp.json'), JSON.stringify({ ...saved, enabled: true }))
    const restored = new McpController({ dataRoot, invoke: async () => [] })
    controllers.push(restored)
    expect((await restored.initialize()).enabled).toBe(true)
    expect(restored.status().token).toBe(started.token)
  })

  it('preserves the enabled choice, token and port across application shutdown and restart', async () => {
    const { server, dataRoot } = await controller()
    const started = await server.start()
    const { client } = await connect(started)
    expect((await client.listTools()).tools).toHaveLength(13)
    expect(await server.shutdown()).toEqual({ enabled: false })
    await expect(fetch(started.endpoint!, { signal: AbortSignal.timeout(1000) })).rejects.toThrow()
    const saved = JSON.parse(await readFile(join(dataRoot, 'mcp.json'), 'utf8'))
    expect(saved.enabled).toBe(true)
    expect(saved.token).toBe(started.token)
    expect(saved.port).toBe(started.port)
    const restarted = new McpController({ dataRoot, invoke: async () => [] })
    controllers.push(restarted)
    const restored = await restarted.initialize()
    expect(restored.enabled).toBe(true)
    expect(restored.endpoint).toBe(started.endpoint)
    expect(restored.token).toBe(started.token)
    await restarted.stop()
    const disabled = new McpController({ dataRoot, invoke: async () => [] })
    controllers.push(disabled)
    expect(await disabled.initialize()).toEqual({ enabled: false })
  })

  it('initializes independent official clients and exposes only validated application tools', async () => {
    const job = { id: 'job-1', projectId: 'p1', task: 'automatic', status: 'running', stage: 'facts', progress: 0, message: '', startedAt: 'now', updatedAt: 'now' }
    const { server } = await controller(async (name, args) => name === 'generate_patent' ? job : { name, args })
    const status = await server.start()
    const { client, transport } = await connect(status)
    const other = await connect(status)
    expect(transport.sessionId).toBeTruthy()
    expect(other.transport.sessionId).not.toBe(transport.sessionId)
    const tools = await client.listTools()
    expect(tools.tools.map(tool => tool.name).sort()).toEqual([
      'answer_clarifications', 'cancel_task', 'check_project', 'create_project', 'export_docx', 'extract_facts',
      'generate_patent', 'get_project', 'get_task', 'import_documents', 'list_projects', 'recommend_titles', 'review_project'
    ])
    for (const [name, args] of [
      ['list_projects', {}], ['create_project', { brief: '材料' }], ['get_project', { projectId: 'p1' }],
      ['import_documents', { projectId: 'p1', filePaths: ['C:/input/source.pdf'] }],
      ['recommend_titles', { projectId: 'p1', instructions: '关注工艺' }], ['extract_facts', { projectId: 'p1' }],
      ['get_task', { taskId: 'job-1' }], ['cancel_task', { taskId: 'job-1' }],
      ['check_project', { projectId: 'p1' }], ['export_docx', { projectId: 'p1' }]
    ] as [string, Record<string, unknown>][]) {
      const result = await client.callTool({ name, arguments: args })
      expect(result.isError).not.toBe(true)
      expect(JSON.parse((result.content as { text: string }[])[0].text)).toEqual({ name, args })
    }
    const generated = await client.callTool({ name: 'generate_patent', arguments: { projectId: 'p1', resume: true, search: false, instructions: '继续' } })
    expect(JSON.parse((generated.content as { text: string }[])[0].text)).toEqual(job)
    expect((await client.callTool({ name: 'get_project', arguments: {} })).isError).toBe(true)
    expect((await client.callTool({ name: 'export_docx', arguments: { projectId: 'p1', outputPath: 'C:/outside' } })).isError).toBe(true)
    await transport.terminateSession()
    expect((await other.client.listTools()).tools).toHaveLength(13)
    await server.stop()
    await expect(other.client.listTools()).rejects.toThrow()
  })

  it('rejects missing credentials, hostile origins/hosts, malformed requests and large bodies without permissive CORS', async () => {
    const { server } = await controller()
    const status = await server.start()
    expect((await post(status, { Authorization: '' })).status).toBe(401)
    expect((await post(status, { Authorization: 'Bearer wrong' })).status).toBe(401)
    const origin = await post(status, { Origin: 'https://untrusted.example' })
    expect(origin.status).toBe(403)
    expect(origin.headers.get('access-control-allow-origin')).toBeNull()
    // Fetch ignores a custom Host header; use Node HTTP to exercise the actual wire header.
    const badHost = await new Promise<number | undefined>((resolve, reject) => {
      const request = httpRequest(status.endpoint!, { method: 'POST', headers: { Host: 'untrusted.example', Authorization: `Bearer ${status.token}` } }, response => {
        response.resume()
        response.on('end', () => resolve(response.statusCode))
      })
      request.on('error', reject)
      request.end('{}')
    })
    expect(badHost).toBe(403)
    expect((await post(status, {}, '{')).status).toBe(400)
    expect((await post(status, {}, JSON.stringify({ x: 'x'.repeat(1024 * 1024) }))).status).toBe(413)
    expect((await fetch(status.endpoint!, { method: 'OPTIONS' })).headers.get('access-control-allow-origin')).toBeNull()
    expect((await post(status, {}, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))).status).toBe(400)
  })

  it('keeps internal service errors and provider credentials out of tool responses', async () => {
    const { server } = await controller(async () => { throw new Error('provider failed: apiKey=sk-secret-fixture') })
    const { client } = await connect(await server.start())
    const result = await client.callTool({ name: 'list_projects', arguments: {} })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result)).not.toContain('sk-secret-fixture')
    expect(JSON.stringify(result)).not.toContain('apiKey')
  })

  it('enforces the size limit for chunked requests without resetting the rejection response', async () => {
    const { server } = await controller()
    const status = await server.start()
    const result = await new Promise<number | undefined>((resolve, reject) => {
      const request = httpRequest(status.endpoint!, {
        method: 'POST', headers: { Authorization: `Bearer ${status.token}`, 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' }
      }, response => {
        response.resume()
        response.on('end', () => resolve(response.statusCode))
        response.on('error', reject)
      })
      request.on('error', reject)
      request.write('x'.repeat(1024 * 1024))
      request.end('x')
    })
    expect(result).toBe(413)
  })

  it('expires abandoned official-client sessions and releases their capacity', async () => {
    const { server } = await controller(undefined, { sessionIdleTimeoutMs: 100, maxSessions: 1 })
    const status = await server.start()
    const { client, transport } = await connect(status)
    const abandonedId = transport.sessionId!
    await client.close() // The official HTTP client closes SSE but does not send session DELETE.
    expect((await post(status, {}, initialization)).status).toBe(503)
    await new Promise(resolve => setTimeout(resolve, 300))
    expect((await post(status, { 'mcp-session-id': abandonedId }, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))).status).toBe(404)
    const replacement = await connect(status)
    expect((await replacement.client.listTools()).tools).toHaveLength(13)
  })

  it('bounds initialized sessions while unauthorized and failed initialization requests consume no capacity', async () => {
    const { server } = await controller(undefined, { maxSessions: 1 })
    const status = await server.start()
    expect((await post(status, { Authorization: 'Bearer wrong' }, initialization)).status).toBe(401)
    expect((await post(status, { Accept: 'application/json' }, initialization)).status).toBe(406)
    expect((await post(status, { Accept: 'application/json' }, initialization)).status).toBe(406)
    const first = await connect(status)
    expect((await post(status, {}, initialization)).status).toBe(503)
    expect((await post(status, { Authorization: 'Bearer wrong' }, initialization)).status).toBe(401)
    expect((await first.client.listTools()).tools).toHaveLength(13)
    await first.transport.terminateSession()
    const next = await connect(status)
    expect((await next.client.listTools()).tools).toHaveLength(13)
  })

  it('closes an idle SDK SSE stream from its cleanup timer without another request', async () => {
    const { server } = await controller(undefined, { sessionIdleTimeoutMs: 100 })
    const status = await server.start()
    const initialized = await post(status, {}, initialization)
    const sessionId = initialized.headers.get('mcp-session-id')!
    expect(sessionId).toBeTruthy()
    await initialized.text()
    const stream = await fetch(status.endpoint!, { headers: {
      Authorization: `Bearer ${status.token}`, 'mcp-session-id': sessionId, Accept: 'text/event-stream'
    }, signal: AbortSignal.timeout(2000) })
    expect(stream.status).toBe(200)
    expect(await stream.text()).toBe('')
    expect((await post(status, { 'mcp-session-id': sessionId }, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))).status).toBe(404)
  })
})
