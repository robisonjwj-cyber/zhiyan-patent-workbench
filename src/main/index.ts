import { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeImage } from 'electron'
import { join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile, writeFile, mkdir, copyFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { ProjectStore, validateProject } from './store'
import { SettingsStore } from './settings'
import { createProject, uid, parseFacts, recordDraft } from '../core/project'
import { buildPrompt } from '../core/prompts'
import { callModel } from './model'
import { extractDocument } from './documents'
import { buildDocx } from './export'
import type { Project, TaskKind, SettingsInput, DraftKind } from '../shared/types'

const directory = fileURLToPath(new URL('.', import.meta.url))
if (process.env.ZHIYAN_DATA_DIR) app.setPath('userData', process.env.ZHIYAN_DATA_DIR)
let window: BrowserWindow
let active: AbortController | undefined
let store: ProjectStore
let settings: SettingsStore
const idle = () => { if (active) throw new Error('任务正在进行，请等待完成或先取消') }
const safeName = (name: string) => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100)
function register(name: string, handler: (...args: any[]) => any) {
  ipcMain.handle(name, async (event, ...args) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('调用来源无效')
    return handler(...args)
  })
}
function demoProject() {
  const p = createProject('一种基于截止时间的任务调度方法', '演示案例：任务具有截止时间与预估处理时长。系统计算剩余裕量，根据裕量排列任务队列，并在任务完成后更新队列。此案例仅用于体验软件，未检索其新颖性，未提供实验效果。')
  p.isDemo = true
  p.facts = ['任务记录包含截止时间和预估处理时长。', '以截止时间减去当前时间及预估处理时长，计算任务剩余裕量。', '按剩余裕量升序排列待执行任务。', '任务完成后更新队列，并重新计算其余任务的剩余裕量。'].map(text => ({ id: uid(), text, sourceId: 'manual', quote: '示例设定，非真实案件证据', confirmed: true }))
  p.drafts.abstract = '本发明公开一种基于截止时间的任务调度方法，包括接收包含截止时间和预估处理时长的任务，计算任务剩余裕量，按所述剩余裕量对待执行任务排序，并在任务完成后更新任务队列。该方法用于组织具有截止时间约束的任务执行顺序。'
  p.drafts.claims = '1. 一种基于截止时间的任务调度方法，其特征在于，包括：接收具有截止时间和预估处理时长的待执行任务；根据所述截止时间、当前时间及所述预估处理时长，计算各任务的剩余裕量；按照剩余裕量升序排列所述待执行任务。\n\n2. 根据权利要求1所述的方法，其特征在于，在任务完成后更新任务队列，并重新计算剩余任务的剩余裕量。'
  p.drafts.specification = '## 技术领域\n本方案涉及计算机任务调度。\n\n## 背景技术\n【待补充：经检索核实的最接近现有技术及具体问题】\n\n## 发明内容\n任务记录包括截止时间和预估处理时长。系统计算剩余裕量，并按剩余裕量升序组织任务队列。\n\n## 具体实施方式\n接收任务记录后，以截止时间减去当前时间及预估处理时长，得到剩余裕量；按剩余裕量升序排列任务。任务完成后更新队列，并重新计算剩余任务的剩余裕量。\n\n本示例尚未提供实验数据，技术效果与可专利性有待核验。'
  return p
}
function setupIPC() {
  register('projects:list', () => store.list())
  register('projects:load', (id: string) => store.load(id))
  register('projects:create', async (name: string, brief: string, demo: boolean) => { idle(); return store.save(demo ? demoProject() : createProject(name, brief)) })
  register('projects:save', async (value: Project) => {
    idle(); const incoming = validateProject(value); const previous = await store.load(incoming.id)
    const texts = { ...incoming.drafts }; incoming.drafts = previous.drafts; incoming.history = previous.history; incoming.runs = previous.runs; incoming.draftContexts = previous.draftContexts
    for (const kind of ['claims', 'specification', 'abstract'] as DraftKind[]) if (incoming.drafts[kind] !== texts[kind]) recordDraft(incoming, kind, texts[kind], '编辑前版本')
    return store.save(incoming)
  })
  register('documents:import', async (id: string) => {
    idle(); const selected = await dialog.showOpenDialog(window, { title: '导入技术资料', properties: ['openFile', 'multiSelections'], filters: [{ name: '技术资料', extensions: ['pdf', 'docx', 'txt', 'md'] }] })
    const p = await store.load(id); const warnings: string[] = []
    for (const path of selected.filePaths) {
      try {
        if ((await stat(path)).size > 25 * 1024 * 1024) throw new Error('文件超过25 MB')
        const doc = await extractDocument(basename(path), await readFile(path))
        if (p.documents.some(d => d.hash === doc.hash)) { warnings.push(`${doc.name}：内容重复，已跳过`); continue }
        const root = join(app.getPath('userData'), 'originals', p.id); await mkdir(root, { recursive: true })
        await copyFile(path, join(root, doc.id + '-' + safeName(doc.name))); p.documents.push(doc)
      } catch (e: any) { warnings.push(`${basename(path)}：${e.message}`) }
    }
    return { project: await store.save(p), warnings }
  })
  register('figures:import', async (id: string) => {
    idle(); const selected = await dialog.showOpenDialog(window, { title: '导入附图', properties: ['openFile', 'multiSelections'], filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg'] }] })
    const p = await store.load(id)
    for (const path of selected.filePaths) {
      if ((await stat(path)).size > 8 * 1024 * 1024) throw new Error('附图不能超过8 MB')
      const image = nativeImage.createFromPath(path)
      if (image.isEmpty()) throw new Error(`无法读取图片：${basename(path)}`)
      const size = image.getSize(); const buffer = image.toPNG()
      p.figures.push({ id: uid(), title: basename(path).replace(/\.[^.]+$/, ''), png: image.toDataURL(), hash: createHash('sha256').update(buffer).digest('hex'), width: size.width, height: size.height, abstractFigure: !p.figures.length })
    }
    return store.save(p)
  })
  register('export:docx', async (id: string) => {
    const p = await store.load(id)
    const output = await dialog.showSaveDialog(window, { title: '导出可编辑 Word', defaultPath: safeName(p.name) + '-申请文件草稿.docx', filters: [{ name: 'Word', extensions: ['docx'] }] })
    if (output.canceled || !output.filePath) return null
    await writeFile(output.filePath, await buildDocx(p)); return output.filePath
  })
  register('export:project', async (id: string) => {
    const p = await store.load(id)
    const output = await dialog.showSaveDialog(window, { title: '导出项目备份', defaultPath: safeName(p.name) + '.zhiyan.json', filters: [{ name: '知研项目', extensions: ['json'] }] })
    if (output.canceled || !output.filePath) return null
    await writeFile(output.filePath, JSON.stringify(p, null, 2), 'utf8'); return output.filePath
  })
  register('projects:import', async () => {
    idle(); const input = await dialog.showOpenDialog(window, { title: '导入知研项目备份', properties: ['openFile'], filters: [{ name: '项目备份', extensions: ['json'] }] })
    if (input.canceled) return null
    if ((await stat(input.filePaths[0])).size > 40 * 1024 * 1024) throw new Error('备份文件超过40 MB')
    const p = validateProject(JSON.parse(await readFile(input.filePaths[0], 'utf8'))); p.id = uid(); return store.save(p)
  })
  register('settings:get', () => settings.get())
  register('settings:save', (input: SettingsInput) => { idle(); return settings.save(input) })
  register('settings:test', async () => {
    idle(); const controller = new AbortController(); active = controller
    try { const s = await settings.get(); const result = await callModel({ ...s, maxTokens: 512 }, await settings.key(), '仅回复：连接成功', controller.signal); return result.text.slice(0, 300) } finally { active = undefined }
  })
  register('model:cancel', () => { active?.abort() })
  register('model:generate', async (id: string, task: TaskKind) => {
    idle(); if (!['facts', 'claims', 'specification', 'abstract', 'research'].includes(task)) throw new Error('任务类型无效')
    const controller = new AbortController(); active = controller
    try {
      const p = await store.load(id); const prompt = buildPrompt(p, task); const s = await settings.get(); const key = await settings.key()
      const response = await callModel(s, key, prompt, controller.signal, text => { if (!window.isDestroyed()) window.webContents.send('model:progress', { task, text }) }, task === 'research')
      if (controller.signal.aborted) throw new Error('已取消，结果未覆盖原稿')
      if (task === 'facts') p.facts.push(...parseFacts(response.text, [...p.documents.filter(d => d.included !== false), { id: 'brief', text: p.brief }]))
      else if (task === 'research') {
        p.researchNotes = response.text
        for (const cite of response.citations) if (!p.references.some(r => r.url === cite.url)) p.references.push({ id: uid(), title: cite.title, publication: '', url: cite.url, text: '', verified: false })
      } else recordDraft(p, task, response.text, '生成前版本')
      p.runs.unshift({ id: uid(), task, model: s.model, createdAt: new Date().toISOString(), inputTokens: response.inputTokens, outputTokens: response.outputTokens }); p.runs = p.runs.slice(0, 500)
      return await store.save(p)
    } finally { active = undefined }
  })
  register('system:openExternal', (value: string) => { const url = new URL(value); if (!['http:', 'https:'].includes(url.protocol)) throw new Error('仅支持 http/https 链接'); return shell.openExternal(url.href) })
  register('system:openDataFolder', () => shell.openPath(app.getPath('userData')))
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus() } })
  app.whenReady().then(async () => {
    const root = app.getPath('userData'); await mkdir(root, { recursive: true })
    store = new ProjectStore(join(root, 'projects')); settings = new SettingsStore(join(root, 'settings.json'))
    setupIPC(); Menu.setApplicationMenu(null)
    window = new BrowserWindow({ width: 1460, height: 960, minWidth: 1120, minHeight: 760, title: '知研 · 专利工作台', backgroundColor: '#f7f8fa', show: false,
      webPreferences: { preload: join(directory, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    window.once('ready-to-show', () => window.show())
    window.on('closed', () => active?.abort())
    if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
    else await window.loadFile(join(directory, '../renderer/index.html'))
  }).catch(error => { dialog.showErrorBox('启动失败', error.message); app.quit() })
  app.on('window-all-closed', () => app.quit())
}
