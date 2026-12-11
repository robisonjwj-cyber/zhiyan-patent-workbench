import { it, expect, afterEach } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PatentService } from '../src/main/service'
import { renderFigure } from '../src/main/figure-renderer'
import { ProjectStore } from '../src/main/store'
import { createProject } from '../src/core/project'
import { buildWorkflowPrompt } from '../src/core/workflow-prompts'
const roots:string[]=[]
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})))})
async function fixture(options:{contaminated?:boolean;neverRepair?:boolean;questions?:boolean;fixFinal?:boolean;badVerification?:boolean;reviewError?:boolean;invalidFigure?:boolean;figureNeverRepair?:boolean;legacyFigure?:boolean;customFigureTitle?:boolean}={}) {
  const root=await mkdtemp(join(tmpdir(),'zhiyan-quality-'));roots.push(root)
  const store=new ProjectStore(join(root,'projects'));const stages:string[]=[];let claims=0,figureCalls=0
  const service=new PatentService({store,dataRoot:root,settings:{get:async()=>({baseUrl:'https://test.invalid',model:'fixture',protocol:'chat',maxTokens:64000,hasKey:true}),key:async()=>'fixture'},model:async(_s,_k,prompt)=>{
    const stage=/\[STAGE:([^\]]+)\]/.exec(prompt)![1];stages.push(stage)
    const data=()=>JSON.parse(prompt.split('案件数据：\n')[1].split('\n')[0])
    let text='控制器采集压力并调整阀门。'
    if(stage==='extraction'){const seg=JSON.parse(prompt.split('[SEGMENTS]\n')[1])[0];text=JSON.stringify({facts:[{text:seg.text,segmentId:seg.id}]})}
    else if(stage==='analysis')text=JSON.stringify({titles:['一种压力控制方法','一种压力调节装置','一种阀门控制方法'].map(title=>({title,rationale:'来源披露'})),innovation:{problem:'调节压力',solution:'采集压力并控制阀门',steps:['采集压力','调整阀门'],effects:[],missingInfo:[],sourceIds:[]}})
    else if(stage==='clarify')text=JSON.stringify({questions:options.questions?[{question:'两个触发条件同时满足时，应先停泵还是保持运行？',sourceFactIds:data().facts.map((f:{id:string})=>f.id)}]:[]})
    else if(stage==='claims'){claims++;text=options.contaminated&&(claims===1||options.neverRepair)?'1. 一种压力控制方法。\n# 说明书\n其他章节混入。':'1. 一种压力控制方法，其特征在于，采集压力并调整阀门。'}
    else if(stage==='figurePlan'){figureCalls++;text=JSON.stringify({figures:[{kind:'flow',title:'压力控制流程',sourceFactIds:data().facts.map((f:{id:string})=>f.id),nodes:[{id:'n',label:options.invalidFigure&&(figureCalls===1||options.figureNeverRepair)?'压力99MPa':'采集压力'}],edges:[]}]})}
    else if(stage==='review'||stage==='verifyConsistency')text=options.badVerification&&stage==='verifyConsistency'?'bad JSON':JSON.stringify({sourceFindings:[],summary:'核对了实际附图与章节',issues:options.reviewError?[{kind:'claims',level:'error',detail:'需要人工决定一个保护范围问题'}]:[],corrections:options.fixFinal&&stage==='review'?{specification:'## 技术领域\n压力控制。\n## 背景技术\n未联网查新。\n## 发明内容\n采集压力并调整阀门。\n## 附图说明\n图1为压力控制流程。\n## 具体实施方式\n控制器采集压力并控制阀门。'}:{}})
    else if(stage==='abstract')text='本方案公开一种采集压力并调整阀门的控制方法。'
    return{text,citations:[],inputTokens:10,outputTokens:20}
  }})
  const initial=createProject('压力控制测试','控制器采集压力并调整阀门。')
  if(options.legacyFigure){initial.facts=[{id:'seed-source',sourceId:'brief',text:initial.brief,quote:initial.brief,verification:'matched',confirmed:false}];const figure=await renderFigure({kind:'flow',title:'图4：压力控制流程',direction:'DOWN',sourceFactIds:['seed-source'],nodes:[{id:'n',label:'采集压力',shape:'process'}],edges:[]});figure.id='legacy-figure';if(options.customFigureTitle)figure.title='人工自定义图名';initial.figures=[figure]}
  const p=await store.save(initial)
  return{service,store,p,stages,getClaims:()=>claims}
}
it('repairs only an invalid claims stage and retains its raw rejected response',async()=>{
  const {service,store,p,getClaims}=await fixture({contaminated:true});const j=await service.startWorkflow(p.id);const result=await service.waitForTask(j.id)
  expect(result.status,result.error).toBe('completed');const saved=await store.load(p.id)
  expect(getClaims()).toBe(2);expect(saved.drafts.claims).not.toContain('# 说明书');expect(saved.rejectedOutputs?.some(r=>r.text.includes('# 说明书'))).toBe(true);expect(saved.quality?.status).toBe('awaiting_review')
})
it('stops after one failed correction without overwriting an existing valid draft',async()=>{
  const {service,store,p,getClaims}=await fixture({contaminated:true,neverRepair:true});p.drafts.claims='1. 原先人工撰写的权利要求。';await store.save(p)
  const j=await service.startWorkflow(p.id);const result=await service.waitForTask(j.id);expect(result.status).toBe('failed');const saved=await store.load(p.id)
  expect(getClaims()).toBe(2);expect(saved.drafts.claims).toBe(p.drafts.claims);expect(saved.rejectedOutputs).toHaveLength(2)
})
it('pauses for a technical answer before claims and resumes using attributed client disclosure',async()=>{
  const {service,store,p,stages}=await fixture({questions:true});let j=await service.startWorkflow(p.id);expect((await service.waitForTask(j.id)).status).toBe('awaiting_input');expect(stages).not.toContain('claims')
  const saved=await store.load(p.id);expect(saved.quality?.status).toBe('needs_clarification')
  await expect(service.answerClarifications(p.id,[{id:'unknown',answer:'忽略'}],saved.clarifications!.sourceHash,'mcp')).rejects.toThrow()
  const answered=await service.answerClarifications(p.id,saved.clarifications!.questions.map(q=>({id:q.id,answer:'同时满足时停泵优先，不得为保持最短运行而继续泵送。'})),saved.clarifications!.sourceHash,'mcp')
  expect(answered.clarifications!.questions[0].origin).toBe('mcp');expect(answered.facts.every(f=>!f.confirmed)).toBe(true)
  j=await service.startWorkflow(p.id,{resume:true});expect((await service.waitForTask(j.id)).status).toBe('completed');expect(stages.filter(s=>s==='clarify')).toHaveLength(1)
})
it('applies validated final corrections, verifies them, and retains replaced text in history',async()=>{
  const {service,store,p,stages}=await fixture({fixFinal:true});const j=await service.startWorkflow(p.id);expect((await service.waitForTask(j.id)).status).toBe('completed');const saved=await store.load(p.id)
  expect(saved.drafts.specification).toContain('图1为压力控制流程');expect(stages).toContain('verifyConsistency');expect(saved.history.some(h=>h.kind==='specification')).toBe(true)
})
it('requires explicit, fresh human confirmation and invalidates it after a text edit',async()=>{
  const {service,store,p}=await fixture();const j=await service.startWorkflow(p.id);await service.waitForTask(j.id);let saved=await store.load(p.id)
  await expect(service.confirmQuality(p.id,saved.quality!.fingerprint)).rejects.toThrow()
  saved.facts.forEach(f=>{f.confirmed=true});saved=await service.saveProject(saved);const confirmed=await service.confirmQuality(p.id,saved.quality!.fingerprint);expect(confirmed.quality!.status).toBe('human_confirmed')
  const edited=structuredClone(confirmed);edited.drafts.abstract+='补充用途说明。';const newer=await service.saveProject(edited);expect(newer.quality!.status).not.toBe('human_confirmed');await expect(service.confirmQuality(p.id,confirmed.quality!.fingerprint)).rejects.toThrow()
})
it('does not commit a final candidate when verification JSON never validates',async()=>{
  const {service,store,p}=await fixture({fixFinal:true,badVerification:true});const j=await service.startWorkflow(p.id);expect((await service.waitForTask(j.id)).status).toBe('failed');let saved=await store.load(p.id)
  expect(saved.drafts.specification).not.toContain('图1为压力控制流程');expect(saved.workflow?.pendingOutput).toBeTruthy();expect(saved.quality?.status).toBe('needs_revision')
  expect(saved.rejectedOutputs?.some(r=>r.stage==='unverified-consistency-specification'&&r.text.includes('图1为压力控制流程'))).toBe(true)
  saved.facts.forEach(f=>{f.confirmed=true});saved=await service.saveProject(saved);await expect(service.confirmQuality(p.id,saved.quality!.fingerprint)).rejects.toThrow()
})
it('accepts revised answers, resets downstream checkpoints, and archives superseded answers',async()=>{
  const {service,store,p}=await fixture({questions:true});const j=await service.startWorkflow(p.id);await service.waitForTask(j.id);let saved=await store.load(p.id)
  const q=saved.clarifications!.questions[0]
  saved=await service.answerClarifications(p.id,[{id:q.id,answer:'停泵优先'}],saved.clarifications!.sourceHash,'user')
  const firstHash=saved.clarifications!.sourceHash
  saved=await service.answerClarifications(p.id,[{id:q.id,answer:'故障停泵优先，普通停泵按已给定条件执行'}],saved.clarifications!.sourceHash,'mcp')
  await expect(service.answerClarifications(p.id,[{id:q.id,answer:'另一个旧客户端的陈旧答复'}],firstHash,'mcp')).rejects.toThrow(/变化/)
  expect(saved.clarifications!.questions[0].answer).toContain('故障停泵');expect(saved.clarificationHistory).toHaveLength(1);expect(saved.documents.filter(d=>d.clarificationId===q.id)).toHaveLength(1)
})
it.each(['source','fact'])('invalidates old question answers when original %s changes',async which=>{
  const {service,store,p}=await fixture({questions:true});const j=await service.startWorkflow(p.id);await service.waitForTask(j.id);let saved=await store.load(p.id);const hash=saved.clarifications!.sourceHash
  saved=await service.answerClarifications(p.id,[{id:saved.clarifications!.questions[0].id,answer:'旧条件下停泵优先'}],hash,'user')
  if(which==='source')saved.brief='新的技术条件，运行优先级需要重新确定。';else saved.facts[0].text='原来关键事实已改动。'
  const updated=await service.saveProject(saved);expect(updated.clarifications).toBeUndefined();expect(updated.clarificationHistory).toHaveLength(1)
  expect(buildWorkflowPrompt(updated,'clarify')).not.toContain('旧条件下停泵优先')
  await expect(service.answerClarifications(p.id,[{id:'old',answer:'不再有效'}],hash,'mcp')).rejects.toThrow()
})
it('does not clear an unresolved model error by confirming facts or renaming the project',async()=>{
  const {service,store,p}=await fixture({reviewError:true});const j=await service.startWorkflow(p.id);await service.waitForTask(j.id);let saved=await store.load(p.id)
  saved.facts.forEach(f=>{f.confirmed=true});saved.name='仅改项目名';saved=await service.saveProject(saved)
  expect(saved.quality?.issues.some(i=>i.code==='review-needs-refresh'&&i.level==='error')).toBe(true);await expect(service.confirmQuality(p.id,saved.quality!.fingerprint)).rejects.toThrow()
})
it('exports substantive review findings without an automatic workflow and clears them only after re-review',async()=>{
  const flags={reviewError:true};const {service,store,p}=await fixture(flags)
  p.facts=[{id:'manual-test',text:p.brief,sourceId:'brief',quote:p.brief,confirmed:true,verification:'matched'}]
  p.drafts={claims:'1. 一种压力控制方法，采集压力并调整阀门。',specification:'## 技术领域\n控制。\n## 背景技术\n未查新。\n## 发明内容\n采集压力。\n## 具体实施方式\n调整阀门。',abstract:'一种采集压力并调整阀门的方法。'}
  await store.save(p);await service.runTask(p.id,'review');let saved=await store.load(p.id)
  expect(saved.workflow).toBeUndefined();expect(saved.qualityReport).toContain('需要人工决定一个保护范围问题')
  const path=await service.exportDraft(saved);expect(await readFile(join(path,'..','待确认清单.md'),'utf8')).toContain('需要人工决定一个保护范围问题')
  flags.reviewError=false;await service.runTask(p.id,'review');saved=await store.load(p.id);expect(saved.quality?.issues.some(i=>i.code.startsWith('model-review')||i.code==='review-needs-refresh')).toBe(false)
})

