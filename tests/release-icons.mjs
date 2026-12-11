import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { NtExecutable, NtExecutableResource, Resource } from 'resedit'
const require=createRequire(import.meta.url),asar=require('@electron/asar')
const version=JSON.parse(await readFile('package.json','utf8')).version
const ico=await readFile('resources/branding/icon.ico'),frames=[]
for(let i=0;i<ico.readUInt16LE(4);i++){
  const row=6+i*16,length=ico.readUInt32LE(row+8),offset=ico.readUInt32LE(row+12)
  frames.push(ico.subarray(offset,offset+length))
}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),verified=[]
for(const file of ['release/win-unpacked/知研专利工作台.exe',`release/Zhiyan-Patent-Workbench-${version}-x64.exe`]){
  const resources=NtExecutableResource.from(NtExecutable.from(await readFile(file)))
  const groups=Resource.IconGroupEntry.fromEntries(resources.entries)
  assert.equal(groups.length,1,'Expected one application icon group: '+file)
  const [group]=groups
  const embedded=group.getIconItemsFromEntries(resources.entries)
  assert.deepEqual(group.icons.map(i=>i.width||256).sort((a,b)=>a-b),[16,24,32,48,64,128,256])
  const hashes=embedded.map(item=>hash(Buffer.from(item.bin)))
  for(const frame of frames)assert(hashes.includes(hash(frame)),'Wrong embedded icon: '+file)
  verified.push(file)
}
assert.equal(hash(asar.extractFile('release/win-unpacked/resources/app.asar',join('resources','branding','icon.png'))),hash(await readFile('resources/branding/icon.png')))
await mkdir('outputs/release-icons',{recursive:true})
await writeFile('outputs/release-icons/extracted-256.png',frames.at(-1))
const result={ok:true,version,verified,sizes:[16,24,32,48,64,128,256],packagedWindowIcon:true}
await writeFile('outputs/release-icons/result.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result))
