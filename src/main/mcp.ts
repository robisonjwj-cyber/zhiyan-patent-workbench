import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import type { McpStatus } from '../shared/types'

interface Options {
  invoke: (tool: string, args: Record<string, unknown>) => Promise<unknown>
  dataRoot: string
  sessionIdleTimeoutMs?: number
  maxSessions?: number
}
interface LocalConfig { enabled: boolean; token: string; port?: number }
interface Session { server: McpServer; transport: StreamableHTTPServerTransport; lastActivityAt: number }
const bodyLimit = 1024 * 1024
const projectId = z.string().min(1)
const toolSchemas = {
  list_projects: z.strictObject({}),
  create_project: z.strictObject({ name: z.string().optional(), brief: z.string().optional() }),
  get_project: z.strictObject({ projectId }),
  import_documents: z.strictObject({ projectId, filePaths: z.array(z.string().min(1)) }),
  recommend_titles: z.strictObject({ projectId, instructions: z.string().optional() }),
  extract_facts: z.strictObject({ projectId }),
  generate_patent: z.strictObject({ projectId, resume: z.boolean().optional(), search: z.boolean().optional(), instructions: z.string().optional() }),
  get_task: z.strictObject({ taskId: z.string().min(1) }),
  cancel_task: z.strictObject({ taskId: z.string().min(1) }),
  check_project: z.strictObject({ projectId }),
  review_project: z.strictObject({projectId}),
  answer_clarifications: z.strictObject({ projectId, sourceHash:z.string().min(1), answers:z.array(z.strictObject({id:z.string().min(1),answer:z.string().trim().min(1).max(3000)})).min(1).max(10) }),
  export_docx: z.strictObject({ projectId })
}

/** Local-only MCP adapter. Application services own job scheduling and all disk writes/exports. */
export class McpController {
  private listener?: Server
  private current: McpStatus = { enabled: false }
  private config?: LocalConfig
  private readonly sessions = new Map<string, Session>()
  private readonly connections = new Set<Session>()
  private transition: Promise<unknown> = Promise.resolve()
  private cleanupTimer?: ReturnType<typeof setInterval>
  private readonly sessionIdleTimeoutMs: number
  private readonly maxSessions: number

  constructor(private readonly options: Options) {
    this.sessionIdleTimeoutMs = Number.isSafeInteger(options.sessionIdleTimeoutMs) && options.sessionIdleTimeoutMs! > 0 ? options.sessionIdleTimeoutMs! : 15 * 60_000
    this.maxSessions = Number.isSafeInteger(options.maxSessions) && options.maxSessions! > 0 ? options.maxSessions! : 32
  }

  status(): McpStatus { return { ...this.current } }

  initialize(): Promise<McpStatus> {
    return this.serial(async () => {
      await this.loadConfig()
      return this.config!.enabled ? this.startListener() : this.status()
    })
  }

  start(): Promise<McpStatus> { return this.serial(() => this.startListener()) }

  /** User action: turn MCP off and remember that choice. */
  stop(): Promise<McpStatus> { return this.serial(() => this.stopListener(true)) }

  /** Application exit: release resources while preserving the user's enabled choice. */
  shutdown(): Promise<McpStatus> { return this.serial(() => this.stopListener(false)) }

  private async stopListener(disable: boolean): Promise<McpStatus> {
    const listener = this.listener
    this.listener = undefined
    this.current = { enabled: false }
    if (this.cleanupTimer) clearInterval(this.cleanupTimer)
    this.cleanupTimer = undefined
    await Promise.allSettled([...this.connections].map(session => this.closeSession(session)))
    this.connections.clear()
    this.sessions.clear()
    if (listener) {
      await new Promise<void>((resolve, reject) => {
        listener.close(error => error ? reject(error) : resolve())
        listener.closeAllConnections()
      })
    }
    if (disable) {
      await this.loadConfig()
      this.config!.enabled = false
      await this.saveConfig()
    }
    return this.status()
  }

