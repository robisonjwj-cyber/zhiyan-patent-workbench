import { readFile, mkdir, writeFile, rename } from 'node:fs/promises'
import { dirname } from 'node:path'
import { safeStorage } from 'electron'
import { z } from 'zod'
import type { ApiSettings, SettingsInput } from '../shared/types'
import { endpointFor } from './model'
const defaults: ApiSettings = { baseUrl: 'https://api.openai.com/v1', model: '', protocol: 'responses', maxTokens: 8192, hasKey: false }
const settingsSchema = z.object({ baseUrl: z.string().max(2000), model: z.string().max(200), protocol: z.enum(['chat', 'responses']), maxTokens: z.number().int().min(512).max(64000), tokenParameter: z.enum(['max_tokens', 'max_completion_tokens']).optional(), streaming: z.boolean().optional(), encryptedKey: z.string().optional() })
export class SettingsStore {
  constructor(private file: string) {}
  private async read() {
    try { return settingsSchema.parse(JSON.parse(await readFile(this.file, 'utf8'))) }
    catch (e: any) { if (e.code === 'ENOENT') return { ...defaults, encryptedKey: undefined }; throw new Error('模型配置文件无法读取，请检查本地数据目录中的 settings.json') }
  }
  async get(): Promise<ApiSettings> { const s = await this.read(); return { baseUrl: s.baseUrl, model: s.model, protocol: s.protocol, maxTokens: s.maxTokens, hasKey: !!s.encryptedKey, tokenParameter: 'tokenParameter' in s ? s.tokenParameter : undefined, streaming: 'streaming' in s ? s.streaming : undefined } }
  async key(): Promise<string> {
    const s = await this.read()
    if (!s.encryptedKey) return ''
    try { return (await safeStorage.decryptStringAsync(Buffer.from(s.encryptedKey, 'base64'))).result }
    catch { throw new Error('无法解密 API Key，请在当前 Windows 用户下重新保存密钥') }
  }
  async save(input: SettingsInput) {
    endpointFor(input.baseUrl, input.protocol)
    const prev = await this.read()
    let encryptedKey = input.clearKey ? undefined : prev.encryptedKey
    if (input.apiKey?.trim()) {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('系统安全存储不可用，无法持久保存密钥')
      encryptedKey = (await safeStorage.encryptStringAsync(input.apiKey.trim())).toString('base64')
    }
    const data = settingsSchema.parse({ ...input, baseUrl: input.baseUrl.trim(), model: input.model.trim(), encryptedKey })
    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(this.file + '.tmp', JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
    await rename(this.file + '.tmp', this.file)
    return this.get()
  }
}
