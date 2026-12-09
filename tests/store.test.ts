import { afterEach, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
