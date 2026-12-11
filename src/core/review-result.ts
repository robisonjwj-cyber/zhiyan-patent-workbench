import { z } from 'zod'
import { sourceFindingSchema } from './source-audit'
import { figureSpecSchema } from '../shared/figure-types'
const schema=z.object({ summary:z.string().max(20000), issues:z.array(z.object({kind:z.enum(['claims','specification','abstract']),level:z.enum(['error','warning']),detail:z.string().min(1).max(3000)})).max(100), corrections:z.object({claims:z.string().max(500000).optional(),specification:z.string().max(500000).optional(),abstract:z.string().max(500000).optional()}).strict(), sourceFindings:z.array(sourceFindingSchema).max(10).optional(), figureCorrections:z.array(z.object({figureId:z.string().min(1).max(100),spec:figureSpecSchema})).max(6).optional() })
export function parseReviewResult(raw:string,requireSources=false){
  try{const value=schema.parse(JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')));if(requireSources&&!value.sourceFindings)throw new Error('缺少来源核验');return value}catch{throw new Error('一致性复核需返回有效JSON及summary、issues、corrections；来源核验还必须有sourceFindings数组。正文保留，可重试复核')}
}
