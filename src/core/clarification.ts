import type { Project, ClarificationQuestion } from '../shared/types'
export function clarificationSignature(p:Project, questions:ClarificationQuestion[]=p.clarifications?.questions||[]):string {
  const supplements=new Set(p.documents.filter(d=>d.clarificationId).map(d=>d.id))
  const text=JSON.stringify([p.brief,p.documents.filter(d=>!d.clarificationId).map(d=>[d.id,d.name,d.text,d.pages?.map(page=>[page.page,page.text]),d.hash,d.role,d.included]),p.facts.filter(f=>!supplements.has(f.sourceId)).map(f=>[f.id,f.text,f.sourceId,f.quote,f.page,f.verification,f.sourceRole]),questions.map(q=>[q.id,q.question,q.sourceFactIds,q.answer,q.origin])])
  let a=2166136261,b=2246822507
  for(let i=0;i<text.length;i++){a=Math.imul(a^text.charCodeAt(i),16777619);b=Math.imul(b^text.charCodeAt(i),3266489917)}
  return text.length.toString(16)+'-'+(a>>>0).toString(16)+(b>>>0).toString(16)
}
export function currentClarifications(p:Project):boolean {
  const c=p.clarifications
  return !!c&&c.sourceHash===clarificationSignature(p)&&c.questions.every(q=>!q.answer||p.documents.some(d=>d.clarificationId===q.id&&d.included!==false&&d.text===`问题：${q.question}\n答复：${q.answer}`&&p.facts.some(f=>f.sourceId===d.id&&f.text===q.answer&&f.quote===d.text&&f.verification==='matched')))
}
