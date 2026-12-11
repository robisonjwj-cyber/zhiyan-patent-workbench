import { mkdir, readFile, readdir, writeFile, rename, copyFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Project, ProjectSummary } from '../shared/types'
import { figureSpecSchema } from '../shared/figure-types'

const short = z.string().max(3000)
const text = z.string().max(500000)
const draft = z.enum(['claims', 'specification', 'abstract'])
const role = z.enum(['own', 'reference', 'draft', 'unknown'])
const task = z.enum(['facts', 'claims', 'specification', 'abstract', 'research', 'titles', 'automatic', 'review'])
const titleCandidate = z.object({ title: z.string().max(160), rationale: short })
const job = z.object({ id: short, projectId: short, task, status: z.enum(['running', 'completed', 'failed', 'cancelled', 'paused', 'awaiting_input']), stage: short, progress: z.number(), message: short, startedAt: short, updatedAt: short, error: text.optional(), exportPath: short.optional() })
export const projectSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/), name: z.string().trim().min(1).max(160), brief: text,
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), isDemo: z.boolean().optional(),
  documents: z.array(z.object({ id: short, name: short, text, hash: short, importedAt: short, included: z.boolean().optional(), role: role.optional(), clarificationId: short.optional(), pages: z.array(z.object({ page: z.number().int().positive(), text })).optional() })).max(100),
  facts: z.array(z.object({ id: short, text: short, sourceId: short, quote: text, confirmed: z.boolean(), verification: z.enum(['matched', 'unmatched', 'manual']).optional(), segmentId: short.optional(), sourceRole: role.optional(), page: z.number().optional(), issue: short.optional() })).max(2000),
  references: z.array(z.object({ id: short, title: short, publication: short, url: short, text, verified: z.boolean() })).max(100),
  figures: z.array(z.object({ id: short, title: short, png: z.string().max(12000000).regex(/^data:image\/(png|jpeg);base64,/), svg: z.string().max(2000000).optional(), hash: short, width: z.number().positive().max(20000), height: z.number().positive().max(20000), abstractFigure: z.boolean(), spec: figureSpecSchema.optional() })).max(30),
  drafts: z.object({ claims: text, specification: text, abstract: text }), draftContexts: z.object({ claims: short.optional(), specification: short.optional(), abstract: short.optional() }),
  history: z.array(z.object({ id: short, kind: draft, text, createdAt: short, reason: short, contextHash: short })).max(100),
  runs: z.array(z.object({ id: short, task, model: short, createdAt: short, inputTokens: z.number(), outputTokens: z.number() })).max(500),
  researchNotes: text,
  qualityReport: text.optional(),
  sourceAudit:z.object({fingerprint:short,findings:z.array(z.object({kind:draft,statement:short,sourceFactIds:z.array(short).max(200),reason:short,questionId:short.optional()})).max(50)}).optional(),
  title: z.string().max(160).optional(), titleCandidates: z.array(titleCandidate).max(3).optional(),
  titleHistory: z.array(z.object({ id: short, candidates: z.array(titleCandidate).max(3), instructions: text, createdAt: short })).max(30).optional(),
  innovation: z.object({ technicalField: short, problem: short, solution: text, contribution: text, effects: z.array(short), steps: z.array(short), missingInfo: z.array(short), sourceIds: z.array(short), documentRoles: z.array(z.object({ sourceId: short, role })).optional() }).optional(),
  extractionIssues: z.array(z.object({ id: short, text, quote: text, sourceId: short, segmentId: short.optional(), reason: short, createdAt: short })).max(2000).optional(),
  quality: z.object({ status: z.enum(['needs_clarification', 'needs_revision', 'awaiting_review', 'human_confirmed']), fingerprint: short, checkedAt: short, issues: z.array(z.object({ code: short, level: z.enum(['error', 'warning', 'info']), title: short, detail: text, kind: draft.optional(), location: short.optional() })).max(1000), humanConfirmedAt: short.optional() }).optional(),
  clarifications: z.object({ sourceHash: short, questions: z.array(z.object({ id: short, question: short, sourceFactIds: z.array(short).max(200), answer: short.optional(), answeredAt: short.optional(), origin: z.enum(['user', 'mcp']).optional() })).max(50) }).optional(),
  clarificationHistory: z.array(z.object({ sourceHash: short, questions: z.array(z.object({ id: short, question: short, sourceFactIds: z.array(short).max(200), answer: short.optional(), answeredAt: short.optional(), origin: z.enum(['user', 'mcp']).optional() })).max(50) })).max(20).optional(),
  rejectedOutputs: z.array(z.object({ id: short, stage: short, text, reason: short, createdAt: short })).max(20).optional(),
  reviewIssues: z.object({ fingerprint: short, issues: z.array(z.object({ code: short, level: z.enum(['error', 'warning', 'info']), title: short, detail: text, kind: draft.optional(), location: short.optional() })).max(100) }).optional(),
  draftMode: z.enum(['reviewed', 'automatic']).optional(),
  workflow: z.object({ job, completedSteps: z.array(short), sourceHash: short, resumeHash: short.optional(), logs: z.array(z.object({ at: short, stage: short, message: short })).max(2000), report: text.optional(), sections: z.record(z.string(), text).optional(), pendingOutput: z.object({ stage: short, text, reason: short }).optional(), searchRequested: z.boolean().optional(), instructions: text.optional() }).optional()
})
export function validateProject(value: unknown): Project {
  const result = projectSchema.safeParse(value)
  if (!result.success) throw new Error('项目数据格式无效：' + result.error.issues[0]?.message)
  if (Buffer.byteLength(JSON.stringify(result.data, null, 2), 'utf8') > 40 * 1024 * 1024) throw new Error('项目总量超过40 MB，请精简资料或附图后保存，以保证备份可以恢复')
  return result.data
}
export class ProjectStore {
  private queue: Promise<unknown> = Promise.resolve()
  private archived = new Set<string>()
  constructor(readonly root: string) {}
  private path(id: string) { if (!/^[a-zA-Z0-9-]{8,64}$/.test(id)) throw new Error('项目 ID 无效'); return join(this.root, id + '.json') }
  async save(value: Project): Promise<Project> {
    const p = validateProject(value); p.updatedAt = new Date().toISOString()
    const file = this.path(p.id)
    const operation = this.queue.catch(() => {}).then(async () => {
      if (this.archived.has(p.id)) throw new Error('项目已删除，不能用旧编辑重新创建；需要恢复时请导入回收站中的项目文件')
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
  async archive(id: string, trashRoot: string): Promise<string> {
    const file = this.path(id)
    const operation = this.queue.catch(() => {}).then(async () => {
      if (!(await stat(file)).isFile()) throw new Error('项目文件不存在')
      const destination = join(trashRoot, id + '-' + crypto.randomUUID())
      await mkdir(destination, { recursive: true })
      let backupMoved = false
      try {
        try { await rename(file + '.bak', join(destination, id + '.json.bak')); backupMoved = true }
        catch (e: any) { if (e.code !== 'ENOENT') throw e }
        await rename(file, join(destination, id + '.json'))
      } catch (error) {
        if (backupMoved) await rename(join(destination, id + '.json.bak'), file + '.bak')
        throw error
      }
      this.archived.add(id)
      return destination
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
