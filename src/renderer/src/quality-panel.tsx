import { useEffect, useMemo, useRef, useState } from 'react'
import type { DraftKind, Project } from '../../shared/types'
import { assessQuality } from '../../core/quality'
import { usableFacts } from '../../core/evidence'
import { Modal } from './components'
import './quality-panel.css'

type Props = {
  project: Project; busy: boolean
  onAnswer: (answers: { id: string; answer: string }[], sourceHash: string) => Promise<void>
  onConfirm: (fingerprint: string) => Promise<void>
  onReview?: () => void
  onNavigate: (kind?: DraftKind) => void
}
const reviewLabels = { needs_clarification: '需补充技术信息', needs_revision: '需修订', awaiting_review: '待人工复核', human_confirmed: '已人工确认' }
const processLabels = { running: '流程进行中', completed: '流程已完成', failed: '流程失败', cancelled: '流程已取消', paused: '流程已暂停', awaiting_input: '流程等待补充' }
const kindLabels = { claims: '权利要求书', specification: '说明书', abstract: '摘要' }
function snapshot(project: Project) {
  // Include actual source text: imported hashes can lag behind local edits.
  const signature = JSON.stringify([project.id, project.brief, project.documents.map(d => [d.id, d.hash, d.text, d.pages, d.role, d.included]), project.facts, project.clarifications])
  return { project, signature, sourceHash: project.clarifications?.sourceHash || '', answers: Object.fromEntries((project.clarifications?.questions || []).map(q => [q.id, q.answer || ''])) }
}
function RetainedOutput({ item, onError }: { item: NonNullable<Project['rejectedOutputs']>[number]; onError: (error: string) => void }) {
  const [open, setOpen] = useState(false)
  return <details onToggle={e => setOpen(e.currentTarget.open)} className="quality-retained"><summary>{item.stage} · {item.reason}</summary>{open && <><button className="text-button" type="button" onClick={() => navigator.clipboard.writeText(item.text).catch(() => onError('复制失败，可在下方原文中选择并复制。'))}>复制保留原文</button><pre tabIndex={0}>{item.text}</pre></>}</details>
}
export function QualityPanel({ project, busy, onAnswer, onConfirm, onNavigate, onReview }: Props) {
  const assessment = useMemo(() => assessQuality(project), [project])
  const current = useMemo(() => snapshot(project), [project])
  const [editor, setEditor] = useState(current)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const [confirmation, setConfirmation] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const latestProject = useRef(project.id)
  latestProject.current = project.id
  useEffect(() => {
    if (editor.project.id !== project.id) {
      setEditor(current); setDirty(false); setError(''); setNotice(''); setConfirmation(null); setChecked(false); setPending(false)
    } else if (!dirty && editor.signature !== current.signature) setEditor(current)
  }, [current, dirty, editor.project.id, editor.signature, project.id])
  const stale = editor.signature !== current.signature
  const questions = editor.project.clarifications?.questions || []
  const unresolved = questions.filter(q => !q.answer?.trim())
  const changed = questions.some(q => (editor.answers[q.id] || '').trim() !== (q.answer || '').trim())
  const locked = busy || pending || editor.project.id !== project.id
  const canAnswer = !locked && !stale && questions.length > 0 && changed && questions.every(q => editor.answers[q.id]?.trim())
  const currentUnresolved = project.clarifications?.questions.some(q => !q.answer?.trim())
  const factsUsable = project.facts.length > 0 && usableFacts(project).length === project.facts.length
  const factsConfirmed = factsUsable && project.facts.every(fact => fact.confirmed)
  const canConfirm = !locked && !dirty && !currentUnresolved && !project.workflow?.pendingOutput && factsConfirmed && !assessment.issues.some(i => i.level === 'error') && assessment.status === 'awaiting_review'
  async function submitAnswers() {
    if (!canAnswer) return
    const projectId = project.id
    setPending(true); setError(''); setNotice('')
    try {
      await onAnswer(questions.map(q => ({ id: q.id, answer: editor.answers[q.id].trim() })), editor.sourceHash)
      if (latestProject.current === projectId) { setDirty(false); setNotice('补充信息已提交，后续状态以任务结果为准。') }
    } catch (e) { if (latestProject.current === projectId) setError(e instanceof Error ? e.message : '提交失败，请重试；填写内容已保留。') }
    finally { if (latestProject.current === projectId) setPending(false) }
  }
  async function confirm() {
    if (!canConfirm || !checked || confirmation !== assessment.fingerprint) return
    const projectId = project.id
    setPending(true); setError('')
    try { await onConfirm(confirmation); if (latestProject.current === projectId) { setConfirmation(null); setChecked(false) } }
    catch (e) { if (latestProject.current === projectId) setError(e instanceof Error ? e.message : '确认失败，请重新核对当前版本后重试。') }
    finally { if (latestProject.current === projectId) setPending(false) }
  }
  const blockedConfirmation = confirmation !== null && confirmation !== assessment.fingerprint
  return <section className="panel quality-panel" aria-label="内容质量与人工复核">
    <header className="quality-heading"><div><span className="eyebrow">CONTENT QUALITY</span><h2>内容质量与人工复核</h2><p>流程完成表示生成步骤结束；稿件仍需核对技术事实、保护范围与附图。</p></div><span className={`quality-state ${assessment.status}`} role="status">{reviewLabels[assessment.status]}</span></header>
    <div className="quality-process"><strong>执行状态</strong><span>{project.workflow ? processLabels[project.workflow.job.status] : '尚无自动成稿任务'}</span>{project.workflow && <span>{project.workflow.job.stage}</span>}</div>
    {assessment.status === 'human_confirmed' && <p className="quality-confirmed">已核对当前版本{assessment.humanConfirmedAt ? ` · ${new Date(assessment.humanConfirmedAt).toLocaleString()}` : ''}。正文、材料或附图变化后需重新复核。</p>}
    {!!questions.length && <form className="quality-questions" onSubmit={e => { e.preventDefault(); void submitAnswers() }}><h3>补充技术信息</h3><p>请依据真实技术方案填写。补充回答不会自动确认技术事实，也不代表已完成人工复核。</p>
      {stale && <div className="quality-stale" role="alert"><strong>材料或澄清问题已变化，当前填写内容已保留，暂不能提交。</strong><p>请先复制需要保留的答案，再加载当前问题并重新核对。</p><button className="button secondary small" type="button" disabled={locked} onClick={() => { setEditor(current); setDirty(false); setError(''); setNotice('') }}>加载当前问题（清空本地答案）</button></div>}
      {questions.map((q, index) => <article className="quality-question" key={q.id}><label htmlFor={`quality-answer-${index}`}><strong>{index + 1}. {q.question}</strong></label><div className="quality-origin">{q.answer?.trim() ? q.origin === 'mcp' ? 'MCP 客户端补充' : q.origin === 'user' ? '用户补充' : '已保存补充（来源未记录）' : project.sourceAudit?.findings.some(f=>f.questionId===q.id)?'AI推断待确认':'待补充'}</div>
        {q.sourceFactIds.map(id => { const fact = editor.project.facts.find(f => f.id === id); return fact ? <div className="quality-source" key={id}><span>{editor.project.documents.find(d => d.id === fact.sourceId)?.name || (fact.sourceId === 'brief' ? '用户技术构思' : fact.sourceId === 'manual' ? '手动事实' : `来源 ${fact.sourceId}`)}{fact.page ? ` · 第 ${fact.page} 页` : ''}</span><p>{fact.text}</p><blockquote>{fact.quote || '尚无来源摘录'}</blockquote></div> : <p className="quality-source" key={id}>关联事实 {id} 已不存在，请重新核对来源。</p> })}
        <textarea id={`quality-answer-${index}`} aria-label={`问题 ${index + 1} 的补充回答`} rows={3} disabled={locked} value={editor.answers[q.id] || ''} placeholder="填写实际技术细节；不确定时请明确说明" onChange={e => { setEditor({ ...editor, answers: { ...editor.answers, [q.id]: e.target.value } }); setDirty(true); setNotice('') }} />
      </article>)}
      <div className="quality-actions"><button className="button primary" type="submit" disabled={!canAnswer}>提交补充并继续</button><span>{unresolved.length ? `${unresolved.length} 个问题待补充；请完整填写后提交。` : '可修改已保存的回答后重新提交。'}</span></div>
    </form>}
    {!!project.clarificationHistory?.length && <details><summary>已归档的旧澄清答复（{project.clarificationHistory.length}批）</summary><p>原始资料或关联事实变化后，旧答复不再用于新稿；需重新运行并核对澄清。</p>{project.clarificationHistory.slice(-3).map((batch,index)=><div key={index}>{batch.questions.map(q=><p key={q.id}>{q.question}：{q.answer || '未答复'}</p>)}</div>)}</details>}
    {onReview && <div className="quality-actions"><button className="button secondary" type="button" disabled={locked || !!currentUnresolved || dirty || !Object.values(project.drafts).every(t=>t.trim())} onClick={onReview}>重新复核并修正当前稿件</button><span>调用已配置的模型；仅修正有据内容，保留原版本。</span></div>}
    {project.qualityReport && <details><summary>最近一致性复核报告</summary><pre>{project.qualityReport}</pre></details>}
    <div className="quality-findings"><h3>检查结果（{assessment.issues.length}）</h3>{!assessment.issues.length && <p>当前自动检查未发现问题，仍需人工核对。</p>}{assessment.issues.map((issue, index) => <article className={`quality-issue ${issue.level}`} key={`${issue.code}-${index}`}><strong><span>{issue.level === 'error' ? '需处理' : issue.level === 'warning' ? '需留意' : '提示'}</span>{issue.title}</strong><p>{issue.detail}</p><button className="text-button" type="button" disabled={locked} onClick={() => onNavigate(issue.kind)}>查看{issue.kind ? kindLabels[issue.kind] : '来源与事实'}{issue.location ? ` · ${issue.location}` : ''}</button></article>)}</div>
    <div className="quality-actions"><button className="button secondary" type="button" disabled={!canConfirm} onClick={() => { setConfirmation(assessment.fingerprint); setChecked(false); setError('') }}>确认已核对当前稿件</button><span>{!factsUsable ? '请先在事实核验中处理不可用事实。' : !factsConfirmed ? '请先逐条核对并确认技术事实。' : currentUnresolved || dirty ? '请先提交并处理补充信息。' : project.workflow?.pendingOutput ? '请先处理未完成结果。' : assessment.issues.some(i => i.level === 'error') ? '请先处理检查错误。' : '确认仅适用于当前版本。'}</span></div>
    {!!project.rejectedOutputs?.length && <details className="quality-rejected"><summary>保留的未通过结果（{project.rejectedOutputs.length}）</summary><p>最近 5 条；完整记录保留在项目中，未覆盖正式稿件。</p>{project.rejectedOutputs.slice(-5).reverse().map(item => <RetainedOutput key={item.id} item={item} onError={setError} />)}</details>}
    {error && <p className="form-error quality-message" role="alert">{error}</p>}{notice && <p className="quality-message" role="status">{notice}</p>}
    {confirmation !== null && <Modal title="我已核对当前稿件" subtitle="人工复核确认" onClose={() => { if (!pending) { setConfirmation(null); setChecked(false) } }}><div className="quality-confirm-dialog"><p>请核对当前权利要求、说明书、摘要、技术事实及实际附图。确认会记录当前版本；任何相关内容变化后需要重新复核。此记录不构成授权，也不保证专利授权或法律结论。</p><label className="inline-checkbox"><input type="checkbox" checked={checked} disabled={locked || blockedConfirmation} onChange={e => setChecked(e.target.checked)} />我已核对当前稿件</label>{blockedConfirmation && <p role="alert" className="form-error">稿件已变化，请关闭后重新核对当前版本。</p>}<div className="button-row"><button className="button secondary" type="button" disabled={pending} onClick={() => setConfirmation(null)}>返回核对</button><button className="button primary" type="button" disabled={!checked || !canConfirm || blockedConfirmation} onClick={() => void confirm()}>记录当前版本确认</button></div></div></Modal>}
  </section>
}
