import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const require=createRequire(import.meta.url),profile=await mkdtemp(join(tmpdir(),'zhiyan-requirements-source-')),output=resolve('outputs/requirements-source-smoke')
await mkdir(output,{recursive:true})
const key='local-requirements-fixture',statement='不沿用上一次压力值替代本次采样。',requirements='只处理压力控制；禁止增加无线模块；目标3000字，最多2张图。',calls=[],errors=[]
let app,page,client
const server=createServer(async(req,res)=>{
  try{
    assert.equal(req.headers.authorization,'Bearer '+key)
    let raw='';for await(const chunk of req)raw+=chunk
    const request=JSON.parse(raw),prompt=request.messages.at(-1).content,stage=/\[STAGE:([^\]]+)\]/.exec(prompt)?.[1]||'connection'
    calls.push({stage,hasRequirements:prompt.includes(requirements)})
    const data=()=>JSON.parse(prompt.split('案件数据：\n')[1].split('\n')[0]),answered=()=>data().clarificationAnswers?.some(q=>q.answer.includes('不加入该排除性特征'))
    let text='控制器采集压力并调整阀门。'
    if(stage==='connection')text='连接成功'
    if(stage==='extraction'){const seg=JSON.parse(prompt.split('[SEGMENTS]\n')[1].split('\n')[0])[0];text=JSON.stringify({facts:[{text:seg.text,segmentId:seg.id}]})}
    if(stage==='analysis')text=JSON.stringify({titles:['压力控制方法','阀门调节方法','压力采集方法'].map(title=>({title,rationale:'材料披露'}))})
    if(stage==='clarify')text='{"questions":[]}'
    if(stage==='claims')text='1. 一种压力控制方法，控制器采集压力并调整阀门。'
    if(stage==='figurePlan')text='{"figures":[]}'
    if(stage==='embodiments')text='控制器采集压力并调整阀门。'+(answered()?'':statement)
    if(stage==='abstract')text='一种控制器采集压力并调整阀门的方法。'
    if(['review','verifyConsistency','repairConsistency'].includes(stage))text=JSON.stringify({summary:'原文与重要推断核验',issues:[],corrections:{},sourceFindings:answered()?[]:[{kind:'specification',statement,sourceFactIds:data().facts.slice(0,1).map(f=>f.id),reason:'原始材料未明确排除沿用上次值的实现，不能自行增加该技术限定。'}]})
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1}})+'\n\ndata: [DONE]\n\n')
  }catch(e){errors.push('fixture:'+e.message);res.writeHead(500);res.end('fixture error')}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const env={...process.env,ZHIYAN_DATA_DIR:profile};delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_RENDERER_URL
