import { readFile, writeFile } from 'node:fs/promises'
import { createCanvas, loadImage } from '@napi-rs/canvas'

// Editable vector is the source of truth. ICO embeds PNG images at native sizes.
const root=new URL('../resources/branding/',import.meta.url)
const source=await loadImage(await readFile(new URL('icon.svg',root)))
const sizes=[16,24,32,48,64,128,256],images=[]
for(const size of [...sizes,1024]){
  const canvas=createCanvas(size,size),context=canvas.getContext('2d')
  context.drawImage(source,0,0,size,size)
  const png=await canvas.encode('png')
  if(size===1024)await writeFile(new URL('icon.png',root),png)
  else images.push(png)
}
const header=Buffer.alloc(6+16*sizes.length)
header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4)
let offset=header.length
for(let i=0;i<sizes.length;i++){
  const entry=6+16*i,size=sizes[i],png=images[i]
  header[entry]=size===256?0:size;header[entry+1]=size===256?0:size
  header.writeUInt16LE(1,entry+4);header.writeUInt16LE(32,entry+6)
  header.writeUInt32LE(png.length,entry+8);header.writeUInt32LE(offset,entry+12)
  offset+=png.length
}
await writeFile(new URL('icon.ico',root),Buffer.concat([header,...images]))
console.log('Generated 1024px PNG and seven-size Windows ICO from icon.svg')
