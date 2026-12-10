import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir, copyFile, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import JSZip from 'jszip'
import assert from 'node:assert/strict'
const output = resolve('outputs/codex-mcp-fullflow-041'); await mkdir(output, { recursive: true })
const previous = null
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
  const before=await page.evaluate(()=>window.desktop.listProjects());assert.equal(before.length,0)
  const mcp=await page.evaluate(()=>window.desktop.setMcpEnabled(true))
  const cliWindow=await app.evaluateHandle(({BrowserWindow})=>new BrowserWindow({width:1460,height:960,show:true,title:'Codex CLI → 专利 MCP 真实接入测试',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}}))
  let log='Codex CLI 真实 MCP 接入测试\n正在连接本地专利软件，凭证通过环境变量提供，不写入配置文件。\n'
  const escape=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))
  let cliReady=false
  async function update(){
    if(!cliReady){await cliWindow.evaluate(w=>w.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<html><meta charset="utf-8"><body style="background:#101b2b;color:#d9e7ff;font:18px Consolas;padding:28px"><h2>Codex CLI → 专利 MCP 真实接入</h2><p>实时真实日志摘要；凭证不显示；完整原始日志另存。</p><pre id="log" style="white-space:pre-wrap"></pre></body></html>')));cliReady=true}
    const view=log.split('\n').map(line=>{try{const e=JSON.parse(line);if(e.item?.type==='mcp_tool_call'){let value;try{value=JSON.parse(e.item.result?.content?.find(c=>c.type==='text')?.text||'{}')}catch{};return JSON.stringify({event:e.type,server:e.item.server,tool:e.item.tool,status:e.item.status,error:e.item.error,taskStatus:value?.status,stage:value?.stage,progress:value?.progress})}if(e.item?.type==='agent_message')return e.item.text;return e.type||line.slice(0,200)}catch{return line.slice(0,300)}}).join('\n').slice(-12000)
    await cliWindow.evaluate((w,text)=>w.webContents.executeJavaScript('document.getElementById("log").textContent='+JSON.stringify(text)+';window.scrollTo(0,document.body.scrollHeight)'),view)
  }
  await update();recording=await record(cliWindow,'Codex-MCP完整成稿流程.webm')
  const codexArgs=['exec','-c','approval_policy="never"','--ephemeral','--skip-git-repo-check','-C',profile,'--json','-o',join(output,'Codex测试答复.txt'),'-c',`mcp_servers.patent-workbench-local.url=${JSON.stringify(mcp.endpoint)}`,'-c','mcp_servers.patent-workbench-local.env_http_headers={Authorization="ZHIYAN_TEST_MCP_AUTH"}']
  codexArgs.push('-c','mcp_servers.patent-workbench-local.enabled_tools=["create_project","generate_patent","get_task","get_project","check_project","export_docx"]')
  for(const tool of ['create_project','generate_patent','get_task','get_project','check_project','export_docx'])codexArgs.push('-c',`mcp_servers.patent-workbench-local.tools.${tool}.approval_mode="approve"`)
  const userConfig=await readFile(join(process.env.USERPROFILE,'.codex/config.toml'),'utf8').catch(()=>'')
  for(const match of userConfig.matchAll(/^\[mcp_servers\.([^\].]+)\]/gm)){if(match[1]!=='patent-workbench-local')codexArgs.push('-c',`mcp_servers.${match[1]}.enabled=false`)}
  const brief="【MCP测试用合成技术方案，非实际发明或实验】一种基于连续确认与独立故障标志的设备温度告警方法。控制器启动先将温度告警和故障标志均关闭，进入计数、解除计数、无效连续计数、故障恢复计数均清零，然后每隔2秒采样。传感器成功返回且数值处于闭区间[-40,125]摄氏度为有效，否则无效。未告警时，解除计数始终为零：每次有效且温度达到或超过60摄氏度，进入计数加1，连续3次满足后进入告警并将进入和解除两种计数清零；否则进入计数清零。告警时，进入计数始终为零：每次有效且温度低于55摄氏度，解除计数加1，连续5次满足后解除告警并清零进入和解除两种计数；否则解除计数清零。因此有效温度处于[55,60)区间时无论原告警状态如何均维持原温度告警状态且两种计数清零。无效采样维持原温度告警状态并清零进入和解除两种计数。每次无效采样，无效连续计数加1；达到4时若故障标志尚未开启则开启故障提示并将故障恢复计数清零，达到4之后无效连续计数仍逐次加1，不饱和、不回绕、不自动清零；任意有效采样将无效连续计数清零。故障开启期间每次有效采样，故障恢复计数加1，连续3次有效后关闭故障标志并将故障恢复计数清零；期间任意无效采样将故障恢复计数清零。故障未开启时故障恢复计数始终为零。传感器故障提示就是故障标志的输出，二者同一状态量。故障标志与温度告警是独立通道，故障开关不额外清零温度计数，故障存在时有效和无效采样仍执行上述全部温度告警规则。每次采样后记录采样时间、原始值、有效性、温度告警状态、故障标志、四种计数与状态切换原因。没有实体样机、实测数据、对比例或性能结论，未做现有技术检索。"
  await writeFile(join(output,'合成技术披露.txt'),brief)
  codexArgs.push(`执行真实集成测试，必须由你通过patent-workbench-local的MCP工具完成全部链路。当前隔离工作区为空。按以下顺序：1.create_project，name设为“一种基于连续确认与独立故障标志的设备温度告警方法”，brief使用下面原文；2.generate_patent，只调用一次，projectId取新建返回值，search=false，instructions要求中文、约5项权利要求、完整说明书、摘要和有来源附图，不超过2张附图，每图最多12节点，说明书约3000字，简明但不编造实验，严格沿用材料给出的达到4后继续累加及清零规则，图名不含图号、步骤标签避免S1等编号；3.反复get_task查询返回的taskId，直到completed或failed，不得提前结束；如awaiting_input，读取问题并将问题报告给用户，不能替用户擅自作答。两次查询间等待20秒，允许只为等待执行powershell Start-Sleep，其他业务操作必须经MCP。正常可能需10至20分钟，请持续等候。若失败如实报告错误，不能冒称成功，不要重复调用generate_patent；4.completed后get_project、check_project、export_docx同一项目ID；5.中文报告项目ID、taskId、事实数、正文情况、实际导出路径、警告。严禁用shell/API/文件修改替代这些MCP业务调用。不要创建第二个项目，不要删改其他数据。这是合成测试，不评价可授权性。技术披露：${brief}`)

  const child=spawn('codex.exe',codexArgs,{env:{...process.env,ZHIYAN_TEST_MCP_AUTH:'Bearer '+mcp.token},windowsHide:true,stdio:['ignore','pipe','pipe']})
  const lines=[];let pending=false
  function append(b){const text=b.toString().split(mcp.token).join('[凭证已隐藏]');log+=text;lines.push(text);if(!pending){pending=true;setTimeout(()=>{pending=false;update().catch(()=>{})},250)}}
  child.stdout.on('data',append);child.stderr.on('data',append)
  const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve)})
  await new Promise(r=>setTimeout(r,500));await update();await new Promise(r=>setTimeout(r,3000));const secondVideo=await recording();recording=null
  await writeFile(join(output,'Codex运行日志.jsonl'),lines.join(''))
  assert.equal(code,0,'Codex CLI failed')
  const calls=lines.join('').split('\n').flatMap(line=>{try{const e=JSON.parse(line);return e.type==='item.completed'&&e.item?.type==='mcp_tool_call'?[{tool:e.item.tool,status:e.item.status,error:e.item.error}]:[]}catch{return[]}})
  const intermediate=await page.evaluate(async()=>{const list=await window.desktop.listProjects();return list.length===1?window.desktop.loadProject(list[0].id):null})
  if(intermediate?.workflow?.job.status==='awaiting_input'){await writeFile(join(output,'暂停结果.json'),JSON.stringify({ok:true,awaitingInput:true,profile,projectId:intermediate.id,video:secondVideo,questions:intermediate.clarifications?.questions},null,2));console.log('Expected clarification pause; submit explicit answers and resume.')} else {
  for(const tool of ['create_project','generate_patent','get_task','get_project','check_project','export_docx']) assert(calls.some(c=>c.tool===tool&&c.status==='completed'&&!c.error),'MCP call not successful: '+tool)
  await writeFile(join(output,'MCP调用验证.json'),JSON.stringify(calls,null,2))
  const projects=await page.evaluate(()=>window.desktop.listProjects());assert.equal(projects.length,1);const p=await page.evaluate(id=>window.desktop.loadProject(id),projects[0].id);assert.equal(p.workflow?.job.status,'completed');assert(Object.values(p.drafts).every(t=>t.trim()));await copyFile(p.workflow.job.exportPath,join(output,'MCP生成-专利初稿.docx'));await writeFile(join(output,'项目备份.json'),JSON.stringify(p,null,2));
  const result={ok:true,version:'0.4.1',quality:p.quality,profile,projectId:p.id,title:p.title,model:settings.model,facts:p.facts.length,figures:p.figures.length,runs:p.runs.length,inputTokens:p.runs.reduce((n,r)=>n+(r.inputTokens||0),0),outputTokens:p.runs.reduce((n,r)=>n+(r.outputTokens||0),0),videos:[secondVideo],notes,errors,codexExitCode:code,recording:'实际软件窗口连续截图采样2fps编码；Codex部分录制真实CLI日志窗口；无配音、无模拟API'}
  await writeFile(join(output,'结果.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({ok:result.ok,quality:result.quality?.status,runs:result.runs,facts:result.facts,figures:result.figures,profile:result.profile}))
  }
} catch(e){await writeFile(join(output,'失败记录.json'),JSON.stringify({error:e.message,notes,errors,profile},null,2));console.error(e.message);process.exitCode=1}
finally{if(recording)await recording().catch(()=>{});await app?.close()}
