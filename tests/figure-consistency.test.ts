import { it, expect, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject } from '../src/core/project'
import { ProjectStore } from '../src/main/store'
import { PatentService } from '../src/main/service'
import { renderFigure } from '../src/main/figure-renderer'
import type { GraphFigureSpec } from '../src/shared/figure-types'
const roots:string[]=[]
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})))})
async function fixture(options:{invalidParameter?:boolean;verificationFails?:boolean}={}) {
  const root=await mkdtemp(join(tmpdir(),'zhiyan-figure-consistency-'));roots.push(root)
  const store=new ProjectStore(join(root,'projects')),stages:string[]=[]
  const p=createProject('采样流程','控制器启动后等待2秒执行首次采样，以后每隔2秒采样，温度达到60℃时告警。')
  p.facts=[{id:'source',sourceId:'brief',text:p.brief,quote:p.brief,confirmed:false,verification:'matched'}];p.draftMode='automatic'
  p.drafts={claims:'1. 一种采样方法，启动后等待2秒首次采样，以后每隔2秒采样，温度达到60℃告警。',specification:'## 技术领域\n温度采样。\n## 背景技术\n未检索。\n## 发明内容\n控制器采样并告警。\n## 附图说明\n图1为采样流程。\n## 具体实施方式\n启动后等待2秒首次采样，以后每隔2秒采样，温度达到60℃时告警。',abstract:'一种周期采样方法，控制器启动后首次等待2秒，以后每隔2秒采样。'}
  const spec:GraphFigureSpec={kind:'flow',title:'采样流程',direction:'DOWN',sourceFactIds:['source'],nodes:[{id:'first',label:'首次等待2秒',shape:'process'},{id:'sample',label:'采样并判定温度60℃',shape:'decision'},{id:'wait',label:'等待下次2秒采样',shape:'process'}],edges:[{id:'a',source:'first',target:'sample'},{id:'b',source:'sample',target:'wait'},{id:'loop',source:'wait',target:'first'}]}
  p.figures=[await renderFigure(spec)];await store.save(p)
  const fixed=structuredClone(spec);fixed.edges[2].target='sample'
  if(options.invalidParameter)fixed.nodes[1].label='采样并判定温度61℃'
  const service=new PatentService({store,dataRoot:root,settings:{get:async()=>({baseUrl:'https://test.invalid',model:'fixture',protocol:'chat',maxTokens:64000,hasKey:true}),key:async()=>'fixture'},model:async(_s,_k,prompt)=>{
    const stage=/\[STAGE:([^\]]+)\]/.exec(prompt)![1];stages.push(stage)
    if(stage==='verifyConsistency')expect(prompt).toContain('"target":"sample"')
    return{text:JSON.stringify({sourceFindings:[],summary:'核对首次与周期等待',issues:stage==='verifyConsistency'&&options.verificationFails?[{kind:'specification',level:'error',detail:'仍有图文矛盾'}]:[],corrections:{},...(stage==='review'?{figureCorrections:[{figureId:p.figures[0].id,spec:fixed}]}:{})}),citations:[],inputTokens:1,outputTokens:1}
  }})
  await service.runTask(p.id,'review');return{saved:await store.load(p.id),original:p,fixed,stages}
}
it('verifies source-grounded editable figure corrections together with unchanged claims before committing',async()=>{
  const {saved,original,fixed,stages}=await fixture()
  expect(stages).toEqual(['review','verifyConsistency']);expect(saved.figures[0].id).toBe(original.figures[0].id)
  expect(saved.figures[0].spec).toMatchObject(fixed);expect(saved.figures[0].png).not.toBe(original.figures[0].png)
  expect(saved.drafts.claims).toBe(original.drafts.claims);expect(saved.rejectedOutputs?.some(r=>r.stage==='prior-figure-consistency')).toBe(true)
  expect(saved.quality?.issues.filter(i=>i.level==='error')).toEqual([])
})
it('retains the old figure when the complete candidate fails verification',async()=>{
  const {saved,original}=await fixture({verificationFails:true})
  expect(saved.figures).toEqual(original.figures);expect(saved.quality?.status).toBe('needs_revision')
  expect(saved.rejectedOutputs?.some(r=>r.stage==='unverified-consistency-figures')).toBe(true)
})
it('rejects a figure repair that invents a new temperature',async()=>{
  const {saved,original,stages}=await fixture({invalidParameter:true})
  expect(stages).not.toContain('verifyConsistency');expect(saved.figures).toEqual(original.figures)
  expect(saved.quality?.status).toBe('needs_revision');expect(saved.rejectedOutputs?.some(r=>r.stage==='consistency-figures')).toBe(true)
})
