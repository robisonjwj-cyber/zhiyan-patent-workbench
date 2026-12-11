import { it, expect, afterEach } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { createProject } from '../src/core/project'
import { PatentService } from '../src/main/service'
import { ProjectStore } from '../src/main/store'
const roots:string[]=[]
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})))})
const statement='不沿用上一次有效值替代本次采样。'
async function fixture(options:{missingAudit?:boolean;badSource?:boolean;automatic?:boolean;dropOnVerify?:boolean;warningOnly?:boolean;sameCorrection?:boolean;warningWording?:string}={}){
  const root=await mkdtemp(join(tmpdir(),'zhiyan-source-contract-'));roots.push(root)
  const store=new ProjectStore(join(root,'projects')),prompts:string[]=[]
  const p=createProject('来源归属回归','控制器采集温度；无效采样时保持告警状态。')
  p.facts=[{id:'source',sourceId:'brief',text:p.brief,quote:p.brief,verification:'matched',confirmed:false}];p.draftMode='automatic'
  if(!options.automatic)p.drafts={claims:'1. 一种采样方法，控制器采集温度。',specification:'## 技术领域\n温度采样。\n## 背景技术\n未查新。\n## 发明内容\n控制器采集温度。\n## 具体实施方式\n'+p.brief+statement,abstract:'一种控制器采集温度的方法。'}
  await store.save(p)
  const model:NonNullable<ConstructorParameters<typeof PatentService>[0]['model']>=async(_s,_k,prompt)=>{
    prompts.push(prompt);const stage=/\[STAGE:([^\]]+)\]/.exec(prompt)![1]
    const data=()=>JSON.parse(prompt.split('案件数据：\n')[1].split('\n')[0])
    const answered=()=>data().clarificationAnswers?.some((q:{answer:string})=>q.answer.includes('不加入排除性特征'))
    let text='控制器采集温度。'
    if(stage==='extraction'){const seg=JSON.parse(prompt.split('[SEGMENTS]\n')[1].split('\n')[0])[0];text=JSON.stringify({facts:[{text:seg.text,segmentId:seg.id}]})}
    if(stage==='analysis')text=JSON.stringify({titles:['温度采样方法','告警保持方法','温度采集方法'].map(title=>({title,rationale:'披露'}))})
    if(stage==='clarify')text='{"questions":[]}'
    if(stage==='claims')text='1. 一种采样方法，控制器采集温度。'
    if(stage==='figurePlan')text='{"figures":[]}'
    if(stage==='embodiments')text='控制器采集温度；无效采样时保持告警状态。'+(answered()?'':statement)
    if(stage==='abstract')text='一种控制器采集温度的方法。'
    if(['review','verifyConsistency','repairConsistency'].includes(stage))text=JSON.stringify({summary:'核对原文与AI解释',issues:options.warningOnly?[{kind:'specification',level:'warning',detail:options.warningWording||'该表述是机器推断，原文未明确记载该排除性特征'}]:[],corrections:options.sameCorrection?{specification:p.drafts.specification}:options.dropOnVerify&&stage==='review'?{abstract:'本方案公开一种温度采集方法。'}:{},...(!options.missingAudit?{sourceFindings:options.warningOnly||answered()||(options.dropOnVerify&&stage==='verifyConsistency')?[]:[{kind:'specification',statement,reason:'原始披露只给出无效采样保持告警，没有明确排除沿用上次值的实现。',sourceFactIds:options.badSource?['made-up']:data().facts.slice(0,1).map((f:{id:string})=>f.id)}]}:{})})
    return{text,citations:[],inputTokens:1,outputTokens:1}
  }
  return{service:new PatentService({store,dataRoot:root,settings:{get:async()=>({baseUrl:'https://test.invalid',model:'fixture',protocol:'chat',maxTokens:64000,hasKey:true}),key:async()=>'fixture'},model}),store,p,prompts}
}
it('marks an unsupported categorical statement, shows its source and requires an attributed answer before confirmation',async()=>{
  const {service,store,p}=await fixture();const j=await service.startTask(p.id,'review');expect((await service.waitForTask(j.id)).status).toBe('awaiting_input')
  let saved=await store.load(p.id);expect(saved.drafts.specification).toContain('【AI推断待确认：'+statement+'】')
  expect(saved.clarifications?.questions[0].question).toContain('原文');expect(saved.clarifications?.questions[0].sourceFactIds).toEqual(['source'])
  saved.facts.forEach(f=>f.confirmed=true);saved=await service.saveProject(saved)
  await expect(service.confirmQuality(p.id,saved.quality!.fingerprint)).rejects.toThrow()
  const zip=await JSZip.loadAsync(await readFile(await service.exportDraft(saved)));expect(await zip.file('word/document.xml')!.async('string')).toContain('AI推断待确认')
})
it('keeps requirements through inference confirmation and regenerates from the actual answer, not from the AI guess',async()=>{
  const {service,store,p,prompts}=await fixture({automatic:true});const requirements='禁止添加无线模块，最多2张图。'
  let j=await service.startWorkflow(p.id,{instructions:requirements});expect((await service.waitForTask(j.id)).status).toBe('awaiting_input')
  let saved=await store.load(p.id);saved=await service.answerClarifications(p.id,saved.clarifications!.questions.map(q=>({id:q.id,answer:'不加入排除性特征，只保留原文的无效采样保持告警状态。'})),saved.clarifications!.sourceHash,'mcp')
  j=await service.startWorkflow(p.id,{resume:true});expect((await service.waitForTask(j.id)).status).toBe('completed')
  saved=await store.load(p.id);expect(saved.drafts.specification).not.toContain(statement);expect(saved.facts.every(f=>!f.confirmed)).toBe(true)
  expect(saved.workflow).toHaveProperty('instructions',requirements);expect(prompts.every(text=>text.includes(requirements))).toBe(true)
  expect(saved.quality?.issues.some(i=>i.code.startsWith('source-audit')&&i.level==='error')).toBe(false)
})
it.each([{missingAudit:true},{badSource:true}])('does not silently pass a missing or fabricated source audit: %j',async options=>{
  const {service,store,p,prompts}=await fixture(options);const j=await service.startTask(p.id,'review');expect((await service.waitForTask(j.id)).status).toBe('failed')
  const saved=await store.load(p.id);expect(saved.drafts).toEqual(p.drafts);expect(prompts).toHaveLength(2);expect(saved.quality?.status).toBe('needs_revision')
})
it('does not allow a stale client to erase inference findings or bypass them by removing the visible marker',async()=>{
  const {service,store,p}=await fixture();const j=await service.startTask(p.id,'review');await service.waitForTask(j.id)
  const saved=await store.load(p.id)
  saved.sourceAudit=undefined;saved.clarifications=undefined;saved.drafts.specification=saved.drafts.specification.replace('【AI推断待确认：'+statement+'】',statement)
  saved.facts.forEach(f=>f.confirmed=true)
  const updated=await service.saveProject(saved)
  expect(updated.sourceAudit?.findings).toHaveLength(1);expect(updated.clarifications?.questions).toHaveLength(1)
  expect(updated.quality?.issues.some(i=>i.code==='source-audit-stale')).toBe(true)
  await expect(service.confirmQuality(updated.id,updated.quality!.fingerprint)).rejects.toThrow()
})

it('cannot drop an identified important inference merely because a later verifier omits it while its sentence remains',async()=>{
  const {service,store,p}=await fixture({dropOnVerify:true});const j=await service.startTask(p.id,'review')
  expect((await service.waitForTask(j.id)).status).toBe('awaiting_input')
  expect((await store.load(p.id)).drafts.specification).toContain('【AI推断待确认：'+statement+'】')
})

it('does not silently accept a source inference placed only in generic warnings without a located finding',async()=>{
  const {service,store,p}=await fixture({warningOnly:true});const j=await service.startTask(p.id,'review')
  expect((await service.waitForTask(j.id)).status).toBe('failed');expect((await store.load(p.id)).quality?.status).toBe('needs_revision')
})

it.each([{sameCorrection:true},{warningWording:'该确定性排除特征没有原文支持，需要用户确认'}])('cannot hide unlocated source warnings behind unchanged corrections or alternate wording: %j',async extra=>{
  const {service,store,p}=await fixture({warningOnly:true,...extra});const j=await service.startTask(p.id,'review')
  expect((await service.waitForTask(j.id)).status).toBe('failed');expect((await store.load(p.id)).quality?.status).toBe('needs_revision')
})
