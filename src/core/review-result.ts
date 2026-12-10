import { z } from 'zod'
import { figureSpecSchema } from '../shared/figure-types'
const schema=z.object({ summary:z.string().max(20000), issues:z.array(z.object({kind:z.enum(['claims','specification','abstract']),level:z.enum(['error','warning']),detail:z.string().min(1).max(3000)})).max(100), corrections:z.object({claims:z.string().max(500000).optional(),specification:z.string().max(500000).optional(),abstract:z.string().max(500000).optional()}).strict(), figureCorrections:z.array(z.object({figureId:z.string().min(1).max(100),spec:figureSpecSchema})).max(6).optional() })
export function parseReviewResult(raw:string){
  try{return schema.parse(JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')))}catch{throw new Error('一致性复核未返回有效的结构化结果，正文保留，可重试复核')}
}
