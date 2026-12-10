import type { Fact } from '../shared/types'

/** Fact numbers shown in Materials are one-based; callers receive zero-based indices. */
export function parseFactSelection(input: string, count: number): number[] {
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('事实总数无效')
  if (!input.trim()) throw new Error('请输入事实编号，例如 1,3,8-20')
  const ranges = input.replaceAll('，', ',').split(',').map(part => {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part)
    if (!match) throw new Error('编号格式无效，请使用 1,3,8-20 格式')
    const start = Number(match[1]); const end = Number(match[2] ?? match[1])
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end > count || end < start) {
      throw new Error(`事实编号须在 1-${count} 之间，范围须从小到大`)
    }
    return [start - 1, end - 1] as const
  })
  const selected = new Set<number>()
  for (const [start, end] of ranges) for (let index = start; index <= end; index++) selected.add(index)
  return [...selected].sort((a, b) => a - b)
}

/** Manual confirmation is independent of source verification and never repairs evidence. */
export function updateFactConfirmation(facts: Fact[], indices: number[], confirmed: boolean): Fact[] {
  if (indices.some(index => !Number.isSafeInteger(index) || index < 0 || index >= facts.length)) {
    throw new Error('事实编号已失效，请重新选择')
  }
  const selected = new Set(indices)
  return facts.map((fact, index) => selected.has(index) ? { ...fact, confirmed } : fact)
}
