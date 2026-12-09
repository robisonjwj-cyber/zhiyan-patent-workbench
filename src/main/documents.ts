import { createHash } from 'node:crypto'
import { extname, basename } from 'node:path'
import mammoth from 'mammoth'
import type { SourceDocument } from '../shared/types'
import { uid } from '../core/project'
export async function extractDocument(name: string, data: Buffer): Promise<SourceDocument> {
  if (data.length > 25 * 1024 * 1024) throw new Error('单份资料不能超过25 MB')
  const ext = extname(name).toLowerCase()
  let text: string
  let pages: SourceDocument['pages']
  if (['.txt', '.md'].includes(ext)) text = new TextDecoder('utf-8', { fatal: true }).decode(data).replace(/^\uFEFF/, '')
  else if (ext === '.docx') text = (await mammoth.extractRawText({ buffer: data })).value
  else if (ext === '.pdf') {
    const { PDFParse } = await import('pdf-parse')
    const parser = new PDFParse({ data: new Uint8Array(data) })
    try { const result = await parser.getText(); text = result.text; pages = result.pages.map(p => ({ page: p.num, text: p.text })) } finally { await parser.destroy() }
  } else throw new Error('支持 PDF、DOCX、UTF-8 TXT 和 Markdown 文件')
  if (!text.trim()) throw new Error('未提取到文字；扫描版 PDF 请先进行 OCR，或粘贴文字资料')
  if (text.length > 500000) throw new Error('单份资料超过50万字符，请拆分或精简后导入')
  return { id: uid(), name: basename(name), text: text.trim(), hash: createHash('sha256').update(data).digest('hex'), importedAt: new Date().toISOString(), included: true, role: 'unknown', pages }
}
