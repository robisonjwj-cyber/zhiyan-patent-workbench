import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
const git=(args,options={})=>execFileSync('git',args,{maxBuffer:128*1024*1024,...options})
const objects=git(['rev-list','--objects','--all']).toString().trim().split('\n').filter(Boolean).map(line=>{const n=line.indexOf(' ');return {id:n<0?line:line.slice(0,n),path:n<0?'':line.slice(n+1)}})
const data=git(['cat-file','--batch'],{input:objects.map(o=>o.id).join('\n')+'\n'})
let offset=0,blobs=0,bytes=0
const findings=[]
for(const obj of objects){
  const end=data.indexOf(10,offset),header=data.subarray(offset,end).toString().split(' '),size=Number(header[2]);offset=end+1
  const body=data.subarray(offset,offset+size);offset+=size+1
  if(header[1]!=='blob')continue
  blobs++;bytes+=body.length
  if(/(?:^|\/)(?:settings\.json|mcp\.json|\.env(?:\..*)?)$|\.(?:pfx|p12|key|pem|mp4|webm)$/i.test(obj.path))findings.push({object:obj.id,path:obj.path,type:'sensitive-file-name'})
  if(body.includes(0))continue
  const value=body.toString('utf8')
  for(const [type,pattern] of [['provider-key',/\bsk-[A-Za-z0-9_-]{24,}\b/],['github-token',/\b(?:gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{30,})\b/],['private-key',/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/]])if(pattern.test(value))findings.push({object:obj.id,path:obj.path,type})
}
const tracked=git(['ls-files','-z']).toString().split('\0').filter(Boolean)
for(const path of tracked)if(/^(?:outputs|release|node_modules|\.local-data)\//.test(path))findings.push({path,type:'private-or-generated-directory-tracked'})
const report={ok:findings.length===0,scope:'All reachable local Git refs, blob contents and current tracked paths; pattern scan is not a guarantee of absence of all sensitive content',objects:objects.length,blobs,bytes,trackedFiles:tracked.length,findings}
await mkdir('outputs/publication-audit',{recursive:true});await writeFile('outputs/publication-audit/result.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report))
if(findings.length)process.exitCode=1
