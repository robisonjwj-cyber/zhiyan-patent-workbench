import { it, expect, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PatentService } from '../src/main/service'
import { ProjectStore } from '../src/main/store'
import { createProject } from '../src/core/project'
const roots:string[]=[]
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})))})
const requirements='只围绕压力控制；禁止增加无线模块；说明书目标3000字，最多2张附图。'
async function fixture(clarify=false){
  const root=await mkdtemp(join(tmpdir(),'zhiyan-requirements-'));roots.push(root)
  const store=new ProjectStore(join(root,'projects')),prompts:string[]=[];let fail=true
  const options={store,dataRoot:root,settings:{get:async()=>({baseUrl:'https://test.invalid',model:'fixture',protocol:'chat' as const,maxTokens:64000,hasKey:true}),key:async()=>'fixture'},model:async(_s:unknown,_k:unknown,prompt:string)=>{
    prompts.push(prompt);const stage=/\[STAGE:([^\]]+)\]/.exec(prompt)![1]
    let text='控制器采集压力并调整阀门。'
    if(stage==='extraction'){const s=JSON.parse(prompt.split('[SEGMENTS]\n')[1].split('\n')[0])[0];text=JSON.stringify({facts:[{text:s.text,segmentId:s.id}]})}
    if(stage==='analysis')text=JSON.stringify({titles:['压力控制方法','阀门调节方法','压力采集方法'].map(title=>({title,rationale:'原始披露'}))})
    if(stage==='clarify'){const d=JSON.parse(prompt.split('案件数据：\n')[1].split('\n')[0]);text=JSON.stringify({questions:clarify?[{question:'压力反馈后的控制方向如何确定？',sourceFactIds:d.facts.map((f:{id:string})=>f.id)}]:[]})}
    if(stage==='claims')text='1. 一种压力控制方法，采集压力并调整阀门。'
    if(stage==='figurePlan')text='{"figures":[]}'
    if(stage==='background'&&fail&&!clarify){fail=false;throw new Error('模拟网络中断')}
    if(stage==='abstract')text='一种控制器采集压力并调整阀门的方法。'
    if(['review','verifyConsistency','repairConsistency'].includes(stage))text=JSON.stringify({summary:'已复核来源',issues:[],corrections:{},sourceFindings:[]})
    return {text,citations:[],inputTokens:1,outputTokens:1}
  }}
  const p=await store.save(createProject('压力控制','控制器采集压力并调整阀门。'))
  return{options,store,p,prompts}
}
it('persists exact requirements across failure and an application restart and includes them in every stage',async()=>{
  const {options,store,p,prompts}=await fixture();const first=new PatentService(options)
  const j=await first.startWorkflow(p.id,{instructions:requirements});expect((await first.waitForTask(j.id)).status).toBe('failed')
  expect((await store.load(p.id)).workflow).toHaveProperty('instructions',requirements)
  const restarted=new PatentService(options);await restarted.initialize();const resumed=await restarted.startWorkflow(p.id,{resume:true,instructions:''})
  expect((await restarted.waitForTask(resumed.id)).status).toBe('completed')
  expect(prompts.every(prompt=>prompt.includes(requirements))).toBe(true)
  const before=prompts.length;await restarted.runTask(p.id,'review','本次只复核术语，不改变技术条件。')
  expect(prompts.slice(before).every(prompt=>prompt.includes(requirements)&&prompt.includes('本次只复核术语'))).toBe(true)
})
it('retains requirements after clarification answer and rejects changing them during resume',async()=>{
  const {options,store,p,prompts}=await fixture(true);const service=new PatentService(options)
  const j=await service.startWorkflow(p.id,{instructions:requirements});expect((await service.waitForTask(j.id)).status).toBe('awaiting_input')
  let saved=await store.load(p.id)
  saved=await service.answerClarifications(p.id,saved.clarifications!.questions.map(q=>({id:q.id,answer:'反馈后降低阀门开度。'})),saved.clarifications!.sourceHash,'mcp')
  await expect(service.startWorkflow(p.id,{resume:true,instructions:'加入无线模块'})).rejects.toThrow(/要求|重新/)
  const resumed=await service.startWorkflow(p.id,{resume:true});expect((await service.waitForTask(resumed.id)).status).toBe('completed')
  expect(prompts.every(prompt=>prompt.includes(requirements))).toBe(true)
})
