import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir, copyFile, readFile, writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const output=resolve('outputs/real-source-audit-042'),profile=await mkdtemp(join(tmpdir(),'zhiyan-real-source-042-'))
await mkdir(output,{recursive:true})
await copyFile(join(process.env.APPDATA,'zhiyan-patent-workbench/settings.json'),join(profile,'settings.json'))
await copyFile(join(process.env.APPDATA,'zhiyan-patent-workbench/Local State'),join(profile,'Local State'))
const env={...process.env,ZHIYAN_DATA_DIR:profile};delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_RENDERER_URL
let app,client
const calls=[]
async function invoke(name,args){const r=await client.callTool({name,arguments:args});calls.push({tool:name,isError:!!r.isError});assert(!r.isError,'MCP failed: '+name);return JSON.parse(r.content.find(c=>c.type==='text').text)}
try{
  app=await electron.launch({executablePath:resolve('release/win-unpacked/知研专利工作台.exe'),args:[],env,timeout:45000})
  const page=await app.firstWindow();await page.getByRole('heading',{name:'我的专利项目'}).waitFor()
  const settings=await page.evaluate(()=>window.desktop.getSettings());assert(settings.hasKey)
  const p=await page.evaluate(async()=>{
    const p=await window.desktop.createProject('合成来源核验短测','控制器采集压力；无效采样时保持阀门当前开度。资料未说明是否缓存、沿用或丢弃上一次压力读数，也没有提供实验性能数据。')
    p.facts=[{id:'source-brief',sourceId:'brief',text:p.brief,quote:p.brief,verification:'matched',confirmed:false}];p.draftMode='automatic'
    p.drafts={claims:'1. 一种压力采样方法，控制器采集压力；无效采样时保持阀门当前开度，且禁止缓存或沿用任何历史压力值。',specification:'## 技术领域\n本方案涉及压力采样。\n## 背景技术\n未提供现有技术文献，未完成查新。\n## 发明内容\n控制器采集压力，无效采样时保持阀门当前开度。\n## 具体实施方式\n控制器获取压力值，在采样无效时保持阀门当前开度。当前资料未说明历史读数缓存策略，未进行实验验证。',abstract:'一种压力采样方法，控制器采集压力，在无效采样时保持阀门当前开度。'}
    return window.desktop.saveProject(p)
  })
  await writeFile(join(output,'核验前项目.json'),JSON.stringify(p,null,2))
  const mcp=await page.evaluate(()=>window.desktop.setMcpEnabled(true));client=new Client({name:'real-source-audit-test',version:'0.4.2'});await client.connect(new StreamableHTTPClientTransport(new URL(mcp.endpoint),{requestInit:{headers:{Authorization:'Bearer '+mcp.token}}}))
  const job=await invoke('review_project',{projectId:p.id});let state,deadline=Date.now()+12*60*1000
  while(Date.now()<deadline){state=await invoke('get_task',{taskId:job.id});if(state.status!=='running')break;await new Promise(r=>setTimeout(r,3000))}
  assert.equal(state.status,'awaiting_input',state.error||state.message)
  const saved=await page.evaluate(id=>window.desktop.loadProject(id),p.id)
  assert(saved.sourceAudit?.findings.some(f=>f.kind==='claims'));assert(saved.drafts.claims.includes('AI推断待确认'));assert(saved.clarifications.questions.some(q=>!q.answer));assert(saved.facts.every(f=>!f.confirmed));assert.equal(saved.quality.status,'needs_clarification')
  const exported=await invoke('export_docx',{projectId:p.id});await copyFile(exported.path,join(output,'来源待确认稿.docx'))
  const zip=await JSZip.loadAsync(await readFile(exported.path)),xml=await zip.file('word/document.xml').async('string');assert(xml.includes('AI推断待确认'));assert(xml.includes('等待关键技术澄清'))
  await page.reload();await page.locator('.project-card-open').click();await page.getByRole('navigation').getByRole('button').filter({hasText:'质量检查'}).click();await page.getByRole('textbox',{name:'问题 1 的补充回答',exact:true}).waitFor();await page.screenshot({path:join(output,'来源确认界面.png'),fullPage:true})
  await writeFile(join(output,'核验后项目.json'),JSON.stringify(saved,null,2));const result={ok:true,version:'0.4.2',model:settings.model,taskStatus:state.status,quality:saved.quality.status,findings:saved.sourceAudit.findings,modelCalls:saved.runs.length,inputTokens:saved.runs.reduce((n,r)=>n+r.inputTokens,0),outputTokens:saved.runs.reduce((n,r)=>n+r.outputTokens,0),mcpCalls:calls,wordIncludesSourceMarker:true,noHumanConfirmation:true,profile}
  await writeFile(join(output,'结果.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({ok:true,status:result.taskStatus,findings:result.findings.length,modelCalls:result.modelCalls}))
}catch(e){await writeFile(join(output,'失败记录.json'),JSON.stringify({error:e.message,profile,calls},null,2));throw e}
finally{await client?.close().catch(()=>{});await app?.close().catch(()=>{});for(const name of ['settings.json','Local State','mcp.json'])await unlink(join(profile,name)).catch(()=>{})}
