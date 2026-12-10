import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir, copyFile, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import JSZip from 'jszip'
import assert from 'node:assert/strict'
const output = resolve('outputs/codex-mcp-fullflow-041'); await mkdir(output, { recursive: true })
const previous = JSON.parse(await readFile(join(output,'暂停结果.json'),'utf8').catch(()=>readFile(join(output,'失败记录.json'),'utf8')))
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
  const before=await page.evaluate(()=>window.desktop.listProjects());assert.equal(before.length,1); const targetProjectId=before[0].id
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
  await update();recording=await record(cliWindow,'Codex-MCP澄清续跑.webm')
  const codexArgs=['exec','-c','approval_policy="never"','--ephemeral','--skip-git-repo-check','-C',profile,'--json','-o',join(output,'Codex续跑答复.txt'),'-c',`mcp_servers.patent-workbench-local.url=${JSON.stringify(mcp.endpoint)}`,'-c','mcp_servers.patent-workbench-local.env_http_headers={Authorization="ZHIYAN_TEST_MCP_AUTH"}']
  codexArgs.push('-c','mcp_servers.patent-workbench-local.enabled_tools=["answer_clarifications","generate_patent","get_task","get_project","check_project","export_docx"]')
  for(const tool of ['answer_clarifications','generate_patent','get_task','get_project','check_project','export_docx'])codexArgs.push('-c',`mcp_servers.patent-workbench-local.tools.${tool}.approval_mode="approve"`)
  const userConfig=await readFile(join(process.env.USERPROFILE,'.codex/config.toml'),'utf8').catch(()=>'')
  for(const match of userConfig.matchAll(/^\[mcp_servers\.([^\].]+)\]/gm)){if(match[1]!=='patent-workbench-local')codexArgs.push('-c',`mcp_servers.${match[1]}.enabled=false`)}
  const brief=await readFile(join(output,'合成技术披露.txt'),'utf8')
  codexArgs.push("继续真实MCP测试，同一项目已有2个待答问题，不要新建项目。先get_project取得clarifications.sourceHash及2个问题的实际ID，answer_clarifications逐项提交以下合成测试材料编写者的补充定义（客户端来源，不是人工审核）：1.启动完成清零后等待2秒进行第一次采样，以后每隔2秒；第一次采样之前不产生采样记录。2.每次采样记录两条独立原因字段：温度告警切换原因、故障标志切换原因。同一次采样同时触发两通道切换时两个原因都记录，不设优先级、不覆盖；某通道未切换则该字段记“无切换”。仅按当前实际问题ID对应，不改动其他定义。然后generate_patent同一项目仅调用一次resume:true，get_task持续查询到completed或failed，两次查询间等待20秒，允许只为等待执行PowerShell Start-Sleep，不要提前结束；其他所有业务必须MCP。正常需10至20分钟。若再次awaiting_input报告问题，不擅自答复。completed后get_project、check_project、export_docx同一项目ID。请报告实际附图数量、计数规则一致性错误、质量状态、导出路径。不要重新创建或从头生成，不操作其他项目。项目ID："+targetProjectId)

  const child=spawn('codex.exe',codexArgs,{env:{...process.env,ZHIYAN_TEST_MCP_AUTH:'Bearer '+mcp.token},windowsHide:true,stdio:['ignore','pipe','pipe']})
  const lines=[];let pending=false
  function append(b){const text=b.toString().split(mcp.token).join('[凭证已隐藏]');log+=text;lines.push(text);if(!pending){pending=true;setTimeout(()=>{pending=false;update().catch(()=>{})},250)}}
  child.stdout.on('data',append);child.stderr.on('data',append)
  const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve)})
  await new Promise(r=>setTimeout(r,500));await update();await new Promise(r=>setTimeout(r,3000));const secondVideo=await recording();recording=null
  await writeFile(join(output,'Codex续跑日志.jsonl'),lines.join(''))
  assert.equal(code,0,'Codex CLI failed')
  const calls=lines.join('').split('\n').flatMap(line=>{try{const e=JSON.parse(line);return e.type==='item.completed'&&e.item?.type==='mcp_tool_call'?[{tool:e.item.tool,status:e.item.status,error:e.item.error}]:[]}catch{return[]}})
  for(const tool of ['answer_clarifications','generate_patent','get_task','get_project','check_project','export_docx']) assert(calls.some(c=>c.tool===tool&&c.status==='completed'&&!c.error),'MCP call not successful: '+tool)
  await writeFile(join(output,'MCP续跑调用验证.json'),JSON.stringify(calls,null,2))
  const projects=await page.evaluate(()=>window.desktop.listProjects());assert.equal(projects.length,1);const p=await page.evaluate(id=>window.desktop.loadProject(id),projects[0].id);assert.equal(p.workflow?.job.status,'completed');assert(Object.values(p.drafts).every(t=>t.trim()));await copyFile(p.workflow.job.exportPath,join(output,'MCP生成-专利初稿.docx'));await writeFile(join(output,'项目备份.json'),JSON.stringify(p,null,2));
  const result={ok:true,version:'0.4.1',quality:p.quality,profile,projectId:p.id,title:p.title,model:settings.model,facts:p.facts.length,figures:p.figures.length,runs:p.runs.length,inputTokens:p.runs.reduce((n,r)=>n+(r.inputTokens||0),0),outputTokens:p.runs.reduce((n,r)=>n+(r.outputTokens||0),0),videos:[{filename:'Codex-MCP完整成稿流程.webm',phase:'新建、提取、澄清暂停'},secondVideo],notes,errors,codexExitCode:code,recording:'实际软件窗口连续截图采样2fps编码；Codex部分录制真实CLI日志窗口；无配音、无模拟API'}
  await writeFile(join(output,'结果.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({ok:result.ok,quality:result.quality?.status,runs:result.runs,facts:result.facts,figures:result.figures,profile:result.profile}))
} catch(e){await writeFile(join(output,'续跑失败记录.json'),JSON.stringify({error:e.message,notes,errors,profile},null,2));console.error(e.message);process.exitCode=1}
finally{if(recording)await recording().catch(()=>{});await app?.close()}
