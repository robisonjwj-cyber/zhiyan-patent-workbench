import { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeImage, clipboard } from 'electron'
import { join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { ProjectStore, validateProject } from './store'
import { SettingsStore } from './settings'
import { createProject, uid } from '../core/project'
import { checkProject } from '../core/checks'
import { getSkillInfo } from '../core/workflow-prompts'
import { callModel, listModelCapabilities } from './model'
import { buildDocx } from './export'
import { PatentService } from './service'
import { McpController } from './mcp'
import { buildMcpClientConfig } from '../core/mcp-config'
import { renderFigure, layoutFigure } from './figure-renderer'
import { figurePdf } from './figure-export'
import { assessQuality } from '../core/quality'
import type { Project, TaskKind, SettingsInput, WorkflowOptions, McpClient } from '../shared/types'

const directory = fileURLToPath(new URL('.', import.meta.url))
if (process.env.ZHIYAN_DATA_DIR) app.setPath('userData', process.env.ZHIYAN_DATA_DIR)
let window: BrowserWindow
let store: ProjectStore
let settings: SettingsStore
let service: PatentService
let mcp: McpController
let testing: AbortController | undefined
let quitting = false
const idle = () => { if (service.isBusy() || testing) throw new Error('任务正在进行，请等待完成或暂停后再修改') }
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
  register('projects:list', () => service.listProjects())
  register('projects:load', (id: string) => service.loadProject(id))
  register('projects:create', async (name: string, brief: string, demo: boolean) => { idle(); return demo ? store.save(demoProject()) : service.createProject(name, brief) })
  register('projects:save', (p: Project) => service.saveProject(p, false))
  register('projects:delete', (id: string) => { idle(); return service.deleteProject(id) })
  register('documents:import', async (id: string) => {
    idle(); const input = await dialog.showOpenDialog(window, { title: '导入技术资料', properties: ['openFile', 'multiSelections'], filters: [{ name: '技术资料', extensions: ['pdf', 'docx', 'txt', 'md'] }] })
    return input.canceled ? { project: await store.load(id), warnings: [] } : service.importPaths(id, input.filePaths)
  })
  register('documents:drop', (id: string, paths: string[]) => service.importPaths(id, paths))
  register('figures:import', async (id: string) => {
    idle(); const input = await dialog.showOpenDialog(window, { title: '导入附图', properties: ['openFile', 'multiSelections'], filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg'] }] })
    const p = await store.load(id)
    for (const path of input.filePaths) {
      if ((await stat(path)).size > 8 * 1024 * 1024) throw new Error('附图不能超过8 MB')
      const image = nativeImage.createFromPath(path); if (image.isEmpty()) throw new Error('无法读取图片：' + basename(path))
      const size = image.getSize(); const buffer = image.toPNG()
      p.figures.push({ id: uid(), title: basename(path).replace(/\.[^.]+$/, ''), png: image.toDataURL(), hash: createHash('sha256').update(buffer).digest('hex'), width: size.width, height: size.height, abstractFigure: !p.figures.length })
    }
    return service.saveProject(p)
  })
  register('export:docx', async (id: string) => {
    idle(); const p = await store.load(id)
    const output = await dialog.showSaveDialog(window, { title: '导出可编辑 Word', defaultPath: safeName(p.title || p.name) + '-申请文件草稿.docx', filters: [{ name: 'Word', extensions: ['docx'] }] })
    if (output.canceled || !output.filePath) return null
    await writeFile(output.filePath, await buildDocx({ ...p, name: p.title || p.name })); await writeFile(output.filePath.replace(/\.docx$/i,'')+'-待确认清单.md',service.exportReviewChecklist(p),'utf8'); return output.filePath
  })
  register('export:project', async (id: string) => {
    const p = await store.load(id)
    const output = await dialog.showSaveDialog(window, { title: '导出项目备份', defaultPath: safeName(p.name) + '.zhiyan.json', filters: [{ name: '项目备份', extensions: ['json'] }] })
    if (output.canceled || !output.filePath) return null
    await writeFile(output.filePath, JSON.stringify(p, null, 2), 'utf8'); return output.filePath
  })
  register('projects:import', async () => {
    idle(); const input = await dialog.showOpenDialog(window, { title: '导入项目备份', properties: ['openFile'], filters: [{ name: '项目备份', extensions: ['json'] }] })
    if (input.canceled) return null
    if ((await stat(input.filePaths[0])).size > 40 * 1024 * 1024) throw new Error('备份文件超过40 MB')
    const p = validateProject(JSON.parse(await readFile(input.filePaths[0], 'utf8'))); p.id = uid(); if (p.workflow) p.workflow.job.projectId = p.id; idle(); return store.save(p)
  })
  register('settings:get', () => settings.get())
  register('settings:save', (input: SettingsInput) => { idle(); return settings.save(input) })
  register('settings:models', async () => listModelCapabilities(await settings.get(), await settings.key()))
  register('settings:test', async () => {
    idle(); const controller = new AbortController(); testing = controller
    try { const s = await settings.get(); const result = await callModel({ ...s, maxTokens: Math.min(s.maxTokens, s.modelMaxOutputTokens || Infinity) }, await settings.key(), '仅回复：连接成功', controller.signal); return result.text.slice(0, 300) } finally { testing = undefined }
  })
  register('model:cancel', () => { testing?.abort(); return service.cancel() })
  register('model:generate', (id: string, task: TaskKind, instructions?: string) => {
    if (!['facts', 'claims', 'specification', 'abstract', 'research', 'titles', 'automatic', 'review'].includes(task)) throw new Error('任务类型无效')
    return service.runTask(id, task, instructions)
  })
  register('workflow:start', (id: string, options?: WorkflowOptions) => service.startWorkflow(id, options))
  register('workflow:task', (id: string) => service.getTask(id))
  register('workflow:cancel', (id: string) => service.cancelTask(id))
  register('quality:answer', (id:string, answers:{id:string;answer:string}[], sourceHash:string) => service.answerClarifications(id,answers,sourceHash,'user'))
  register('quality:confirm', (id:string, fingerprint:string) => service.confirmQuality(id,fingerprint))
  register('skills:info', () => getSkillInfo())
  register('mcp:status', () => mcp.status())
  register('mcp:copyConfig', (client: McpClient) => clipboard.writeText(buildMcpClientConfig(mcp.status(), client)))
  register('figures:render', (spec: unknown) => renderFigure(spec as any))
  register('figures:layout', (spec: unknown) => layoutFigure(spec as any))
  register('figures:export', async (projectId: string, figureId: string, format: string) => {
    idle()
    if (!['svg', 'json', 'pdf', 'png'].includes(format)) throw new Error('附图导出格式无效')
    const p = await store.load(projectId); const figure = p.figures.find(f => f.id === figureId)
    if (!figure) throw new Error('附图不存在')
    if (format === 'svg' && !figure.svg || format === 'json' && !figure.spec) throw new Error('此附图没有对应可编辑源')
    const output = await dialog.showSaveDialog(window, { title: '导出附图', defaultPath: safeName(figure.title) + (format === 'json' ? '.figure.json' : '.' + format), filters: [{ name: format.toUpperCase(), extensions: [format] }] })
    if (output.canceled || !output.filePath) return null
    const data = format === 'svg' ? figure.svg! : format === 'json' ? JSON.stringify(figure.spec, null, 2) : format === 'pdf' ? await figurePdf(figure) : Buffer.from(figure.png.split(',')[1], 'base64')
    await writeFile(output.filePath, data); return output.filePath
  })
  register('mcp:toggle', (enabled: boolean) => enabled ? mcp.start() : mcp.stop())
  register('system:openExternal', (value: string) => { const url = new URL(value); if (!['http:', 'https:'].includes(url.protocol)) throw new Error('仅支持 http/https 链接'); return shell.openExternal(url.href) })
  register('system:openDataFolder', () => shell.openPath(app.getPath('userData')))
}
async function invokeMcp(tool: string, args: Record<string, unknown>) {
  const id = String(args.projectId || '')
  switch (tool) {
    case 'list_projects': return service.listProjects()
    case 'create_project': return service.createProject(String(args.name || ''), String(args.brief || ''))
    case 'get_project': {
      const p = await service.loadProject(id)
      return { ...p, quality:assessQuality(p), documents: p.documents.map(d => ({ id: d.id, name: d.name, role: d.role, included: d.included, characters: d.text.length, pages: d.pages?.length })), history: p.history.map(h => ({ id: h.id, kind: h.kind, createdAt: h.createdAt, characters: h.text.length })) }
    }
    case 'import_documents': return service.importPaths(id, args.filePaths as string[])
    case 'recommend_titles': return service.startTask(id, 'titles', String(args.instructions || ''))
    case 'extract_facts': return service.startTask(id, 'facts')
    case 'generate_patent': return service.startWorkflow(id, { resume: args.resume === true, search: typeof args.search === 'boolean' ? args.search : undefined, instructions: typeof args.instructions==='string'?args.instructions:undefined })
    case 'get_task': return service.getTask(String(args.taskId))
    case 'cancel_task': await service.cancelTask(String(args.taskId)); return { requested: true }
    case 'check_project': return assessQuality(await service.loadProject(id)).issues
    case 'review_project': return service.startTask(id,'review')
    case 'answer_clarifications': return service.answerClarifications(id,args.answers as {id:string;answer:string}[],String(args.sourceHash||''),'mcp')
    case 'export_docx': return { path: await service.exportDraft(await service.loadProject(id)) }
    default: throw new Error('工具不存在')
  }
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus() } })
  app.whenReady().then(async () => {
    const root = app.getPath('userData'); await mkdir(root, { recursive: true })
    store = new ProjectStore(join(root, 'projects')); settings = new SettingsStore(join(root, 'settings.json'))
    const send = (channel: string, data: unknown) => { if (window && !window.isDestroyed()) window.webContents.send(channel, data) }
    service = new PatentService({ store, settings, dataRoot: root, onChange: id => send('projects:changed', id), onProgress: p => send('model:progress', p) })
    await service.initialize()
    mcp = new McpController({ invoke: invokeMcp, dataRoot: root }); await mcp.initialize()
    setupIPC(); Menu.setApplicationMenu(null)
    window = new BrowserWindow({ width: 1460, height: 960, minWidth: 1120, minHeight: 760, title: '知研 · 专利工作台', icon: join(app.getAppPath(), 'resources/branding/icon.png'), backgroundColor: '#f7f8fa', show: false, webPreferences: { preload: join(directory, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); window.webContents.on('will-navigate', event => event.preventDefault())
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    window.once('ready-to-show', () => window.show())
    if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
    else await window.loadFile(join(directory, '../renderer/index.html'))
  }).catch(error => { dialog.showErrorBox('启动失败', error.message); app.quit() })
  app.on('before-quit', event => {
    if (quitting || !service) return
    event.preventDefault(); quitting = true; testing?.abort()
    Promise.allSettled([service.shutdown(), mcp?.shutdown()]).finally(() => app.exit())
  })
  app.on('window-all-closed', () => app.quit())
}
