import { it, expect, afterEach } from 'vitest'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject } from '../src/core/project'
import { ProjectStore } from '../src/main/store'
import { PatentService } from '../src/main/service'
const roots:string[]=[]
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})))})
async function fixture(options:{stillWrong?:boolean;changeClaims?:boolean;oversizeAbstract?:boolean}={}) {
  const original=JSON.parse(await readFile('tests/fixtures/count-consistency-040.json','utf8'))
  const root=await mkdtemp(join(tmpdir(),'zhiyan-count-fix-'));roots.push(root)
  const store=new ProjectStore(join(root,'projects')),stages:string[]=[],prompts:string[]=[]
  const p=createProject('真实计数矛盾回归',original.brief+' 补充定义：无效连续计数达到4后，每次无效采样仍继续加1，不饱和、不清零；只在有效采样时清零。')
  p.draftMode='automatic'
  p.facts=[{id:'source',sourceId:'brief',text:p.brief,quote:p.brief,verification:'matched',confirmed:false}];p.drafts=original.drafts
  await store.save(p)
  let verification=0
  // Keep the actual failed candidate, repairing only its contradictory passages.
  const fixed=original.failedCandidate.replaceAll('披露未明确该计数是继续累加、保持为4还是清零','每次无效采样继续累加').replaceAll('【待补充：无效连续计数达到4后的处理规则】','达到4后仍每次加1，不饱和、不清零。')
  const service=new PatentService({store,dataRoot:root,settings:{get:async()=>({baseUrl:'https://test.invalid',model:'fixture',protocol:'chat',maxTokens:64000,hasKey:true}),key:async()=>'fixture'},model:async(_s,_k,prompt)=>{
    const stage=/\[STAGE:([^\]]+)\]/.exec(prompt)![1];stages.push(stage);prompts.push(prompt)
    let corrections:Record<string,string>={},issues:object[]=[]
    if(stage==='review')corrections={specification:original.failedCandidate}
    if(stage==='verifyConsistency'&&(++verification===1||options.stillWrong))issues=[{kind:'specification',level:'error',detail:original.remainingIssue}]
    if(stage==='repairConsistency')corrections={specification:fixed,...(options.changeClaims?{claims:'1. 一种改变阈值为99℃的控制方法。'}:{}),...(options.oversizeAbstract?{abstract:'字'.repeat(314)}:{})}
    return{text:JSON.stringify({sourceFindings:[],summary:'复核实际计数规则',issues,corrections}),citations:[],inputTokens:10,outputTokens:20}
  }})
  await service.runTask(p.id,'review')
  return{saved:await store.load(p.id),original,fixed,stages,prompts}
}
it('targets the actual remaining count contradiction, verifies again, then commits without changing claims',async()=>{
  const {saved,original,fixed,stages,prompts}=await fixture()
  expect(stages).toEqual(['review','verifyConsistency','repairConsistency','verifyConsistency'])
  expect(prompts.find(p=>p.includes('[STAGE:repairConsistency]'))).toContain(original.remainingIssue)
  expect(saved.drafts.specification).toBe(fixed);expect(saved.drafts.claims).toBe(original.drafts.claims)
  expect(saved.history.some(h=>h.kind==='specification'&&h.text===original.drafts.specification)).toBe(true)
  expect(saved.rejectedOutputs?.some(r=>r.text===original.failedCandidate)).toBe(true)
  expect(saved.quality?.issues.filter(i=>i.level==='error')).toEqual([])
})
it('bounds the extra correction to one attempt and retains the original if contradiction persists',async()=>{
  const {saved,original,stages}=await fixture({stillWrong:true})
  expect(stages.filter(s=>s==='repairConsistency')).toHaveLength(1)
  expect(stages.filter(s=>s==='verifyConsistency')).toHaveLength(2)
  expect(saved.drafts).toEqual(original.drafts);expect(saved.quality?.status).toBe('needs_revision')
  expect(saved.rejectedOutputs?.filter(r=>r.stage==='unverified-consistency-specification')).toHaveLength(2)
})
it('does not adopt a repair that attempts to change the frozen claims',async()=>{
  const {saved,original}=await fixture({changeClaims:true})
  expect(saved.drafts.claims).toBe(original.drafts.claims)
  expect(saved.quality?.status).toBe('needs_revision')
  expect(saved.rejectedOutputs?.some(r=>r.stage==='consistency-claims')).toBe(true)
})

it('does not mistake a rejected overlong proposal for an error in the retained, reverified abstract',async()=>{
  const {saved,original}=await fixture({oversizeAbstract:true})
  expect(saved.drafts.abstract).toBe(original.drafts.abstract)
  expect(saved.rejectedOutputs?.some(r=>r.stage==='consistency-abstract'&&r.text.length===314)).toBe(true)
  expect(saved.quality?.issues.filter(i=>i.level==='error')).toEqual([])
})