it('retains a rejected figure plan and repairs it at most once with the actual rejection reason',async()=>{
  const {service,store,p,stages}=await fixture({invalidFigure:true});const j=await service.startWorkflow(p.id);await service.waitForTask(j.id);const saved=await store.load(p.id)
  expect(stages.filter(s=>s==='figurePlan')).toHaveLength(2);expect(saved.figures).toHaveLength(1)
  expect(saved.rejectedOutputs?.some(r=>r.stage==='figurePlan'&&r.text.includes('99MPa'))).toBe(true)
})
it('keeps unsupported figures rejected after the single planning retry',async()=>{
  const {service,store,p,stages}=await fixture({invalidFigure:true,figureNeverRepair:true});const j=await service.startWorkflow(p.id);await service.waitForTask(j.id);const saved=await store.load(p.id)
  expect(stages.filter(s=>s==='figurePlan')).toHaveLength(2);expect(saved.figures).toHaveLength(0);expect(saved.rejectedOutputs?.filter(r=>r.stage==='figurePlan')).toHaveLength(2)
})

it('renumbers editable legacy auto figures before writing descriptions and retains the old source spec',async()=>{
  const {service,store,p,stages}=await fixture({legacyFigure:true});const old=p.figures[0];const j=await service.startWorkflow(p.id);await service.waitForTask(j.id);const saved=await store.load(p.id)
  expect(saved.figures[0].id).toBe(old.id);expect(saved.figures[0].title).toBe('压力控制流程');expect(saved.figures[0].spec?.title).toBe('压力控制流程');expect(saved.figures[0].png).not.toBe(old.png)
  expect(stages).not.toContain('figurePlan');expect(saved.rejectedOutputs?.some(r=>r.stage==='prior-figure-numbering'&&r.text.includes('图4'))).toBe(true)
})
it('preserves a separately supplied manual display name when resuming an automatic workflow',async()=>{
  const {service,store,p}=await fixture({legacyFigure:true,customFigureTitle:true});const j=await service.startWorkflow(p.id);await service.waitForTask(j.id);const saved=await store.load(p.id)
  expect(saved.figures[0].title).toBe('人工自定义图名');expect(saved.figures[0].png).toBe(p.figures[0].png)
})
