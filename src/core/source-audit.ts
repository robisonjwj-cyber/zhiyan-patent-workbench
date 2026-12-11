import { z } from 'zod'
import type { Project, SourceFinding } from '../shared/types'
import { uid, recordDraft } from './project'
import { usableFacts } from './evidence'
import { sourceAuditFingerprint } from './quality'
import { clarificationSignature } from './clarification'

export const sourceFindingSchema=z.object({kind:z.enum(['claims','specification','abstract']),statement:z.string().trim().min(1).max(1000),sourceFactIds:z.array(z.string().min(1)).max(200),reason:z.string().trim().min(1).max(1000)}).strict()

export function validateSourceFindings(value:unknown,p:Project):SourceFinding[]{
  const rows=z.array(sourceFindingSchema).max(50).parse(value),ids=new Set(usableFacts(p).map(f=>f.id)),seen=new Set<string>()
  return rows.filter(item=>{
    if(item.statement.includes('\n')||!p.drafts[item.kind].includes(item.statement))throw new Error('推断标记必须逐字定位到当前对应正文中的单句，不得改写或虚构摘录')
    if(item.sourceFactIds.some(id=>!ids.has(id)))throw new Error('推断标记引用了未知或不可用的来源事实')
    const key=item.kind+'|'+item.statement;if(seen.has(key))return false;seen.add(key);return true
  }).map(item=>({...item,sourceFactIds:[...new Set(item.sourceFactIds)]}))
}

export function recordSourceAudit(p:Project,findings:SourceFinding[]):boolean{
  const oldQuestions=p.clarifications?.questions||[]
  const pending=findings.map(f=>({finding:f,existing:p.sourceAudit?.findings.find(old=>old.kind===f.kind&&old.statement===f.statement&&oldQuestions.some(q=>q.id===old.questionId&&!q.answer?.trim()))}))
  if(oldQuestions.length+pending.filter(item=>!item.existing).length>50)throw new Error('累计来源确认问题超过50项，请先处理已有问题或拆分项目，不能省略来源核验')
  const questions=[...oldQuestions],audited:SourceFinding[]=[],texts={...p.drafts}
  for(const {finding,existing} of pending){
    const questionId=existing?.questionId||uid()
    if(!existing)questions.push({id:questionId,question:`【AI推断待确认】现有原文依据尚未确认以下技术表述：\n${finding.statement}\n原因：${finding.reason}\n请说明真实方案、明确确认或更正；不确定时请直说，不能将推断作为既定事实。`,sourceFactIds:finding.sourceFactIds})
    const marker='【AI推断待确认：'+finding.statement+'】'
    if(!texts[finding.kind].includes(marker))texts[finding.kind]=texts[finding.kind].split(finding.statement).join(marker)
    audited.push({...finding,questionId})
  }
  for(const kind of ['claims','specification','abstract'] as const)if(texts[kind]!==p.drafts[kind])recordDraft(p,kind,texts[kind],'来源归属标记前版本')
  if(findings.length)p.clarifications={sourceHash:clarificationSignature(p,questions),questions}
  p.sourceAudit={fingerprint:sourceAuditFingerprint(p),findings:audited}
  return !!findings.length
}
