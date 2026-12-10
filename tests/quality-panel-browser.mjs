// Isolated renderer test: temporary Electron profile, no real projects or API calls.
import { _electron as electron } from 'playwright'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const profile = await mkdtemp(join(tmpdir(), 'patent-quality-ui-'))
const fixture = { id: 'fixture', name: '隔离质量测试', brief: '传感器采集压力', documents: [], facts: [{ id: 'f1', text: '传感器采集压力', sourceId: 'brief', quote: '传感器采集压力', verification: 'matched', confirmed: true }], references: [], figures: [], drafts: { claims: '测试权利要求', specification: '测试说明书', abstract: '测试摘要' }, draftContexts: {}, history: [], runs: [], researchNotes: '', createdAt: '', updatedAt: '', clarifications: { sourceHash: 'original-source', questions: [{ id: 'q1', question: '采样频率是多少？', sourceFactIds: ['f1'] }, { id: 'q2', question: '如何滤波？', sourceFactIds: [] }] } }
const harness = `import {createElement,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {QualityPanel} from '/src/renderer/src/quality-panel.tsx';
import '/src/renderer/src/style.css';
function Harness(){ const [project,setProject]=useState(${JSON.stringify(fixture)}); const [busy,setBusy]=useState(false); const [version,setVersion]=useState(0);
window.__setProject=setProject; window.__busy=setBusy; window.__rerender=()=>setVersion(v=>v+1); window.__project=project;
return createElement(QualityPanel,{project,busy,onNavigate:kind=>window.__navigation=kind||'facts',onAnswer:async(answers,sourceHash)=>{window.__answers={answers,sourceHash};if(window.__reject)throw Error('模拟提交失败，输入保留');setProject(p=>({...p,clarifications:undefined}));},onConfirm:async fingerprint=>{window.__confirmed=fingerprint;}})}
window.__assessment={status:'needs_clarification',fingerprint:'first',checkedAt:'',issues:[]};createRoot(document.getElementById('root')).render(createElement(Harness));`
const server = await createServer({ configFile: false, cacheDir: join(profile, 'vite-cache'), plugins: [{ name: 'quality-fixture', enforce: 'pre', resolveId(id, importer) { if (id === '/__quality__/harness.tsx') return '\0quality-harness'; if (id === '../../core/quality' && importer?.endsWith('/quality-panel.tsx')) return '\0quality-fixture' }, load(id) { if (id === '\0quality-harness') return harness; if (id === '\0quality-fixture') return 'export function assessQuality(){return window.__assessment}' }, configureServer(server) { server.middlewares.use(async (req, res, next) => {
  if (req.url === '/__quality__/') { res.setHeader('Content-Type', 'text/html'); res.end(await server.transformIndexHtml(req.url, '<html><body><div id="root"></div><script type="module" src="/__quality__/harness.tsx"></script></body></html>')); return }
  next()
}) } }, react()], server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, optimizeDeps: { include: ['react', 'react/jsx-runtime', 'react-dom/client', 'lucide-react'] } })
await server.listen()
const url = `http://127.0.0.1:${server.httpServer.address().port}/__quality__/`
const main = join(profile, 'main.cjs')
await writeFile(main, `const {app,BrowserWindow}=require('electron'); app.setPath('userData',${JSON.stringify(join(profile, 'data'))}); app.whenReady().then(()=>{new BrowserWindow({width:1100,height:900,show:false,webPreferences:{contextIsolation:true,sandbox:true}}).loadURL(${JSON.stringify(url)});});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [main], env })
  const page = await app.firstWindow()
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.getByRole('heading', { name: '内容质量与人工复核' }).waitFor()
  const submit = page.getByRole('button', { name: '提交补充并继续', exact: true })
  assert(await submit.isDisabled())
  await page.getByRole('textbox', { name: '问题 1 的补充回答' }).fill('100Hz')
  assert(await submit.isDisabled())
  await page.getByRole('textbox', { name: '问题 2 的补充回答' }).fill('滑动平均')
  await page.evaluate(() => window.__reject = true)
  await submit.click()
  await page.getByRole('alert').filter({ hasText: '模拟提交失败' }).waitFor()
  assert.equal(await page.getByRole('textbox', { name: '问题 1 的补充回答' }).inputValue(), '100Hz')
  assert.equal((await page.evaluate(() => window.__answers)).sourceHash, 'original-source')
  await page.evaluate(() => window.__setProject(p => ({ ...p, brief: '已修改的技术材料' })))
  await page.getByRole('alert').filter({ hasText: '材料或澄清问题已变化' }).waitFor()
  assert(await submit.isDisabled())
  assert.equal(await page.getByRole('textbox', { name: '问题 1 的补充回答' }).inputValue(), '100Hz')
  await page.getByRole('button', { name: '加载当前问题（清空本地答案）' }).click()
  assert.equal(await page.getByRole('textbox', { name: '问题 1 的补充回答' }).inputValue(), '')
  await page.evaluate(fixture => { window.__assessment = { status: 'awaiting_review', fingerprint: 'review-1', checkedAt: '', issues: [] }; window.__setProject({ ...fixture, id: 'review-project', clarifications: undefined }) }, fixture)
  const confirm = page.getByRole('button', { name: '确认已核对当前稿件', exact: true })
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent === '确认已核对当前稿件' && !b.disabled))
  await confirm.click()
  const record = page.getByRole('button', { name: '记录当前版本确认' })
  assert(await record.isDisabled())
  await page.getByRole('checkbox', { name: '我已核对当前稿件' }).check()
  await page.evaluate(() => { window.__assessment = { ...window.__assessment, fingerprint: 'review-2' }; window.__setProject(p => ({ ...p, title: '新标题' })) })
  await page.getByRole('alert').filter({ hasText: '稿件已变化' }).waitFor()
  assert(await record.isDisabled())
  await page.getByRole('button', { name: '返回核对' }).click()
  await confirm.click()
  await page.getByRole('checkbox', { name: '我已核对当前稿件' }).check()
  await record.click()
  await page.waitForFunction(() => window.__confirmed === 'review-2')
  await page.evaluate(fixture => { window.__assessment = { status: 'needs_revision', fingerprint: 'review-3', checkedAt: '', issues: [{ code: 'missing', level: 'error', title: '说明书缺少章节', detail: '缺少技术领域', kind: 'specification', location: '技术领域' }] }; window.__setProject({ ...fixture, id: 'third-project', clarifications: undefined }) }, fixture)
  await page.getByRole('button', { name: '查看说明书 · 技术领域' }).click()
  assert.equal(await page.evaluate(() => window.__navigation), 'specification')
  assert(await confirm.isDisabled())
  assert.deepEqual(errors, [])
  console.log('PASS quality UI: complete answers, failed submit retention, stale source refusal, reset, hash-bound explicit confirmation, issue navigation')
} finally { await app?.close(); await server.close() }
