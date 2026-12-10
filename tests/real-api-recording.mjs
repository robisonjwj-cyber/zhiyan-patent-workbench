import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir, copyFile, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import JSZip from 'jszip'
import assert from 'node:assert/strict'
const output = resolve('outputs/real-api-recording-final'); await mkdir(output, { recursive: true })
const previous = process.env.ZHIYAN_MCP_ONLY ? JSON.parse(await readFile(join(output,'结果.json'),'utf8')) : null
const profile = previous?.profile || await mkdtemp(join(tmpdir(), 'zhiyan-real-api-'))
await copyFile(join(process.env.APPDATA, 'zhiyan-patent-workbench/settings.json'), join(profile, 'settings.json'))
await copyFile(join(process.env.APPDATA, 'zhiyan-patent-workbench/Local State'), join(profile, 'Local State'))
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
const ffmpeg = join(process.env.LOCALAPPDATA, 'ms-playwright/ffmpeg-1013/ffmpeg-win64.exe')
let app, recording
const notes = [], errors = []
async function record(window, filename) {
  const process = spawn(ffmpeg, ['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate','2','-c:v','mjpeg','-i','pipe:0','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-b:v','1000k',join(output,filename)], { windowsHide:true, stdio:['pipe','ignore','pipe'] })
  const exited=new Promise(resolve=>process.on('exit',resolve))
  let stopped=false, count=0, encodingError=''
  process.stderr.on('data', b => { encodingError += b.toString() }); process.stdin.on('error',()=>{})
  const loop=(async()=>{while(!stopped){const start=Date.now();try { const data=await window.evaluate(async w=>(await w.webContents.capturePage()).toJPEG(80).toString('base64'));process.stdin.write(Buffer.from(data,'base64'));count++ } catch {};await new Promise(r=>setTimeout(r,Math.max(0,500-(Date.now()-start))))}})()
  return async()=>{stopped=true;await loop;process.stdin.end();const code=await exited;if(code)throw Error('Video encoding: '+encodingError);return {filename,frames:count,fps:2}}
}
try {
  app=await electron.launch({executablePath:resolve('release/win-unpacked/知研专利工作台.exe'),args:[],env,timeout:45000})
  const page=await app.firstWindow();page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message))
  await page.getByRole('heading',{name:'我的专利项目'}).waitFor()
  const settings=await page.evaluate(()=>window.desktop.getSettings());assert(settings.hasKey&&settings.model)
  let p = previous ? await page.evaluate(id=>window.desktop.loadProject(id),previous.projectId) : undefined
  let firstVideo = previous?.videos[0]
  if (!previous) {
  recording=await record(await app.browserWindow(page),'01-真实API自动成稿.webm')
  const brief='【软件真实API流程测试用合成技术披露，不代表实际发明或实测结果】拟定名称：一种带双阈值滞回与最短运行时间约束的储水箱补水控制方法。水箱具有液位传感器、进水泵和控制器。控制器每隔1秒获取一次液位值，低液位阈值设为30厘米，高液位阈值设为70厘米。液位低于低阈值时启动进水泵，液位达到高阈值时停止进水泵。启动后至少运行10秒，但高液位报警或传感器故障优先停泵。传感器连续3次无有效值时进入故障停泵状态并发出报警；连续获得5次有效值后解除故障，重新按液位阈值判断。每次记录时间、液位、泵状态和切换原因。该方案仅是流程测试的设定条件，尚无实体样机、对比例或性能测试数据，不能写成已获得实验效果。现有技术与创造性尚未检索。'
  await writeFile(join(output,'测试技术披露.txt'),brief)
  await page.getByRole('button',{name:'新建项目',exact:true}).click()
  await page.getByLabel('项目名称',{exact:true}).fill('真实API全流程测试—水箱补水控制')
  await page.getByLabel('初始技术构思').fill(brief)
  await page.getByRole('button',{name:'创建项目',exact:true}).click()
  await page.getByLabel('自动成稿要求').fill('这是软件测试用合成方案。请保持全部给定参数真实对应，未做实验必须明确标记。正文使用中文，权利要求约5项，说明书简明但章节完整；优先制作具有来源事实ID的流程附图。不进行联网检索。')
  await page.getByRole('button',{name:'自动生成专利初稿',exact:true}).click()
  let last='';const deadline=Date.now()+30*60*1000
  while(Date.now()<deadline){p=await page.evaluate(async()=>{const ps=await window.desktop.listProjects();return window.desktop.loadProject(ps[0].id)});const job=p.workflow?.job;if(job&&job.stage!==last){last=job.stage;console.log(JSON.stringify({stage:last,status:job.status}));notes.push({at:new Date().toISOString(),stage:last,status:job.status})}if(job&&job.status!=='running')break;await new Promise(r=>setTimeout(r,2000))}
  assert(p.workflow?.job.status==='completed',p.workflow?.job.error||'Workflow did not complete')
  for(const name of ['申请文件','附图工作台','质量检查']){await page.getByRole('navigation').getByRole('button',{name,exact:true}).click();await new Promise(r=>setTimeout(r,2200));if(name==='申请文件'){for(const label of ['说明书','说明书摘要']){await page.getByRole('button',{name:label,exact:true}).click();await new Promise(r=>setTimeout(r,2000))}}}
  await copyFile(p.workflow.job.exportPath,join(output,'真实API测试-专利初稿.docx'))
  const zip=await JSZip.loadAsync(await readFile(p.workflow.job.exportPath));assert((await zip.file('word/document.xml').async('string')).includes('水'))
  await writeFile(join(output,'测试项目备份.json'),JSON.stringify(p,null,2))
  firstVideo=await recording();recording=null
  }
  const mcp=await page.evaluate(()=>window.desktop.setMcpEnabled(true))
  const cliWindow=await app.evaluateHandle(({BrowserWindow})=>new BrowserWindow({width:1460,height:960,show:true,title:'Codex CLI → 专利 MCP 真实接入测试',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}}))
  let log='Codex CLI 真实 MCP 接入测试\n正在连接本地专利软件，凭证通过环境变量提供，不写入配置文件。\n'
  const escape=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))
  let cliReady=false
  async function update(){
    if(!cliReady){await cliWindow.evaluate(w=>w.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<html><meta charset="utf-8"><body style="background:#101b2b;color:#d9e7ff;font:18px Consolas;padding:28px"><h2>Codex CLI → 专利 MCP 真实接入</h2><p>实时真实日志摘要；凭证不显示；完整原始日志另存。</p><pre id="log" style="white-space:pre-wrap"></pre></body></html>')));cliReady=true}
    const view=log.split('\n').map(line=>{try{const e=JSON.parse(line);if(e.item?.type==='mcp_tool_call')return JSON.stringify({event:e.type,server:e.item.server,tool:e.item.tool,status:e.item.status,error:e.item.error});if(e.item?.type==='agent_message')return e.item.text;return e.type||line.slice(0,200)}catch{return line.slice(0,300)}}).join('\n').slice(-12000)
    await cliWindow.evaluate((w,text)=>w.webContents.executeJavaScript('document.getElementById("log").textContent='+JSON.stringify(text)),view)
  }
  await update();recording=await record(cliWindow,'02-Codex通过MCP接入.webm')
  const codexArgs=['exec','-c','approval_policy="never"','--ephemeral','--skip-git-repo-check','-C',profile,'--json','-o',join(output,'Codex测试答复.txt'),'-c',`mcp_servers.patent-workbench-local.url=${JSON.stringify(mcp.endpoint)}`,'-c','mcp_servers.patent-workbench-local.env_http_headers={Authorization="ZHIYAN_TEST_MCP_AUTH"}']
  codexArgs.push('-c','mcp_servers.patent-workbench-local.enabled_tools=["list_projects","get_project","check_project","export_docx"]')
  for(const tool of ['list_projects','get_project','check_project','export_docx'])codexArgs.push('-c',`mcp_servers.patent-workbench-local.tools.${tool}.approval_mode="approve"`)
  const userConfig=await readFile(join(process.env.USERPROFILE,'.codex/config.toml'),'utf8').catch(()=>'')
  for(const match of userConfig.matchAll(/^\[mcp_servers\.([^\].]+)\]/gm)){if(match[1]!=='patent-workbench-local')codexArgs.push('-c',`mcp_servers.${match[1]}.enabled=false`)}
  codexArgs.push(`请严格仅使用patent-workbench-local的MCP工具执行本次接入测试：1.list_projects；2.get_project，projectId=${p.id}；3.check_project，同一ID；4.export_docx，同一ID。不要用shell、浏览器或其他连接器替代MCP，不要修改或删除项目，不要再次调用生成模型。用中文报告实际调用结果、事实数、三份正文是否存在和导出路径。这个项目是合成流程测试，不评估可授权性。`)
  const child=spawn('codex.exe',codexArgs,{env:{...process.env,ZHIYAN_TEST_MCP_AUTH:'Bearer '+mcp.token},windowsHide:true,stdio:['ignore','pipe','pipe']})
  const lines=[];let pending=false
  function append(b){const text=b.toString().split(mcp.token).join('[凭证已隐藏]');log+=text;lines.push(text);if(!pending){pending=true;setTimeout(()=>{pending=false;update().catch(()=>{})},250)}}
  child.stdout.on('data',append);child.stderr.on('data',append)
  const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve)})
  await new Promise(r=>setTimeout(r,500));await update();await new Promise(r=>setTimeout(r,3000));const secondVideo=await recording();recording=null
  await writeFile(join(output,'Codex运行日志.jsonl'),lines.join(''))
  assert.equal(code,0,'Codex CLI failed')
  const calls=lines.join('').split('\n').flatMap(line=>{try{const e=JSON.parse(line);return e.type==='item.completed'&&e.item?.type==='mcp_tool_call'?[{tool:e.item.tool,status:e.item.status,error:e.item.error}]:[]}catch{return[]}})
  for(const tool of ['list_projects','get_project','check_project','export_docx']) assert(calls.some(c=>c.tool===tool&&c.status==='completed'&&!c.error),'MCP call not successful: '+tool)
  await writeFile(join(output,'MCP调用验证.json'),JSON.stringify(calls,null,2))
  const result={ok:true,profile,projectId:p.id,title:p.title,model:settings.model,facts:p.facts.length,figures:p.figures.length,runs:p.runs.length,inputTokens:p.runs.reduce((n,r)=>n+(r.inputTokens||0),0),outputTokens:p.runs.reduce((n,r)=>n+(r.outputTokens||0),0),videos:[firstVideo,secondVideo],notes,errors,codexExitCode:code,recording:'实际软件窗口连续截图采样2fps编码；Codex部分录制真实CLI日志窗口；无配音、无模拟API'}
  await writeFile(join(output,'结果.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result))
} catch(e){await writeFile(join(output,'失败记录.json'),JSON.stringify({error:e.message,notes,errors,profile},null,2));console.error(e.message);process.exitCode=1}
finally{if(recording)await recording().catch(()=>{});await app?.close()}
