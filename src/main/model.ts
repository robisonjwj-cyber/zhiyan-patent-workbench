import type { ApiSettings, ModelResult, ModelCapability } from '../shared/types'
import { SYSTEM_PROMPT } from '../core/prompts'

export function endpointFor(base: string, protocol: ApiSettings['protocol']) {
  let url: URL
  try { url = new URL(base.trim()) } catch { throw new Error('API 地址无效，请填写完整的 http 或 https 地址') }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('API 地址必须是无用户名、密码和查询参数的 http/https 地址')
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|responses)$/, '')
  url.pathname = path + (protocol === 'responses' ? '/responses' : '/chat/completions')
  return url.toString().replace(/\/$/, '')
}
export async function callModel(settings: ApiSettings, key: string, prompt: string, signal: AbortSignal, onText?: (text: string) => void, webSearch = false): Promise<ModelResult> {
  if (!key.trim()) throw new Error('请先在模型设置中保存 API Key')
  if (!settings.model.trim()) throw new Error('请填写模型名称')
  if (webSearch && settings.protocol !== 'responses') throw new Error('联网检索需要支持 web_search 的 Responses 接口；也可手动导入对比文献')
  const result: ModelResult = { text: '', inputTokens: 0, outputTokens: 0, citations: [] }
  let complete = false
  if (settings.modelMaxOutputTokens && settings.maxTokens > settings.modelMaxOutputTokens) throw new Error(`当前预算超过服务商声明的输出上限 ${settings.modelMaxOutputTokens}，请调整设置`)
  const timeout = AbortSignal.timeout((settings.requestTimeoutSeconds || 900) * 1000)
  const combined = AbortSignal.any([signal, timeout])
  const stream = !webSearch && settings.streaming !== false
  const body = settings.protocol === 'chat'
    ? { model: settings.model, messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: prompt }], [settings.tokenParameter || 'max_completion_tokens']: settings.maxTokens, stream, ...(stream ? { stream_options: { include_usage: true } } : {}) }
    : { model: settings.model, instructions: SYSTEM_PROMPT, input: prompt, max_output_tokens: settings.maxTokens, stream, ...(webSearch ? { tools: [{ type: 'web_search' }], tool_choice: 'required' } : {}) }
  const consume = (data: any) => {
    if (data.error || data.type === 'error' || data.type === 'response.failed') throw new Error(data.error?.message || data.response?.error?.message || '模型服务返回失败')
    const usage = data.usage || data.response?.usage
    if (usage) { result.inputTokens = usage.input_tokens ?? usage.prompt_tokens ?? result.inputTokens; result.outputTokens = usage.output_tokens ?? usage.completion_tokens ?? result.outputTokens }
    if (data.choices?.some((c: any) => c.finish_reason === 'stop') || data.type === 'response.completed') complete = true
    const delta = data.choices?.[0]?.delta?.content ?? (data.type === 'response.output_text.delta' ? data.delta : '')
    if (typeof delta === 'string') { result.text += delta; onText?.(delta) }
    const message = data.choices?.[0]?.message?.content
    if (typeof message === 'string') { result.text += message; onText?.(message) }
    const output = data.output || data.response?.output || []
    for (const item of output) for (const content of item.content || []) {
      if (data.type === 'response.completed' && result.text) break // streamed text is already collected
      if (content.type === 'output_text') { result.text += content.text || ''; onText?.(content.text || '') }
      for (const a of content.annotations || []) if (a.type === 'url_citation' && /^https?:\/\//.test(a.url)) result.citations.push({ title: a.title || a.url, url: a.url })
    }
    if (data.choices?.some((c: any) => c.finish_reason === 'length') || data.status === 'incomplete' || data.type === 'response.incomplete') throw new Error(`输出达到模型长度限制（本次请求预算 ${settings.maxTokens} Token）。${result.text.trim() ? '' : '尚未输出正文，额度可能被内部推理消耗。'}未替换原稿，请提高输出预算或缩小本次任务范围`)
  }
  try {
    const response = await fetch(endpointFor(settings.baseUrl, settings.protocol), { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: combined, redirect: 'error' })
    if (!response.ok) { const error = (await response.text()).slice(0, 1200).split(key).join('[已隐藏密钥]'); throw new Error(`API 请求失败（HTTP ${response.status}）：${error}`) }
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      if (!response.body) throw new Error('服务未返回响应内容')
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ''
      const processEvents = () => {
        let match: RegExpExecArray | null
        while ((match = /\r?\n\r?\n/.exec(buffer))) {
          const event = buffer.slice(0, match.index); buffer = buffer.slice(match.index + match[0].length)
          const data = event.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n')
          if (data === '[DONE]') complete = true
          else if (data) consume(JSON.parse(data))
        }
      }
      try { while (true) { const { value, done } = await reader.read(); if (done) break; buffer += decoder.decode(value, { stream: true }); processEvents() } buffer += decoder.decode() + '\n\n'; processEvents() }
      finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
      if (!complete) throw new Error('流式响应不完整，未替换原稿，请重试')
    } else consume(await response.json())
    if (!result.text.trim()) throw new Error(`模型未返回正文（本次请求预算 ${settings.maxTokens} Token）。请检查接口响应；推理模型可能将额度用于内部推理，可提高预算、缩小任务或按服务商支持降低推理强度`)
    return result
  } catch (e: any) {
    const message = signal.aborted ? '已取消当前请求，已完成的阶段与原稿均已保留，可继续任务' : timeout.aborted ? `请求超过${settings.requestTimeoutSeconds || 900}秒，可调整超时或继续当前阶段` : String(e?.message || e).split(key).join('[已隐藏密钥]')
    const error = new Error(message) as Error & { partialText?: string }
    if (result.text) error.partialText = result.text
    throw error
  }
}

export async function listModelCapabilities(settings: ApiSettings, key: string): Promise<ModelCapability[]> {
  if (!key) throw new Error('请先保存 API Key')
  const url = endpointFor(settings.baseUrl, 'responses').replace(/\/responses$/, '/models')
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000), redirect: 'error' })
    if (!response.ok) throw new Error(`服务商模型目录返回 HTTP ${response.status}，仍可手动配置模型`)
    const json = await response.json() as any
    const entries = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : []
    const number = (...values: any[]) => values.find(v => typeof v === 'number' && Number.isFinite(v) && v > 0)
    return entries.filter((e: any) => typeof e.id === 'string').map((e: any) => ({
      id: e.id,
      maxOutputTokens: number(e.max_output_tokens, e.maxOutputTokens, e.max_completion_tokens, e.top_provider?.max_completion_tokens, e.capabilities?.max_output_tokens),
      contextWindow: number(e.context_length, e.contextWindow, e.context_window, e.capabilities?.context_window)
    }))
  } catch (e: any) { throw new Error(String(e.message || e).split(key).join('[已隐藏密钥]')) }
}
