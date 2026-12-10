import { createServer } from 'vite'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { createHash } from 'node:crypto'
const root = resolve('outputs/codex-mcp-fullflow-041')
const p = JSON.parse(await readFile(join(root, '项目备份.json'), 'utf8'))
const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' })
try {
  const { validateStageOutput, assessQuality } = await server.ssrLoadModule('/src/core/quality.ts')
  const stages = Object.fromEntries(['claims', 'specification', 'abstract'].map(kind => [kind, validateStageOutput(kind, p.drafts[kind], p)]))
  assert(Object.values(stages).every(issues => !issues.some(i => i.level === 'error')), 'Saved document has stage-boundary errors')
  const quality = assessQuality(p)
  assert.equal(quality.fingerprint, p.quality.fingerprint)
  assert.equal(quality.status, p.quality.status)
  assert.notEqual(quality.status, 'human_confirmed')
  const zip = await JSZip.loadAsync(await readFile(join(root, 'MCP生成-专利初稿.docx')))
  const xml = await zip.file('word/document.xml').async('string')
  for (const text of Object.values(p.drafts)) {
    const sample = text.split('\n').find(line => line.trim() && !line.startsWith('#')).replace(/\*\*(.*?)\*\*/g, '$1')
    assert(xml.includes(sample.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')), 'Word differs from actual saved draft')
  }
  const media=Object.keys(zip.files).filter(name=>/^word\/media\//.test(name)&&!zip.files[name].dir)
  assert(p.figures.length>0 && media.length>=p.figures.length,'Word is missing actual figures')
  const hash=data=>createHash('sha256').update(data).digest('hex')
  const hashes=new Set(await Promise.all(media.map(async name=>hash(await zip.file(name).async('nodebuffer')))))
  assert(p.figures.every(f=>hashes.has(hash(Buffer.from(f.png.split(',')[1],'base64')))),'Word contains stale figure pixels')
  const before=JSON.parse(await readFile(join(root,'修图前-项目备份.json'),'utf8'))
  assert.equal(p.drafts.claims,before.drafts.claims)
  assert.deepEqual(p.figures.map(f=>f.id),before.figures.map(f=>f.id))
  const labels = { needs_revision: '内容待修正', awaiting_review: '待人工审核', needs_clarification: '等待关键技术澄清' }
  assert(xml.includes(labels[quality.status]))
  const result = { ok: true, stages, quality, wordContainsActualDrafts: true, wordContentStatusAccurate: true, actualWordImages:media.length,wordImagePixelsMatch:true,frozenClaimsUnchanged:true,figureIdsPreserved:true, figures: p.figures.length, abstractCharacters: p.drafts.abstract.replace(/\s/g, '').length, nativePaginationRendered: false, limitation: '本机无已注册Word/LibreOffice渲染器；检查Word内部结构及实际正文，未进行原生分页渲染。' }
  await writeFile(join(root, '正文与Word核验.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify({ok:result.ok,quality:quality.status,stageErrors:0,wordContainsActualDrafts:result.wordContainsActualDrafts,wordContentStatusAccurate:result.wordContentStatusAccurate,nativePaginationRendered:false}))
} finally { await server.close() }
