import { afterEach, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectStore, validateProject } from '../src/main/store'
import { createProject } from '../src/core/project'
const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(p => rm(p, { recursive: true, force: true }))) })
it('persists edits and recovers them in a fresh store instance', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zhiyan-test-')); roots.push(root)
  const first = new ProjectStore(root)
  const p = createProject('持久化案例', '原始方案')
  await first.save(p)
  p.drafts.abstract = '一种基于截止时间的任务调度方法。'
  await first.save(p)
  const restored = await new ProjectStore(root).load(p.id)
  expect(restored.drafts.abstract).toContain('截止时间')
  expect((await first.list())[0].name).toBe('持久化案例')
})
it('rejects path traversal instead of accessing other projects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zhiyan-test-')); roots.push(root)
  await expect(new ProjectStore(root).load('../settings')).rejects.toThrow(/ID/)
})
it('keeps healthy projects accessible when another project file is corrupted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zhiyan-test-')); roots.push(root)
  const store = new ProjectStore(root); const p = createProject('正常案例', '')
  await store.save(p)
  await writeFile(join(root, 'corrupted-project.json'), '{broken')
  const list = await store.list()
  expect(list.some(item => item.id === p.id)).toBe(true)
  expect(list.find(item => item.id === 'corrupted-project')?.error).toBeTruthy()
})
it('refuses oversized projects before export can create an unrestorable backup', () => {
  const p = createProject('超大案件', '')
  p.documents = Array.from({ length: 29 }, (_, i) => ({ id: `d${i}`, name: '资料', text: '中'.repeat(500000), hash: 'hash', importedAt: new Date().toISOString() }))
  expect(() => validateProject(p)).toThrow(/40 MB/)
})
it('archives the selected project and its backup while preserving other projects and files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zhiyan-delete-')); roots.push(root)
  const store = new ProjectStore(join(root, 'projects'))
  const p = createProject('待删除项目', '原始内容'); await store.save(p)
  p.brief = '最新内容'; await store.save(p)
  const keep = createProject('保留项目', ''); await store.save(keep)
  await mkdir(join(root, 'originals', p.id), { recursive: true }); await writeFile(join(root, 'originals', p.id, 'source.txt'), '原文件')
  const archive = await store.archive(p.id, join(root, 'trash'))
  expect((await store.list()).map(p => p.id)).toEqual([keep.id])
  expect(validateProject(JSON.parse(await readFile(join(archive, p.id + '.json'), 'utf8'))).brief).toBe('最新内容')
  expect(JSON.parse(await readFile(join(archive, p.id + '.json.bak'), 'utf8')).brief).toBe('原始内容')
  expect(await readFile(join(root, 'originals', p.id, 'source.txt'), 'utf8')).toBe('原文件')
  await expect(store.load(p.id)).rejects.toThrow()
})
it('prevents a queued stale save from recreating an archived project', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zhiyan-delete-')); roots.push(root)
  const store = new ProjectStore(join(root, 'projects')); const p = createProject('待删除', ''); await store.save(p)
  const archived = store.archive(p.id, join(root, 'trash')); const stale = store.save(p)
  const results = await Promise.allSettled([archived, stale])
  expect(results[0].status).toBe('fulfilled'); expect(results[1].status).toBe('rejected')
  expect(await store.list()).toHaveLength(0)
})
it('archives corrupt project records and rejects IDs outside the project directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zhiyan-delete-')); roots.push(root)
  const store = new ProjectStore(join(root, 'projects')); await store.list()
  await writeFile(join(root, 'projects', 'broken-project.json'), '{broken')
  const archive = await store.archive('broken-project', join(root, 'trash'))
  expect(await readFile(join(archive, 'broken-project.json'), 'utf8')).toBe('{broken')
  await expect(store.archive('../settings', join(root, 'trash'))).rejects.toThrow(/ID/)
  expect(await store.list()).toHaveLength(0)
})
