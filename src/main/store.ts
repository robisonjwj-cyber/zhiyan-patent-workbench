import { mkdir, readFile, readdir, writeFile, rename, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Project, ProjectSummary } from '../shared/types'

const short = z.string().max(3000)
const text = z.string().max(500000)
const draft = z.enum(['claims', 'specification', 'abstract'])
export const projectSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/), name: z.string().trim().min(1).max(160), brief: text,
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), isDemo: z.boolean().optional(),
  documents: z.array(z.object({ id: short, name: short, text, hash: short, importedAt: short, included: z.boolean().optional() })).max(100),
  facts: z.array(z.object({ id: short, text: short, sourceId: short, quote: text, confirmed: z.boolean() })).max(200),
  references: z.array(z.object({ id: short, title: short, publication: short, url: short, text, verified: z.boolean() })).max(100),
  figures: z.array(z.object({ id: short, title: short, png: z.string().max(12000000).regex(/^data:image\/(png|jpeg);base64,/), svg: z.string().max(100000).optional(), hash: short, width: z.number().positive().max(20000), height: z.number().positive().max(20000), abstractFigure: z.boolean() })).max(30),
  drafts: z.object({ claims: text, specification: text, abstract: text }), draftContexts: z.object({ claims: short.optional(), specification: short.optional(), abstract: short.optional() }),
  history: z.array(z.object({ id: short, kind: draft, text, createdAt: short, reason: short, contextHash: short })).max(100),
  runs: z.array(z.object({ id: short, task: z.enum(['facts', 'claims', 'specification', 'abstract', 'research']), model: short, createdAt: short, inputTokens: z.number(), outputTokens: z.number() })).max(500),
  researchNotes: text
})
export function validateProject(value: unknown): Project {
  const result = projectSchema.safeParse(value)
  if (!result.success) throw new Error('项目数据格式无效：' + result.error.issues[0]?.message)
  if (Buffer.byteLength(JSON.stringify(result.data, null, 2), 'utf8') > 40 * 1024 * 1024) throw new Error('项目总量超过40 MB，请精简资料或附图后保存，以保证备份可以恢复')
  return result.data
}
export class ProjectStore {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(readonly root: string) {}
  private path(id: string) { if (!/^[a-zA-Z0-9-]{8,64}$/.test(id)) throw new Error('项目 ID 无效'); return join(this.root, id + '.json') }
  async save(value: Project): Promise<Project> {
    const p = validateProject(value); p.updatedAt = new Date().toISOString()
    const file = this.path(p.id)
    const operation = this.queue.catch(() => {}).then(async () => {
      await mkdir(this.root, { recursive: true })
      const temp = file + '.' + crypto.randomUUID() + '.tmp'
      await writeFile(temp, JSON.stringify(p, null, 2), 'utf8')
      try { await copyFile(file, file + '.bak') } catch (e: any) { if (e.code !== 'ENOENT') throw e }
      await rename(temp, file)
      return p
    })
    this.queue = operation
    return operation
  }
  async load(id: string): Promise<Project> {
    const file = this.path(id)
    await this.queue.catch(() => {})
    try { return validateProject(JSON.parse(await readFile(file, 'utf8'))) }
    catch { throw new Error('无法读取项目；请在本地数据目录检查该项目 JSON 及 .bak 备份') }
  }
  async list(): Promise<ProjectSummary[]> {
    await mkdir(this.root, { recursive: true })
    const files = (await readdir(this.root)).filter(n => n.endsWith('.json'))
    const items: ProjectSummary[] = await Promise.all(files.map(async n => {
      try {
        const p = await this.load(n.slice(0, -5))
        return { id: p.id, name: p.name, updatedAt: p.updatedAt, documents: p.documents.length, confirmedFacts: p.facts.filter(f => f.confirmed).length, drafted: Object.values(p.drafts).filter(Boolean).length, isDemo: p.isDemo }
      } catch (e: any) { return { id: n.slice(0, -5), name: `无法读取：${n}`, updatedAt: '', documents: 0, confirmedFacts: 0, drafted: 0, error: e.message } }
    }))
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }
}
