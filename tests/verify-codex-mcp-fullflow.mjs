import { readFile, writeFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
const root=resolve('outputs/codex-mcp-fullflow')
const result=JSON.parse(await readFile(join(root,'结果.json'),'utf8'))
const project=JSON.parse(await readFile(join(root,'项目备份.json'),'utf8'))
const events=(await readFile(join(root,'Codex运行日志.jsonl'),'utf8')).split('\n').flatMap(line=>{try{return[JSON.parse(line)]}catch{return[]}})
const calls=events.filter(e=>e.type==='item.completed'&&e.item?.type==='mcp_tool_call').map(e=>{let value;try{value=JSON.parse(e.item.result?.content?.find(c=>c.type==='text')?.text||'{}')}catch{};return{tool:e.item.tool,arguments:e.item.arguments,status:e.item.status,error:e.item.error,isError:e.item.result?.isError,value}})
const of=name=>calls.filter(c=>c.tool===name)
assert.equal(of('create_project').length,1)
assert.equal(of('generate_patent').length,1)
assert.equal(of('create_project')[0].value.id,project.id)
assert.equal(of('generate_patent')[0].arguments.projectId,project.id)
const job=of('generate_patent')[0].value
assert(of('get_task').length>=2)
assert(of('get_task').every(c=>c.arguments.taskId===job.id))
assert(of('get_task').some(c=>c.value.status==='running'))
assert.equal(of('get_task').at(-1).value.status,'completed')
for(const tool of ['get_project','check_project','export_docx']){assert(of(tool).length>=1);assert(of(tool).every(c=>c.arguments.projectId===project.id))}
assert(calls.every(c=>c.status==='completed'&&!c.error&&!c.isError))
const exported=of('export_docx').at(-1).value.path
assert((await stat(exported)).size>1000)
const zip=await JSZip.loadAsync(await readFile(join(root,'MCP生成-专利初稿.docx')))
const xml=await zip.file('word/document.xml').async('string')
for(const title of ['权利要求书','说明书摘要','说明书'])assert(xml.includes(title))
const trace={ok:true,projectId:project.id,taskId:job.id,createCalls:1,generateCalls:1,progressQueries:of('get_task').length,stages:[...new Set(of('get_task').map(c=>c.value.stage))],taskStatuses:[...new Set(of('get_task').map(c=>c.value.status))],exportPath:exported,wordBytes:(await stat(exported)).size,patentApiCalls:project.runs.length,inputTokens:project.runs.reduce((n,r)=>n+r.inputTokens,0),outputTokens:project.runs.reduce((n,r)=>n+r.outputTokens,0),figureIssues:project.workflow.logs.filter(l=>['附图待补充','附图待核验','附图未生成'].includes(l.stage)),warnings:of('check_project').at(-1).value,video:result.videos[0]}
await writeFile(join(root,'完整链路验证.json'),JSON.stringify(trace,null,2))
await writeFile(join(root,'测试报告.md'),`# Codex MCP完整成稿补测\n\n测试项目：${project.title}\n\n从空的隔离项目目录开始，真实Codex CLI通过MCP执行create_project → generate_patent → get_task持续查询 → get_project/check_project → export_docx。创建与发起生成各1次，get_task共${trace.progressQueries}次，状态由running进入completed，所有项目ID及任务ID一致。导出Word实物已检查，包含三份正文。\n\n生成${project.facts.length}条事实、${project.figures.length}张附图。专利模型API调用${trace.patentApiCalls}次，供应商返回输入${trace.inputTokens}、输出${trace.outputTokens} tokens；未估算费用。录屏为真实Codex CLI日志窗口2fps采样，包含启动、各次MCP调用和进度等待过程，无模拟业务接口。\n\n使用合成温度告警技术披露，没有实测数据，未联网查新，不代表可授权性。检查告警和附图规划问题完整保留在完整链路验证.json。Codex全局配置未修改，仅临时开放本次测试所需的六个MCP工具。CLI辅助等待命令曾遇到运行环境不可用警告，所有业务步骤仍经MCP完成。\n`)
console.log(JSON.stringify({...trace,warnings:trace.warnings?.length,figureIssues:trace.figureIssues.length}))
