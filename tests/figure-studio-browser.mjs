import { _electron as electron } from 'playwright'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const profile = await mkdtemp(join(tmpdir(), 'patent-figure-ui-'))
const output = resolve('outputs/figure-studio-smoke'); await mkdir(output, { recursive: true })
const html = (await readFile('src/renderer/index.html', 'utf8')).replace('/src/main.tsx', '/tests/figure-studio-harness.ts')
let engine
const server = await createServer({ configFile: false, define: { global: 'globalThis' }, cacheDir: join(profile, 'vite-cache'), plugins: [react(), { name: 'figure-ui-fixture', configureServer(server) {
  server.middlewares.use(async (req, res, next) => {
    if (req.url === '/__figure_test__/') { res.setHeader('Content-Type', 'text/html'); res.end(await server.transformIndexHtml(req.url, html)); return }
    if (req.url === '/__figure_test__/render' || req.url === '/__figure_test__/layout') {
      try {
        let body = ''; for await (const chunk of req) body += chunk
        const value = JSON.parse(body)
        const result = req.url.endsWith('/render') ? await engine.renderFigure(value) : await engine.layoutFigure(value)
        res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result))
      } catch (error) { res.statusCode = 400; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: error.message })) }
      return
    }
    next()
  })
} }], resolve: { alias: { events: resolve('node_modules/events/events.js'), paper: resolve('node_modules/paper/dist/paper-core.js') } }, server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, optimizeDeps: { include: ['react', 'react/jsx-runtime', 'react-dom/client', '@xyflow/react', 'zod', 'plotly.js-basic-dist-min', 'ketcher-react', 'ketcher-standalone', 'events'] } })
await server.listen()
engine = await server.ssrLoadModule('/src/main/figure-renderer.ts')
const url = `http://127.0.0.1:${server.httpServer.address().port}/__figure_test__/`
const main = join(profile, 'main.cjs')
await writeFile(main, `const {app,BrowserWindow}=require('electron'); app.setPath('userData',${JSON.stringify(join(profile, 'data'))}); app.whenReady().then(()=>{const win=new BrowserWindow({width:1120,height:760,show:false,webPreferences:{contextIsolation:true,sandbox:true,backgroundThrottling:false}});win.loadURL(${JSON.stringify(url)});});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app, page
const errors = [], external = [], checks = []
async function shot(name) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const data = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  await writeFile(join(output, name), Buffer.from(data, 'base64'))
}
try {
  app = await electron.launch({ executablePath: require('electron'), args: [main], env })
  page = await app.firstWindow()
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => { if (!request.url().startsWith(url.slice(0, url.indexOf('/__figure'))) && !/^(?:data:|blob:)/.test(request.url())) external.push(request.url()) })
  const studio = page.getByRole('dialog', { name: '附图编辑器', exact: true })
  await studio.waitFor()
  await page.getByRole('button', { name: '＋节点', exact: true }).click()
  await page.getByRole('textbox', { name: '节点文字', exact: true }).fill('采集反馈信号')
  await page.getByRole('combobox', { name: '节点形状', exact: true }).selectOption('decision')
  await page.getByRole('button', { name: '自动布局', exact: true }).click()
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(button => button.textContent === '保存附图' && !button.disabled))
  await page.waitForTimeout(350) // let the canvas fit-view animation finish before dragging
  const start = await page.locator('.react-flow__node .react-flow__handle.source').first().boundingBox()
  const end = await page.locator('.react-flow__node .react-flow__handle.target').nth(1).boundingBox()
  assert(start && end)
  await page.locator('.react-flow__node .react-flow__handle.source').first().click()
  await page.locator('.react-flow__node .react-flow__handle.target').nth(1).click()
  await page.locator('.react-flow__edge').first().waitFor({ timeout: 3000 })
  const nodeBox = await page.locator('.react-flow__node').first().boundingBox(); assert(nodeBox)
  await page.mouse.move(nodeBox.x + nodeBox.width / 2, nodeBox.y + nodeBox.height / 2); await page.mouse.down(); await page.mouse.move(nodeBox.x + nodeBox.width / 2 + 25, nodeBox.y + nodeBox.height / 2 + 20, { steps: 8 }); await page.mouse.up()
  await shot('flow.png')
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.waitForFunction(() => !!window.__figureSaved)
  const flow = await page.evaluate(() => window.__figureSaved)
  assert.equal(flow.spec.kind, 'flow'); assert.equal(flow.spec.nodes.length, 2); assert.equal(flow.spec.nodes[1].shape, 'decision'); assert.equal(flow.spec.edges.length, 1); assert(Number.isFinite(flow.spec.nodes[0].position.x)); assert(flow.svg.includes('采集反馈信号')); checks.push('flow custom label/shape/autolayout/drag/connect/save')
  const flowId = flow.id; flow.abstractFigure = false
  await page.evaluate(figure => window.__openFigure(figure), flow)
  await page.getByRole('textbox', { name: '附图名称' }).fill('已编辑的流程图')
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.waitForFunction(() => !!window.__figureSaved)
  const edited = await page.evaluate(() => window.__figureSaved)
  assert.equal(edited.id, flowId); assert.equal(edited.abstractFigure, false); checks.push('edit identity/abstract preservation')
  await page.evaluate(() => window.__openFigure())
  await page.getByRole('button', { name: '装置图', exact: true }).click()
  await page.locator('.react-flow__node').first().click()
  await page.getByRole('textbox', { name: '节点文字', exact: true }).fill('反应器101')
  await shot('apparatus.png')
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.waitForFunction(() => !!window.__figureSaved)
  const apparatus = await page.evaluate(() => window.__figureSaved)
  assert.equal(apparatus.spec.kind, 'apparatus'); assert(apparatus.svg.includes('反应器101')); checks.push('apparatus component/save')
  await page.evaluate(() => window.__openFigure())
  await page.getByRole('button', { name: '数据曲线', exact: true }).click()
  await assert.rejects(() => page.getByRole('button', { name: '保存附图', exact: true }).click({ timeout: 500 }))
  await page.getByRole('textbox', { name: 'CSV数据', exact: true }).fill('时间,电流\n0,1.25\n0.001,3.5\n2,-4')
  await page.getByRole('button', { name: '导入全部序列', exact: true }).click()
  await page.getByRole('textbox', { name: 'Y轴名称', exact: true }).fill('电流 / A')
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.waitForFunction(() => !!window.__figureSaved)
  const chart = await page.evaluate(() => window.__figureSaved)
  assert.equal(chart.spec.kind, 'chart'); assert.deepEqual(chart.spec.series[0].points, [{ x: 0, y: 1.25 }, { x: 0.001, y: 3.5 }, { x: 2, y: -4 }]); assert(chart.svg.includes('main-svg')); assert(chart.png.startsWith('data:image/png;base64,')); checks.push('chart finite data/Plotly SVG and PNG export')
  await page.evaluate(figure => window.__openFigure(figure), chart)
  await shot('chart.png')
  await page.getByRole('textbox', { name: '曲线成对数值', exact: true }).fill('0,9\n1,10')
  assert(await page.getByRole('button', { name: '保存附图', exact: true }).isDisabled())
  await page.getByRole('button', { name: '应用当前序列数值', exact: true }).click()
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.waitForFunction(() => !!window.__figureSaved)
  assert.deepEqual((await page.evaluate(() => window.__figureSaved)).spec.series[0].points, [{ x: 0, y: 9 }, { x: 1, y: 10 }]); checks.push('unapplied chart edits cannot silently save old measurements')
  await page.evaluate(() => window.__openFigure())
  await page.getByRole('button', { name: '化学结构', exact: true }).click()
  await page.getByRole('textbox', { name: '化学结构文本', exact: true }).fill('CCO')
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.waitForFunction(() => !!window.__figureSaved)
  const chemical = await page.evaluate(() => window.__figureSaved)
  assert.equal(chemical.spec.smiles, 'CCO'); assert(chemical.svg.includes('bond-')); checks.push('chemical real RDKit/save')
  await page.evaluate(figure => window.__openFigure(figure), chemical)
  await shot('chemical.png')
  await page.getByRole('button', { name: '打开结构绘图器', exact: true }).click()
  await page.getByRole('button', { name: '采用结构', exact: true }).waitFor({ timeout: 60000 })
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(button => button.textContent === '采用结构' && !button.disabled), null, { timeout: 60000 })
  await shot('ketcher.png')
  await page.getByRole('button', { name: '采用结构', exact: true }).click()
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.waitForFunction(() => !!window.__figureSaved)
  assert((await page.evaluate(() => window.__figureSaved)).spec.molblock.includes('M  END')); checks.push('Ketcher local standalone/WASM adoption')
  const legacy = { ...flow }; delete legacy.spec
  await page.evaluate(figure => window.__openFigure(figure), legacy)
  await page.getByText('此图为原始导入图片', { exact: false }).waitFor()
  assert.equal(await page.getByRole('button', { name: '保存附图', exact: true }).count(), 0); checks.push('legacy original retained without source reconstruction')
  assert.deepEqual(errors, []); assert.deepEqual(external, [])
  await writeFile(join(output, 'result.json'), JSON.stringify({ checks, errors, external }, null, 2))
  console.log(JSON.stringify({ checks, errors, external }, null, 2))
} catch (error) {
  await shot('failure.png').catch(() => {})
  await writeFile(join(output, 'failure.json'), JSON.stringify({ checks, errors, external, message: error.message, text: await page?.locator('body').innerText().catch(() => '') }, null, 2))
  throw error
} finally { await app?.close(); await server.close() }