  private serial(action: () => Promise<McpStatus>): Promise<McpStatus> {
    const next = this.transition.then(action, action)
    this.transition = next.catch(() => {})
    return next
  }

  private async loadConfig(): Promise<void> {
    if (this.config) return
    let saved: Partial<LocalConfig> = {}
    try { saved = JSON.parse(await readFile(join(this.options.dataRoot, 'mcp.json'), 'utf8')) ?? {} }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('无法读取本机 MCP 配置。') }
    this.config = {
      enabled: saved.enabled === true,
      token: typeof saved.token === 'string' && /^[a-f0-9]{64}$/.test(saved.token) ? saved.token : randomBytes(32).toString('hex'),
      port: Number.isInteger(saved.port) && saved.port! > 0 && saved.port! <= 65535 ? saved.port : undefined
    }
  }

  private async saveConfig(): Promise<void> {
    await mkdir(this.options.dataRoot, { recursive: true })
    const target = join(this.options.dataRoot, 'mcp.json')
    const temporary = `${target}.${randomUUID()}.tmp`
    await writeFile(temporary, JSON.stringify(this.config, null, 2), { mode: 0o600 })
    await rename(temporary, target)
  }

  private async startListener(): Promise<McpStatus> {
    if (this.listener) return this.status()
    await this.loadConfig()
    const listener = createServer((request, response) => {
      void this.handleRequest(request, response).catch(() => {
        if (!response.headersSent) this.reject(response, 500, '本机 MCP 请求处理失败。')
        else response.end()
      })
    })
    listener.headersTimeout = 10_000
    listener.requestTimeout = 30_000
    try {
      await new Promise<void>((resolve, reject) => {
        const failed = (error: Error) => reject(error)
        listener.once('error', failed)
        listener.listen(this.config!.port ?? 0, '127.0.0.1', () => {
          listener.off('error', failed)
          resolve()
        })
      })
      const port = (listener.address() as { port: number }).port
      const endpoint = `http://127.0.0.1:${port}/mcp`
      this.config = { ...this.config!, enabled: true, port }
      await this.saveConfig()
      this.current = {
        enabled: true, endpoint, port, token: this.config.token,
        clientConfig: JSON.stringify({ mcpServers: { 'patent-workbench-local': { url: endpoint, headers: { Authorization: `Bearer ${this.config.token}` } } } }, null, 2)
      }
      this.listener = listener
      this.cleanupTimer = setInterval(() => {
        void this.expireSessions()
      }, Math.max(1, Math.min(30_000, this.sessionIdleTimeoutMs / 2)))
      this.cleanupTimer.unref()
      return this.status()
    } catch {
      listener.close()
      throw new Error('无法启动本机 MCP 服务，请检查本机端口和配置目录。')
    }
  }

  private reject(response: ServerResponse, status: number, message: string): void {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    response.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }))
  }

  private async closeSession(session: Session): Promise<void> {
    if (session.transport.sessionId) this.sessions.delete(session.transport.sessionId)
    this.connections.delete(session)
    // Explicit transport cleanup also covers a failed connect before the server took ownership.
    await Promise.allSettled([session.server.close(), session.transport.close()])
  }

  private async expireSessions(): Promise<void> {
    const deadline = Date.now() - this.sessionIdleTimeoutMs
    await Promise.all([...this.connections].filter(session => session.lastActivityAt <= deadline).map(session => this.closeSession(session)))
  }

  private async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('Cache-Control', 'no-store')
    const authority = `127.0.0.1:${this.current.port}`
    if (request.headers.host !== authority || (request.headers.origin !== undefined && request.headers.origin !== `http://${authority}`)) {
      this.reject(response, 403, '仅允许本机来源。'); return
    }
    const supplied = Buffer.from(request.headers.authorization ?? '')
    const expected = Buffer.from(`Bearer ${this.config!.token}`)
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      this.reject(response, 401, '需要本机 MCP 连接凭证。'); return
    }
    if (request.url !== '/mcp') { this.reject(response, 404, '未找到 MCP 端点。'); return }
    if (!['POST', 'GET', 'DELETE'].includes(request.method ?? '')) {
      response.setHeader('Allow', 'POST, GET, DELETE')
      this.reject(response, 405, '不支持的请求方法。'); return
    }
    let body: unknown
    if (request.method === 'POST') {
      if (Number(request.headers['content-length']) > bodyLimit) { this.reject(response, 413, '请求内容过大。'); return }
      let size = 0
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += buffer.length
        if (size > bodyLimit) { this.reject(response, 413, '请求内容过大。'); return }
        chunks.push(buffer)
      }
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
      catch { this.reject(response, 400, '请求必须是有效 JSON。'); return }
    }
    const sessionId = request.headers['mcp-session-id']
    if (sessionId !== undefined) {
      const session = typeof sessionId === 'string' ? this.sessions.get(sessionId) : undefined
      if (!session) { this.reject(response, 404, 'MCP 会话不存在。'); return }
      if (Date.now() - session.lastActivityAt >= this.sessionIdleTimeoutMs) {
        await this.closeSession(session)
        this.reject(response, 404, 'MCP 会话已过期，请重新连接。'); return
      }
      session.lastActivityAt = Date.now()
      await session.transport.handleRequest(request, response, body)
      return
    }
    if (request.method !== 'POST' || !isInitializeRequest(body)) {
      this.reject(response, 400, '请先初始化 MCP 会话。'); return
    }
    await this.expireSessions()
    if (!this.current.enabled || this.connections.size >= this.maxSessions) {
      this.reject(response, 503, '本机 MCP 会话已达上限，请关闭空闲会话或稍后重试。'); return
    }
    const server = new McpServer({ name: 'patent-workbench-local', version: '0.4.1' }, { maxToolInputElements: 10_000, instructions:'生成和复核会调用用户配置的付费模型。generate_patent返回后台任务ID，使用get_task查询。awaiting_input表示必须get_project读取澄清问题并向用户询问，未经用户授权不得自行决定技术方案；答复后answer_clarifications，再generate_patent(resume:true)。completed仅表示流程结束，应读取quality.status和issues，不能称已人工审核或可授权。review_project可复核并进行有上限的有据修正，复核仍有说明书或摘要错误时最多定向重修一次；客户端答复不会标记人工审核完成。' })
    for (const [name, schema] of Object.entries(toolSchemas)) {
      server.registerTool(name, { inputSchema: schema, description: name==='answer_clarifications'?'提交用户/经授权客户端的技术澄清答复；sourceHash从最新get_project.clarifications获取，不能沿用旧版本。':name==='review_project'?'调用已配置模型，重新复核并有限修正现有稿件；返回任务ID。':name==='generate_patent'?'启动真实模型后台自动成稿；等待澄清时需用户答复后resume，完成后仍须检查quality。':undefined, annotations:{ readOnlyHint:['list_projects','get_project','get_task','check_project'].includes(name),destructiveHint:false } }, async (args: Record<string, unknown>): Promise<CallToolResult> => {
        try {
          const result = await this.options.invoke(name, args)
          return { content: [{ type: 'text', text: JSON.stringify(result ?? null) }] }
        } catch {
          // Provider errors may contain API keys or request headers: never forward raw error text.
          return { isError: true, content: [{ type: 'text', text: '操作失败，请在本机应用中查看任务状态或检查设置。' }] }
        }
      })
    }
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      enableJsonResponse: true,
      onsessioninitialized: id => { this.sessions.set(id, session) },
      onsessionclosed: id => { this.sessions.delete(id) }
    })
    const session: Session = { server, transport, lastActivityAt: Date.now() }
    this.connections.add(session)
    let initialized = false
    try {
      await server.connect(transport)
      const closed = transport.onclose
      transport.onclose = () => {
        if (transport.sessionId) this.sessions.delete(transport.sessionId)
        this.connections.delete(session)
        closed?.()
      }
      await transport.handleRequest(request, response, body)
      initialized = !!transport.sessionId && response.statusCode < 400
    } finally {
      if (!initialized) await this.closeSession(session)
    }
  }
}
