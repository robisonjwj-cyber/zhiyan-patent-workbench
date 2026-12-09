import { afterEach, expect, it } from 'vitest'
import { createServer, type Server, type RequestListener } from 'node:http'
import { callModel, endpointFor, listModelCapabilities } from '../src/main/model'
const servers: Server[] = []
afterEach(async () => { for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise<void>(r => s.close(() => r())) } })
const settings = { baseUrl: '', model: 'test-model', protocol: 'chat' as const, maxTokens: 4096, hasKey: true }
async function serve(handler: RequestListener) {
  const server = createServer(handler); servers.push(server)
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(server.address() as any).port}/v1`
}
it('normalizes pasted completion endpoints without duplicating path segments', () => {
  expect(endpointFor('https://api.example.com/v1/chat/completions/', 'chat')).toBe('https://api.example.com/v1/chat/completions')
  expect(endpointFor('https://api.example.com/v1', 'responses')).toBe('https://api.example.com/v1/responses')
  expect(() => endpointFor('file:///secret', 'chat')).toThrow(/地址/)
})
it('allows legacy token fields and nonstreaming requests for compatible providers', async () => {
  let received: any
  const baseUrl = await serve(async (req, res) => { let raw = ''; for await (const chunk of req) raw += chunk; received = JSON.parse(raw); res.setHeader('Content-Type', 'application/json'); res.end('{"choices":[{"message":{"content":"完整输出"}}]}') })
  await callModel({ ...settings, baseUrl, tokenParameter: 'max_tokens', streaming: false }, 'key', '请求', new AbortController().signal)
  expect(received.max_tokens).toBe(4096)
  expect(received.max_completion_tokens).toBeUndefined()
  expect(received.stream).toBe(false)
})
it('preserves partial output on truncation without returning it as a completed result', async () => {
  const baseUrl = await serve((_req, res) => { res.setHeader('Content-Type', 'text/event-stream'); res.end('data: {"choices":[{"delta":{"content":"需要保留的半截正文"}}]}\n\ndata: {"choices":[{"finish_reason":"length","delta":{}}]}\n\n') })
  let error: any
  try { await callModel({ ...settings, baseUrl }, 'key', '请求', new AbortController().signal) } catch (e) { error = e }
  expect(error.partialText).toBe('需要保留的半截正文')
})
it('reads output limits from provider metadata without confusing them with context size', async () => {
  const baseUrl = await serve((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"data":[{"id":"large-context","context_length":1000000},{"id":"known-output","maxOutputTokens":128000}]}') })
  const models = await listModelCapabilities({ ...settings, baseUrl }, 'key')
  expect(models[0].contextWindow).toBe(1000000)
  expect(models[0].maxOutputTokens).toBeUndefined()
  expect(models[1].maxOutputTokens).toBe(128000)
})
it.each(['chat', 'responses', 'sse'] as const)('preserves text carried in the same incomplete %s response', async protocol => {
  const baseUrl = await serve((_req, res) => {
    const body = protocol === 'responses' ? { status: 'incomplete', output: [{ content: [{ type: 'output_text', text: '需保留的正文' }] }] } : { choices: [{ finish_reason: 'length', ...(protocol === 'sse' ? { delta: { content: '需保留的正文' } } : { message: { content: '需保留的正文' } }) }] }
    res.setHeader('Content-Type', protocol === 'sse' ? 'text/event-stream' : 'application/json'); res.end(protocol === 'sse' ? `data: ${JSON.stringify(body)}\n\n` : JSON.stringify(body))
  })
  let error: any
  try { await callModel({ ...settings, baseUrl, protocol: protocol === 'responses' ? 'responses' : 'chat' }, 'key', '请求', new AbortController().signal) } catch (e) { error = e }
  expect(error.partialText).toBe('需保留的正文')
})
it.each(['chat', 'responses'] as const)('sends the configured64000 budget over %s and returns provider output and usage', async protocol => {
  let received: any
  const baseUrl = await serve(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk
    received = JSON.parse(body)
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(protocol === 'chat' ? { choices: [{ message: { content: '一种调度方法。' } }], usage: { prompt_tokens: 14, completion_tokens: 9 } } : { status: 'completed', output: [{ content: [{ type: 'output_text', text: '一种调度方法。' }] }], usage: { input_tokens: 14, output_tokens: 9 } }))
  })
  const result = await callModel({ ...settings, baseUrl, protocol, maxTokens: 64000 }, 'test-key', '写作请求', new AbortController().signal)
  expect(protocol === 'chat' ? received.messages[1].content : received.input).toBe('写作请求')
  expect(protocol === 'chat' ? received.max_completion_tokens : received.max_output_tokens).toBe(64000)
  expect(result.text).toBe('一种调度方法。')
  expect(result.inputTokens).toBe(14)
})
it('handles split SSE events including Chinese output', async () => {
  const baseUrl = await serve((_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.write('data: {"choices":[{"delta":{"content":"技术"}}]}\n')
    res.write('\ndata: {"choices":[{"delta":{"content":"方案"}}]}\r\n\r\n')
    res.end('data: [DONE]\n\n')
  })
  const chunks: string[] = []
  const result = await callModel({ ...settings, baseUrl }, 'key', '请求', new AbortController().signal, t => chunks.push(t))
  expect(result.text).toBe('技术方案')
  expect(chunks.join('')).toBe('技术方案')
})
it('reports provider rejection without leaking the saved API key', async () => {
  const baseUrl = await serve((_req, res) => { res.writeHead(401); res.end('{"error":{"message":"bad key test-secret"}}') })
  await expect(callModel({ ...settings, baseUrl }, 'test-secret', '请求', new AbortController().signal)).rejects.toThrow(/401/)
  await expect(callModel({ ...settings, baseUrl }, 'test-secret', '请求', new AbortController().signal)).rejects.not.toThrow(/test-secret/)
})
it('cancels an in-flight request', async () => {
  const baseUrl = await serve(() => {})
  const controller = new AbortController()
  const pending = callModel({ ...settings, baseUrl }, 'key', '请求', controller.signal)
  setTimeout(() => controller.abort(), 30)
  await expect(pending).rejects.toThrow(/取消/)
})
it('rejects a partial stream that closes without a completion marker', async () => {
  const baseUrl = await serve((_req, res) => { res.setHeader('Content-Type', 'text/event-stream'); res.end('data: {"choices":[{"delta":{"content":"半截权利要求"}}]}\n\n') })
  await expect(callModel({ ...settings, baseUrl }, 'key', '请求', new AbortController().signal)).rejects.toThrow(/不完整/)
})
it('collects citation URLs from Responses web search without marking them verified', async () => {
  const baseUrl = await serve((_req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ output: [{ type: 'message', content: [{ type: 'output_text', text: '文献线索', annotations: [{ type: 'url_citation', url: 'https://patents.google.com/patent/CN123A', title: '候选文献' }] }] }] }))
  })
  const result = await callModel({ ...settings, baseUrl, protocol: 'responses' }, 'key', '请求', new AbortController().signal, undefined, true)
  expect(result.citations[0].url).toBe('https://patents.google.com/patent/CN123A')
})
it.each(['chat', 'responses'] as const)('reports the actual budget when %s exhausts output on reasoning before visible text', async protocol => {
  const baseUrl = await serve((_req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(protocol === 'chat'
      ? { choices: [{ finish_reason: 'length', message: { content: '' } }], usage: { completion_tokens: 8192, completion_tokens_details: { reasoning_tokens: 8192 } } }
      : { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'reasoning', summary: [] }], usage: { output_tokens: 8192, output_tokens_details: { reasoning_tokens: 8192 } } }))
  })
  await expect(callModel({ ...settings, baseUrl, protocol, maxTokens: 8192 }, 'key', '请求', new AbortController().signal)).rejects.toThrow(/8192.*推理/)
})
it('includes the actual output budget in an empty response error without treating it as success', async () => {
  const baseUrl = await serve((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"choices":[{"finish_reason":"stop","message":{"content":""}}]}') })
  await expect(callModel({ ...settings, baseUrl, maxTokens: 64000 }, 'key', '请求', new AbortController().signal)).rejects.toThrow(/64000/)
})
