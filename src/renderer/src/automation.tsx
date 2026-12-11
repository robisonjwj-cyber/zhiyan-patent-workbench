import { useEffect, useRef, useState } from 'react'
import { Sparkles, Pause, Play, Info, Upload } from 'lucide-react'
import type { JobInfo, Project, SkillInfo, TaskKind, WorkflowOptions } from '../../shared/types'

const statuses = { running: '进行中', completed: '流程完成 · 内容状态见质量面板', paused: '已暂停', cancelled: '已取消', failed: '当前阶段未完成', awaiting_input: '等待技术澄清答复' }
export function Automation({ project: p, busy, job, edit, start, stop, generate, importDocs }: {
  project: Project; busy: boolean; job: JobInfo | null; edit: (update: (p: Project) => Project) => void
  start: (options: WorkflowOptions) => void; stop: () => void
  generate: (kind: TaskKind, instructions?: string) => void; importDocs: () => void
}) {
  const [search, setSearch] = useState(p.workflow?.searchRequested || false)
  const [instructions, setInstructions] = useState(p.workflow?.instructions || '')
  const savedInstructions=useRef(p.workflow?.instructions || '')
  useEffect(()=>{const next=p.workflow?.instructions||'',previous=savedInstructions.current;savedInstructions.current=next;setInstructions(value=>value===previous?next:value)},[p.workflow?.instructions])
  const [titleInstructions, setTitleInstructions] = useState('')
  const [skill, setSkill] = useState<SkillInfo | null>(null)
  const [skillError, setSkillError] = useState('')
  useEffect(() => { window.desktop.getSkillInfo().then(setSkill).catch(() => setSkillError('技能信息暂不可用')) }, [])
  const active = job || p.workflow?.job
  const included = p.documents.filter(d => d.included !== false)
  const roles = { own: '自有技术', reference: '公开参考', draft: '已有初稿', unknown: '来源待判断' }
  const canStart = !!(included.length || p.brief.trim())
  const candidates = p.titleCandidates || []
  return <section className="panel automation-panel" aria-label="自动成稿">
    <div className="automation-heading"><div><span className="eyebrow">AUTOMATIC PATENT DRAFT</span><h2>从材料到专利初稿</h2><p>分析材料、组织专利点，连续生成申请文件与 Word。</p></div><div className="auto-primary-actions"><span className="tag amber">机器初稿 · 待人工复核</span><button className="button primary auto-start" disabled={busy || !canStart} onClick={() => start({ search, instructions })}><Sparkles size={18} />{active ? '重新自动生成专利初稿' : '自动生成专利初稿'}</button></div></div>
    <div className="automation-inputs"><span>{included.length} 份选中资料 · {p.brief.length.toLocaleString()} 字构思 · {p.facts.filter(f => !f.confirmed).length} 条待核验事实</span><button className="text-button" disabled={busy} onClick={importDocs}><Upload size={15} />导入材料</button></div>
    {!!included.length && <div className="auto-materials">{included.map(d => <span key={d.id} title={d.name}>{d.name}<small>{roles[d.role || 'unknown']}</small></span>)}</div>}
    <label className="auto-field">正式专利标题<input aria-label="正式专利标题" disabled={busy} maxLength={160} value={p.title || ''} placeholder="可留空，AI 分析后给出三个候选标题" onChange={e => edit(n => ({ ...n, title: e.target.value }))} /></label>
    <div className="title-tools"><input aria-label="标题生成要求" disabled={busy} value={titleInstructions} onChange={e => setTitleInstructions(e.target.value)} placeholder="标题要求，例如突出材料组成、避免系统类表述" /><button className="button secondary small" disabled={busy || !canStart} onClick={() => generate('titles', titleInstructions)}><Sparkles size={14} />{candidates.length ? '再推荐三个标题' : '推荐三个标题'}</button></div>
    {!!candidates.length && <><div className="title-candidates">{candidates.slice(0, 3).map((c, i) => <button key={`${i}-${c.title}`} disabled={busy} className={p.title === c.title ? 'selected' : ''} onClick={() => edit(n => ({ ...n, title: c.title }))}><span>候选 {i + 1}</span><strong>{c.title}</strong><small>{c.rationale}</small></button>)}</div>{candidates.length !== 3 && <p className="form-error">本批标题数量异常，请重新推荐三个标题。</p>}</>}
    {!!p.titleHistory?.length && <details className="auto-details"><summary>历史标题批次（{p.titleHistory.length}）</summary>{p.titleHistory.map(batch => <div className="title-batch" key={batch.id}><p>{new Date(batch.createdAt).toLocaleString()} · {batch.instructions || '默认要求'}</p>{batch.candidates.map((c, i) => <button key={i} disabled={busy} className="text-button" onClick={() => edit(n => ({ ...n, title: c.title }))}>{c.title}</button>)}</div>)}</details>}
    {p.innovation && <details className="auto-details" open><summary>技术方案与保护方向</summary><dl className="innovation-list"><dt>技术问题</dt><dd>{p.innovation.problem}</dd><dt>技术手段</dt><dd>{p.innovation.solution}</dd><dt>保护方向</dt><dd>{p.innovation.contribution}</dd><dt>技术效果</dt><dd>{p.innovation.effects.join('；')}</dd></dl>{!!p.innovation.missingInfo.length && <div className="auto-warning"><strong>待补充信息</strong><ul>{p.innovation.missingInfo.map((s, i) => <li key={i}>{s}</li>)}</ul></div>}</details>}
    <label className="auto-field">本次成稿要求<textarea aria-label="自动成稿要求" disabled={busy} rows={2} value={instructions} onChange={e => setInstructions(e.target.value)} placeholder="填写技术重点、保护方向或需要保留的术语（选填）" /></label>
    {p.workflow && <p className="muted">续跑沿用已保存的成稿要求。修改要求后请点击“重新自动生成专利初稿”。</p>}
    <label className="inline-checkbox auto-search"><input type="checkbox" disabled={busy} checked={search} onChange={e => setSearch(e.target.checked)} />进行联网初检（需要供应商支持 web_search）</label>
    <p className="auto-scope"><Info size={15} />将发送选中材料全文、来源类别、技术构思、相关事实和已有正文至已配置的模型。{search ? '联网初检还会发送搜索词至检索服务；工具不可用时会保留检索策略并标记未完成。' : '本次不联网检索，现有技术结论仍待核验。'}</p>
    <div className="automation-actions">{active && active.status !== 'running' && active.status !== 'completed' && <button className="button secondary" disabled={busy} onClick={() => start({ resume: true, search: p.workflow?.searchRequested })}><Play size={15} />从已保存阶段续跑</button>}<span className="muted">逐阶段保存，保留旧稿与历史版本</span></div>
    {active && <div className="workflow-status" aria-live="polite"><div className="job-heading"><strong>{statuses[active.status]} · {active.stage}</strong><span>{Math.round(active.progress)}%</span></div><progress max={100} value={active.progress} aria-label="自动成稿进度" /><p>{active.message}</p>{active.error && <p className="form-error">{active.error}</p>}{active.status === 'running' && <div className="button-row"><button className="button secondary small" onClick={stop}><Pause size={14} />暂停任务</button></div>}{active.exportPath && <div className="export-path"><strong>Word 导出位置</strong><code>{active.exportPath}</code></div>}{p.workflow?.pendingOutput && <details className="pending-output" open><summary>未完成结果 · {p.workflow.pendingOutput.stage}</summary><p>{p.workflow.pendingOutput.reason}。已保留正式章节，可续跑重试。</p><pre>{p.workflow.pendingOutput.text}</pre></details>}{!!p.workflow?.logs.length && <details className="auto-details"><summary>阶段日志（{p.workflow.logs.length}）</summary><ol className="workflow-logs">{p.workflow.logs.map((l, i) => <li key={`${l.at}-${i}`}><time>{new Date(l.at).toLocaleTimeString()}</time><strong>{l.stage}</strong><span>{l.message}</span></li>)}</ol></details>}{p.workflow?.report && <details className="auto-details"><summary>一致性审查与待确认清单</summary><pre className="workflow-report">{p.workflow.report}</pre></details>}</div>}
    <div className="skill-info">{skill ? <><strong>{skill.name} · {skill.version} · {skill.license}</strong><span>{skill.features.join(' · ')}</span></> : skillError || '正在读取内置技能信息…'}</div>
  </section>
}
