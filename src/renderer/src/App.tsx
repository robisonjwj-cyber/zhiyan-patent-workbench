import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, CheckCheck, CheckCircle2, ChevronRight, Circle, FileCheck2, FileText, FolderOpen, ImagePlus, HardDrive, LayoutDashboard, Loader2, Plus, Search, Settings2, ShieldCheck, Sparkles, Trash2, Upload, X } from 'lucide-react'
import type { ApiSettings, Project, ProjectSummary, TaskKind, JobInfo, WorkflowOptions, DraftKind } from '../../shared/types'
import { assessQuality } from '../../core/quality'
import { QualityPanel } from './quality-panel'
import { Modal, formatDate } from './components'
import { Materials, References, Drafts, Review } from './workspace'
import { ModelSettings } from './settings'
import { Automation } from './automation'
import { McpPanel } from './mcp-panel'

const FigureGallery = lazy(() => import('./figure-gallery').then(module => ({ default: module.FigureGallery })))

type View = 'overview' | 'materials' | 'references' | 'drafts' | 'figures' | 'review'
const views = [{ id: 'overview', text: '项目概览', icon: LayoutDashboard }, { id: 'materials', text: '技术资料', icon: BookOpen }, { id: 'references', text: '现有技术', icon: Search }, { id: 'drafts', text: '申请文件', icon: FileText }, { id: 'figures', text: '附图工作台', icon: ImagePlus }, { id: 'review', text: '质量检查', icon: FileCheck2 }] as const
const conflictMessage = '检测到项目版本冲突，自动保存已暂停；尚未保存的修改仍保留在界面中。'
export default function App() {
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [project, setProject] = useState<Project | null>(null)
  const [view, setView] = useState<View>('overview')
  const [draftFocus,setDraftFocus]=useState<DraftKind>('claims')
  const [settings, setSettings] = useState<ApiSettings | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [showMcp, setShowMcp] = useState(false)
  const [job, setJob] = useState<JobInfo | null>(null)
  const [conflict, setConflict] = useState(false)
  const [importResults, setImportResults] = useState<string[]>([])
  const dirtyRef = useRef(false); const conflictRef = useRef(false); const stamps = useRef(new Map<string, string>())
  const [showNew, setShowNew] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Pick<ProjectSummary, 'id' | 'name'> | null>(null)
  const [newName, setNewName] = useState(''); const [newBrief, setNewBrief] = useState('')
  const [busy, setBusy] = useState(false); const [task, setTask] = useState<TaskKind | null>(null)
  const [progress, setProgress] = useState(''); const [dirty, setDirty] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const current = useRef<Project | null>(null); const version = useRef(0)
  const remoteRead = useRef(0)
  const busyRef = useRef(false)
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve()); const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  function toast(text: string, error = false) { clearTimeout(noticeTimer.current); setNotice({ text, error }); if (!error) noticeTimer.current = setTimeout(() => setNotice(null), 6000) }
  const fail = (e: unknown) => toast(String((e as any)?.message || e).replace(/^Error invoking remote method '[^']+': Error: /, ''), true)
  function lock() { if (busyRef.current) return false; busyRef.current = true; clearTimeout(saveTimer.current); setBusy(true); return true }
  function unlock() { busyRef.current = false; setBusy(false) }
  async function refresh() { const items = await window.desktop.listProjects(); setProjects(items) }
  useEffect(() => { refresh().catch(fail); window.desktop.getSettings().then(setSettings).catch(fail); return window.desktop.onProgress(p => setProgress(t => t + p.text)) }, [])
  function replace(p: Project | null) { if (p?.id !== current.current?.id) { setImportResults([]); if (p?.workflow?.job.status !== 'running') setJob(null) } if (p?.workflow?.job.status === 'running') { busyRef.current = true; setBusy(true) }; clearTimeout(saveTimer.current); remoteRead.current++; version.current++; current.current = p; if (p) stamps.current.set(p.id, p.updatedAt); setProject(p); dirtyRef.current = false; setDirty(false); conflictRef.current = false; setConflict(false); setNotice(previous => previous?.text === conflictMessage ? null : previous) }
  function markConflict() { clearTimeout(saveTimer.current); conflictRef.current = true; setConflict(true); toast(conflictMessage, true) }
  function applyRemote(p: Project, read: number) {
    if (current.current?.id !== p.id || read !== remoteRead.current || p.updatedAt === stamps.current.get(p.id)) return
    if (dirtyRef.current || conflictRef.current) { if (!conflictRef.current) markConflict(); return }
    replace(p)
  }
  useEffect(() => window.desktop.onProjectChanged(id => {
    if (current.current?.id !== id) { refresh().catch(fail); return }
    void saveQueue.current.catch(() => {}).then(async () => {
      const read = ++remoteRead.current
      const fresh = await window.desktop.loadProject(id)
      applyRemote(fresh, read); await refresh()
    }).catch(fail)
  }), [])
  useEffect(() => {
    const stored = project?.workflow?.job
    if (stored?.status === 'running' && (!job || job.id !== stored.id)) setJob(stored)
  }, [project?.id, project?.workflow?.job.id, project?.workflow?.job.status])
  useEffect(() => {
    if (!job || job.status !== 'running') return
    busyRef.current = true; setBusy(true); setTask('automatic')
    let stopped = false; let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        await saveQueue.current.catch(() => {})
        if (stopped) return
        const read = ++remoteRead.current
        const [status, fresh] = await Promise.all([window.desktop.getTask(job!.id), window.desktop.loadProject(job!.projectId)])
        if (stopped) return
        setJob(status)
        applyRemote(fresh, read)
        if (status.status !== 'running') { unlock(); setTask(null); await refresh(); if (status.status === 'failed') toast(status.error || status.message, true); else toast(status.status === 'completed' ? status.message : status.status === 'awaiting_input' ? '需要答复关键技术澄清问题，正文尚未继续生成' : '任务已暂停，已保存阶段可续跑'); return }
      } catch (e) { if (!stopped) fail(e) }
      if (!stopped) timer = setTimeout(poll, 1200)
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [job?.id, job?.status])
  function edit(update: (p: Project) => Project) {
    if (!current.current || busyRef.current) return
    const previous = current.current; const next = update(structuredClone(previous))
    if (next.brief !== previous.brief) next.facts = next.facts.map(f => f.sourceId === 'brief' ? { ...f, confirmed: false } : f)
    current.current = next; version.current++; setProject(next); dirtyRef.current = true; setDirty(true)
  }
  async function persist() {
    clearTimeout(saveTimer.current)
    if (!current.current) return
    if (conflictRef.current) throw new Error('请先处理项目更新冲突，再保存或运行任务。')
    if (!dirtyRef.current) { await saveQueue.current.catch(e => { if (conflictRef.current) throw e }); return current.current }
    const snapshot = structuredClone(current.current); const revision = version.current
    const operation = saveQueue.current.catch(() => {}).then(async () => {
      if (conflictRef.current) throw new Error('自动保存已暂停：项目存在外部更新。')
      snapshot.updatedAt = stamps.current.get(snapshot.id) || snapshot.updatedAt
      try {
        const saved = await window.desktop.saveProject(snapshot)
        stamps.current.set(saved.id, saved.updatedAt)
        if (current.current?.id === saved.id) {
          remoteRead.current++
          if (version.current === revision) { current.current = saved; setProject(saved); dirtyRef.current = false; setDirty(false) }
          else { current.current = { ...current.current, updatedAt: saved.updatedAt }; setProject(current.current) }
        }
        return saved
      } catch (e) { if (/冲突|其他调用|已被.*更新/.test(String((e as any)?.message || e))) markConflict(); throw e }
    })
    saveQueue.current = operation
    return operation
  }
  useEffect(() => { if (dirty && !busy && !conflict) saveTimer.current = setTimeout(() => { persist().catch(fail) }, 650); return () => clearTimeout(saveTimer.current) }, [project, dirty, busy, conflict])
  useEffect(() => { const prevent = (e: BeforeUnloadEvent) => { if (dirty || busy) { e.preventDefault(); e.returnValue = '' } }; window.addEventListener('beforeunload', prevent); return () => window.removeEventListener('beforeunload', prevent) }, [dirty, busy])
  async function home() { if (!lock()) return; try { await persist(); replace(null); await refresh() } catch (e) { fail(e) } finally { unlock() } }
  async function open(id: string) { if (!lock()) return; try { await persist(); replace(await window.desktop.loadProject(id)); setView('overview') } catch (e) { fail(e) } finally { unlock() } }
  async function create(demo = false) { if (!lock()) return; try { await persist(); replace(await window.desktop.createProject(newName, newBrief, demo)); setShowNew(false); setNewName(''); setNewBrief(''); setView('overview'); await refresh() } catch (e) { fail(e) } finally { unlock() } }
  async function action<T>(operation: () => Promise<T>, success?: string) { if (!lock()) return; try { await persist(); const value = await operation(); if (success) toast(success); return value } catch (e) { fail(e) } finally { unlock() } }
  async function generate(kind: TaskKind, instructions?: string) {
    if (!current.current) return
    if (!settings?.hasKey || !settings.model) { setShowSettings(true); toast('先填写 API 地址、模型名称和密钥'); return }
    if (!lock()) return
    try {
      await persist()
      setTask(kind); setProgress('')
      const result = await window.desktop.generate(current.current.id, kind, instructions)
      replace(result); await refresh(); toast(kind === 'facts' ? '技术事实已提取，请逐条核对并确认' : '生成完成，已保存；可继续编辑')
    } catch (e) { fail(e) } finally { unlock(); setTask(null) }
  }
  async function importDocs(files?: File[]) {
    if (!current.current || !lock()) return
    try {
      await persist()
      const before = new Set(current.current.documents.map(d => d.id))
      const result = files ? await window.desktop.importDroppedDocuments(current.current.id, files) : await window.desktop.importDocuments(current.current.id)
      replace(result.project)
      const added = result.project.documents.filter(d => !before.has(d.id)).map(d => `已导入：${d.name}`)
      setImportResults([...added, ...result.warnings.map(w => `提示：${w}`)])
      toast(result.warnings.length ? result.warnings.join('\n') : `已导入 ${added.length} 份资料`, !!result.warnings.length); await refresh()
    } catch (e) { fail(e) } finally { unlock() }
  }
  async function startWorkflow(options: WorkflowOptions) {
    if (!current.current) return
    if (!settings?.hasKey || !settings.model) { setShowSettings(true); toast('先配置模型与 API'); return }
    if (!lock()) return
    try { await persist(); setProgress(''); setTask('automatic'); const started = await window.desktop.startWorkflow(current.current.id, options); setJob(started); if (started.status !== 'running') { unlock(); setTask(null) } }
    catch (e) { fail(e); unlock(); setTask(null) }
  }
  async function stopWorkflow() { const active = job || current.current?.workflow?.job; if (!active) return; try { await window.desktop.cancelTask(active.id); toast('正在暂停任务，已完成阶段会保留') } catch (e) { fail(e) } }
  async function answerQuestions(answers:{id:string;answer:string}[], sourceHash:string) {
    if(!current.current||!lock())throw new Error('任务正在进行')
    let running=false
    try {await persist();const saved=await window.desktop.answerClarifications(current.current.id,answers,sourceHash);replace(saved);setJob(saved.workflow?.job||null)
      if(saved.workflow?.job.task==='automatic'){const started=await window.desktop.startWorkflow(saved.id,{resume:true,search:saved.workflow.searchRequested});setJob(started);setTask('automatic');running=started.status==='running';toast('澄清答复已保存，正在从检查点继续')}
      else toast('澄清答复已保存')
    }finally{if(!running)unlock()}
  }
  async function exportDocx() { const path = await action(() => window.desktop.exportDocx(current.current!.id)); if (path) toast(`Word 已导出：${path}`) }
  async function backup() { const path = await action(() => window.desktop.exportProject(current.current!.id)); if (path) toast(`项目备份已导出：${path}`) }
  async function deleteSelected() {
    if (!deleteTarget || !lock()) return
    try {
      await persist()
      await window.desktop.deleteProject(deleteTarget.id)
      if (current.current?.id === deleteTarget.id) { replace(null); setJob(null); setTask(null) }
      setDeleteTarget(null); await refresh(); toast('项目已删除并移入本地回收站；原始资料和导出文件已保留')
    } catch (e) { fail(e) } finally { unlock() }
  }
  const findings = useMemo(() => project ? assessQuality(project).issues : [], [project])
  const errors = findings.filter(f => f.level === 'error').length
  const confirmed = project?.facts.filter(f => f.confirmed).length || 0
  const stages = project ? [project.documents.length > 0 || !!project.brief, confirmed > 0 && confirmed === project.facts.length, project.references.some(r => r.verified), Object.values(project.drafts).every(t => t.trim()), errors === 0] : []
  return <div className="app-shell">
    <aside className="sidebar">
      <button className="brand" disabled={busy} onClick={home}><span className="brand-symbol">知</span><span>知研<span className="brand-en">PATENT WORKSPACE</span></span></button>
      <div className="sidebar-label">工作空间</div>
      <button className={`nav-item ${!project ? 'active' : ''}`} disabled={busy} onClick={home}><LayoutDashboard size={18} />全部项目<span className="nav-count">{projects.length}</span></button>
      {project && <><div className="sidebar-label project-label">当前项目<span className="local-dot" /></div><div className="sidebar-project">{project.name}</div><nav>{views.map(v => <button key={v.id} className={`nav-item ${view === v.id ? 'active' : ''}`} onClick={() => setView(v.id)}><v.icon size={17} />{v.text}{v.id === 'review' && errors > 0 && <span className="nav-count">{errors}</span>}</button>)}</nav></>}
      <div className="sidebar-bottom"><button className="local-card" onClick={() => window.desktop.openDataFolder().catch(fail)} title="打开本地数据目录"><HardDrive size={19} /><div><strong>本地工作空间</strong><span>资料与版本保存在这台电脑</span></div></button><button className="nav-item" disabled={busy} onClick={() => setShowSettings(true)}><Settings2 size={18} />模型与 API 设置<span className={`status-dot ${settings?.hasKey ? 'ready' : ''}`} /></button><button className="nav-item" onClick={() => setShowMcp(true)}><ShieldCheck size={18} />本机 MCP 接入</button><div className="sidebar-version">知研专利工作台 <span>v0.4.1</span></div></div>
    </aside>
    <main className="main-shell">
      <header className="topbar"><div className="breadcrumb"><span>我的工作空间</span><ChevronRight size={14} /><strong>{project ? views.find(v => v.id === view)?.text : '全部项目'}</strong></div><div className="topbar-right">{project && <span className={`save-status ${dirty ? 'pending' : ''}`}><span className="status-dot ready" />{dirty ? '正在保存…' : '已保存到本机'}</span>}<button className="model-pill" disabled={busy} onClick={() => setShowSettings(true)}><Sparkles size={14} />{settings?.hasKey && settings.model ? settings.model : '配置 AI 模型'}<Settings2 size={13} /></button><span className="avatar">研</span></div></header>
      <div className="content-scroll">
        {!project ? <div className="home page">
          <div className="page-heading"><div><span className="eyebrow">YOUR RESEARCH, YOUR WORKSPACE</span><h1>我的专利项目</h1><p>从技术资料到申请文件，每一步都有据可查。</p></div><button className="button primary" onClick={() => setShowNew(true)}><Plus size={17} />新建项目</button></div>
          <section className="hero"><div><span className="hero-badge"><span />本地优先 · 自带 API</span><h2>让技术想法，<br />有据可写。</h2><p>整理资料，确认事实，构建保护方案。<br />把精力放在真正需要你判断的地方。</p><button className="button dark" onClick={() => setShowNew(true)}>开始一个新项目<ArrowRight size={17} /></button></div><div className="hero-visual" aria-hidden="true"><div className="orb orb-one" /><div className="orb orb-two" /><div className="hero-sheet"><div className="sheet-symbol"><FileText size={23} /></div><span className="sheet-label">发明专利 / INVENTION</span><strong>从事实到保护</strong><div className="sheet-line long" /><div className="sheet-line" /><div className="sheet-line medium" /><div className="sheet-flow"><span /><i /><span /><i /><span /></div><div className="sheet-stamp"><CheckCheck size={16} />来源可追溯</div></div><div className="floating-note"><ShieldCheck size={20} /><div><strong>技术事实，由你确认</strong><span>每次生成，保留上一版</span></div></div></div></section>
          <div className="section-heading"><h2>最近项目 <span>{projects.length}</span></h2><button className="text-button" onClick={async () => { const p = await action(() => window.desktop.importProject()); if (p) { replace(p); setView('overview'); await refresh() } }}><Upload size={15} />导入项目备份</button></div>
          <div className="project-grid">{projects.map(p => <article key={p.id} className={`project-card project-entry ${p.error ? 'broken' : ''}`}><div className="project-card-top"><span className="project-icon"><FileText size={21} /></span><div className="project-card-tools"><span className="tag">{p.isDemo ? '示例项目' : p.error ? '需要修复' : '发明专利'}</span><button className="project-delete" aria-label={`删除项目：${p.name}`} title="删除项目" disabled={busy} onClick={() => setDeleteTarget(p)}><Trash2 size={14} />删除</button></div></div><button className="project-card-open" disabled={busy} onClick={() => p.error ? fail(p.error) : open(p.id)}><h3>{p.name}</h3><p>{p.error ? '打开数据目录检查项目及备份' : `${p.documents} 份资料 · ${p.confirmedFacts} 条确认事实`}</p><div className="project-card-bottom"><span>{formatDate(p.updatedAt)}</span><span>{p.drafted}/3 份正文<ArrowUpRightSmall /></span></div></button></article>)}<button className="project-card new-card" onClick={() => setShowNew(true)}><span className="plus-circle"><Plus size={24} /></span><strong>创建新的专利项目</strong><span>带上你的构思或已有资料</span></button></div>
          {!projects.length && <div className="onboarding"><div><BookOpen size={21} /><span><strong>想先了解工作流程？</strong>打开示例项目，体验资料、正文与质量检查。</span></div><button className="text-button" onClick={() => create(true)}>打开示例<ArrowRight size={16} /></button></div>}
          <div className="home-footer"><ShieldCheck size={15} />项目文件保存在本机；使用云端模型时，所选资料会发送至你配置的 API。</div>
        </div> : <div className="page workspace">
          <div className="page-heading"><div><span className="eyebrow">{project.isDemo ? 'DEMO PROJECT · 示例内容' : 'INVENTION PATENT'}</span><h1 className="project-title">{project.name}</h1><p>{views.find(v => v.id === view)?.text} <span className="middle-dot">·</span> 最近更新 {formatDate(project.updatedAt)}</p></div><div className="heading-actions"><button className="button secondary project-delete-action" disabled={busy} onClick={() => setDeleteTarget({ id: project.id, name: project.name })}><Trash2 size={16} />删除项目</button><button className="button secondary" disabled={busy} onClick={backup}><HardDrive size={16} />备份项目</button><button className="button primary" disabled={busy} onClick={exportDocx}><FileText size={16} />导出 Word</button></div></div>
          {project.isDemo && <div className="demo-notice">这是体验流程的示例内容，未完成现有技术检索，不代表真实技术成果或可授权方案。</div>}
          <div className="workflow-strip">{['技术披露', '事实确认', '现有技术', '申请文件', '程序检查'].map((s, i) => <button key={s} onClick={() => setView((['materials', 'materials', 'references', 'drafts', 'review'] as View[])[i])}><span className={`step-number ${stages[i] ? 'complete' : ''}`}>{stages[i] ? <CheckCheck size={14} /> : `0${i + 1}`}</span><span>{s}</span>{i < 4 && <ChevronRight size={15} />}</button>)}</div>
          {conflict && <div className="conflict-banner" role="alert"><strong>检测到外部更新或保存失败，自动保存已暂停</strong><span>本地编辑仍保留。请先复制需要的内容，再载入最新项目。</span><button className="button secondary small" disabled={busy} onClick={async () => { try { await saveQueue.current.catch(() => {}); replace(await window.desktop.loadProject(project.id)); toast('已载入最新项目') } catch (e) { fail(e) } }}>载入最新项目</button></div>}
          {view === 'overview' && <Automation key={project.id} project={project} busy={busy || conflict} job={job?.projectId === project.id ? job : null} edit={edit} start={startWorkflow} stop={stopWorkflow} generate={generate} importDocs={() => importDocs()} />}
          {project.draftMode === 'automatic' && <div className="draft-mode-note"><ShieldCheck size={16} />当前为机器自动初稿，机器定位的事实尚未经人工确认；请复核来源、参数、保护范围与待补充标记。</div>}
          {(view === 'overview' || view === 'review') && <QualityPanel project={project} busy={busy || conflict} onNavigate={kind => { if(kind) {setDraftFocus(kind);setView('drafts')} else setView('materials') }} onReview={() => generate('review')} onAnswer={answerQuestions} onConfirm={async fingerprint => { if(!lock()) throw new Error('任务正在进行'); try { await persist(); replace(await window.desktop.confirmQuality(project.id,fingerprint)); toast('已确认当前版本，后续修改会使确认失效') } finally { unlock() } }} />}
          <fieldset className="workspace-fieldset">
            {view === 'overview' && <><div className="overview-grid"><section className="panel overview-brief"><div className="panel-heading"><h2>技术构思</h2><span className="tag">自动保存</span></div><textarea aria-label="技术构思" readOnly={busy} placeholder="描述解决什么问题、采用什么技术手段，以及已知效果。也可以先去导入已有资料。" value={project.brief} onChange={e => edit(p => ({ ...p, brief: e.target.value }))} /><div className="panel-footer"><span>这里的内容会作为你提供的原始披露</span><button className="text-button" onClick={() => setView('materials')}>整理技术资料<ArrowRight size={15} /></button></div></section><section className="panel overview-next"><span className="eyebrow">NEXT STEP</span><h2>{!stages[0] ? '从一份技术资料开始' : !stages[1] ? '确认你的技术事实' : !stages[3] ? '建立申请文件草稿' : '检查正文与证据'}</h2><p>{!stages[1] ? '导入交底、论文或已有初稿，提取事实后逐条核对。' : '已确认的技术事实将用于撰写；随时可以编辑，并保留历史版本。'}</p><button className="button dark" onClick={() => setView(!stages[1] ? 'materials' : !stages[3] ? 'drafts' : 'review')}>继续工作<ArrowRight size={16} /></button></section></div><div className="stats-grid">{[[project.documents.length, '份技术资料', BookOpen], [confirmed, '条已确认事实', CheckCircle2], [project.references.length, '份对比文献', Search], [Object.values(project.drafts).filter(Boolean).length, '份申请正文', FileText]].map(([n, label, Icon]: any) => <div className="stat-card" key={label}><Icon size={19} /><strong>{n}<small>{label}</small></strong></div>)}</div><section className="panel"><div className="panel-heading"><h2>项目进展</h2><span className="muted">按需要推进，随时返回修改</span></div><div className="progress-list">{views.slice(1).map((v, i) => <button key={v.id} onClick={() => setView(v.id)}><span className="progress-icon"><v.icon size={20} /></span><div><strong>{v.text}</strong><span>{['原始资料与技术事实，保留来源', '记录公开文献、核对链接与技术差异', '权利要求、说明书、摘要与附图', '流程、装置、化学结构与真实数据曲线', '检查格式、一致性及待补充内容'][i]}</span></div><ChevronRight size={18} /></button>)}</div></section></>}
            {view === 'materials' && <Materials project={project} edit={edit} importDocs={() => importDocs()} importDropped={files => importDocs(files)} importResults={importResults} disabled={busy} generate={() => generate('facts')} />}
            {view === 'references' && <References project={project} disabled={busy} edit={edit} generate={() => generate('research')} canSearch={settings?.protocol === 'responses'} />}
            {view === 'drafts' && <Drafts focusKind={draftFocus} project={project} disabled={busy} edit={edit} generate={generate} exportFigure={async (id, format) => { const path = await action(() => window.desktop.exportFigure(project.id, id, format)); if (path) toast(`附图已导出：${path}`) }} importFigures={async () => { const p = await action(() => window.desktop.importFigures(project.id)); if (p) replace(p) }} />}
            {view === 'figures' && <Suspense fallback={<p role="status">正在打开附图工作台…</p>}><FigureGallery project={project} disabled={busy} edit={edit} exportFigure={async (id, format) => { const path = await action(() => window.desktop.exportFigure(project.id, id, format)); if (path) toast(`附图已导出：${path}`) }} importFigures={async () => { const p = await action(() => window.desktop.importFigures(project.id)); if (p) replace(p) }} /></Suspense>}
            {view === 'review' && <Review findings={findings} project={project} onExport={exportDocx} />}
          </fieldset>
        </div>}
      </div>
      {busy && <div className="generation-bar"><div className="generation-icon"><Loader2 className="spin" size={21} /></div><div><strong>{task ? ({ facts: '正在整理技术事实', claims: '正在撰写权利要求书', specification: '正在撰写说明书', abstract: '正在撰写摘要', research: '正在联网检索', titles: '正在推荐标题', automatic: '自动成稿进行中', review: '正在重新复核稿件' }[task]) : '正在处理'}</strong><span>{progress ? `已接收 ${progress.length.toLocaleString()} 字符，完成后保存` : '请稍候，已有文件和版本会保留'}</span></div>{task && <button className="button secondary small" onClick={() => task === 'automatic' ? stopWorkflow() : window.desktop.cancel().catch(fail)}>{task === 'automatic' ? '暂停任务' : '取消任务'}</button>}</div>}
    </main>
    {notice && <div className={`toast ${notice.error ? 'error' : ''}`} role={notice.error ? 'alert' : 'status'}><span>{notice.text}</span><button onClick={() => setNotice(null)} aria-label="关闭提示"><X size={17} /></button></div>}
    {showNew && <Modal title="新建专利项目" subtitle="每个项目独立保存资料、事实、正文与版本。" onClose={() => setShowNew(false)}><form onSubmit={e => { e.preventDefault(); create() }}><label>项目名称 <span className="optional">选填，与正式专利标题分开</span><input autoFocus aria-label="项目名称" maxLength={160} placeholder="可留空，创建后由 AI 推荐正式专利标题" value={newName} onChange={e => setNewName(e.target.value)} /></label><label>技术构思 <span className="optional">可稍后填写</span><textarea aria-label="初始技术构思" rows={5} placeholder="解决什么技术问题？核心方案是什么？" value={newBrief} onChange={e => setNewBrief(e.target.value)} /></label><div className="modal-footer"><span><HardDrive size={14} />保存在本机</span><button className="button primary" type="submit"><Plus size={16} />创建项目</button></div></form></Modal>}
    {showMcp && <McpPanel onClose={() => setShowMcp(false)} />}
    {deleteTarget && <Modal title="删除项目" subtitle="项目将从列表移除，内容和上一版备份移入本地回收站。" onClose={() => { if (!busy) setDeleteTarget(null) }}><p className="delete-project-name">{deleteTarget.name}</p><p className="muted">原始资料副本、已导出文件和 API 配置会保留。如需恢复，可通过“导入项目备份”选择本地工作空间 trash 文件夹中的项目 JSON。</p><div className="modal-footer"><span>请确认删除的是这个项目</span><div className="button-row"><button autoFocus className="button secondary" disabled={busy} onClick={() => setDeleteTarget(null)}>取消</button><button className="button delete-confirm" disabled={busy} onClick={deleteSelected}><Trash2 size={16} />{busy ? '正在删除…' : '确认删除'}</button></div></div></Modal>}
    {showSettings && <ModelSettings settings={settings} onClose={() => setShowSettings(false)} onSaved={s => { setSettings(s); toast('模型配置已保存，密钥已加密存储') }} onError={fail} />}
  </div>
}
function ArrowUpRightSmall() { return <ArrowRight size={14} className="diagonal-arrow" /> }