async function launch(){app=await electron.launch({executablePath:process.env.ZHIYAN_SMOKE_EXE||require('electron'),args:process.env.ZHIYAN_SMOKE_EXE?[]:[resolve('.')],env,timeout:45000});page=await app.firstWindow();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));await page.getByRole('heading',{name:'我的专利项目'}).waitFor()}
async function quit(){const closing=app,closed=closing.waitForEvent('close');await closing.evaluate(({app})=>{setTimeout(()=>app.quit(),25)});await closed;app=undefined}
async function eventually(check,label){const end=Date.now()+60000;while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,100))}throw Error('Timeout: '+label)}
async function project(){return page.evaluate(async()=>{const list=await window.desktop.listProjects();return window.desktop.loadProject(list[0].id)})}
async function invoke(name,args){const result=await client.callTool({name,arguments:args});assert(!result.isError,'MCP operation failed: '+name);return JSON.parse(result.content.find(c=>c.type==='text').text)}
try{
  await launch();await page.getByRole('button',{name:'新建项目',exact:true}).click();await page.getByLabel('项目名称',{exact:true}).fill('要求与来源专测');await page.getByLabel('初始技术构思').fill('控制器采集压力并调整阀门。');await page.getByRole('button',{name:'创建项目',exact:true}).click()
  await page.getByRole('button',{name:'模型与 API 设置',exact:true}).click();await page.getByLabel('API地址').fill('http://127.0.0.1:'+server.address().port+'/v1');await page.getByLabel('接口协议').selectOption('chat');await page.getByLabel('模型名称').fill('fixture-source-model');await page.getByLabel('API密钥').fill(key);await page.getByRole('button',{name:'保存并测试',exact:true}).click();await page.getByText('连接正常：连接成功',{exact:true}).waitFor();await page.getByRole('button',{name:'关闭',exact:true}).click()
  await page.getByLabel('自动成稿要求').fill(requirements);await page.getByRole('button',{name:'自动生成专利初稿',exact:true}).click()
  await eventually(async()=>(await project()).workflow?.job.status==='awaiting_input','inference pause')
  let p=await project();assert(p.drafts.specification.includes('【AI推断待确认：'+statement+'】'));assert.equal(p.quality.status,'needs_clarification');assert.equal(p.workflow.instructions,requirements)
  await eventually(async()=>await page.locator('.generation-bar').count()===0,'paused UI settles')
  await page.getByRole('navigation').getByRole('button').filter({hasText:'质量检查'}).click()
  await page.getByRole('textbox',{name:'问题 1 的补充回答',exact:true}).waitFor();await page.screenshot({path:join(output,'01-inference-awaiting-answer.png'),fullPage:true})
  await quit();await launch();await page.locator('.project-card-open').click();assert.equal(await page.getByLabel('自动成稿要求').inputValue(),requirements)
  await page.screenshot({path:join(output,'02-restarted-requirements.png'),fullPage:true})
  const mcp=await page.evaluate(()=>window.desktop.setMcpEnabled(true));client=new Client({name:'requirements-source-smoke',version:'1.0'});await client.connect(new StreamableHTTPClientTransport(new URL(mcp.endpoint),{requestInit:{headers:{Authorization:'Bearer '+mcp.token}}}))
  const denied=await client.callTool({name:'generate_patent',arguments:{projectId:p.id,resume:true,instructions:'增加无线模块'}});assert(denied.isError)
  p=await invoke('get_project',{projectId:p.id});assert.equal(p.workflow.instructions,requirements)
  await invoke('answer_clarifications',{projectId:p.id,sourceHash:p.clarifications.sourceHash,answers:p.clarifications.questions.map(q=>({id:q.id,answer:'不加入该排除性特征，只采用原文的采集压力和调节阀门步骤。'}))})
  const job=await invoke('generate_patent',{projectId:p.id,resume:true});let done
  await eventually(async()=>{done=await invoke('get_task',{taskId:job.id});return done.status!=='running'},'MCP resume')
  assert.equal(done.status,'completed',done.error);p=await project();assert.equal(p.workflow.instructions,requirements);assert(!p.drafts.specification.includes(statement));assert(p.facts.every(f=>!f.confirmed));assert(p.clarifications.questions.every(q=>q.origin==='mcp'));assert.equal(p.sourceAudit.findings.length,0)
  const exported=await invoke('export_docx',{projectId:p.id}),zip=await JSZip.loadAsync(await readFile(exported.path)),xml=await zip.file('word/document.xml').async('string');assert(!xml.includes(statement));assert(!xml.includes('AI推断待确认'))
  assert(calls.filter(c=>c.stage!=='connection').every(c=>c.hasRequirements));assert.deepEqual(errors,[])
  await writeFile(join(output,'final-project.json'),JSON.stringify(p,null,2));await writeFile(join(output,'result.json'),JSON.stringify({ok:true,normalRestart:true,requirementsPreservedEveryCall:true,inferenceMarkedAndBlocked:true,changedResumeRequirementsRejected:true,mcpAnswerAttributed:true,confirmedFactCount:0,wordReflectsActualAnswer:true,modelCalls:calls.length-1,errors},null,2));console.log(JSON.stringify({ok:true,output,modelCalls:calls.length-1,errors}))
}catch(e){await writeFile(join(output,'failure.json'),JSON.stringify({error:e.message,errors,profile},null,2));throw e}
finally{await client?.close().catch(()=>{});if(app)await app.close().catch(()=>{});await new Promise(r=>server.close(r))}
