// Local browser fixture. It never opens, writes or runs a real user project.
import { createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FigureStudio } from '../src/renderer/src/figure-studio'
import type { Figure, Project } from '../src/shared/types'
import '../src/renderer/src/style.css'

declare global { interface Window { __figureSaved?: Figure; __openFigure: (figure?: Figure) => void } }
const fixture: Project = { id: 'figure-browser-fixture', name: '附图测试', brief: '', documents: [], facts: [], figures: [], references: [], drafts: { claims: '', specification: '', abstract: '' }, draftContexts: {}, history: [], runs: [], researchNotes: '', createdAt: '', updatedAt: '' }
async function call(path: string, value: unknown) {
  const response = await fetch(`/__figure_test__/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}
window.desktop = { renderFigure: spec => call('render', spec), layoutFigure: spec => call('layout', spec) } as Window['desktop']
function Harness() {
  const [session, setSession] = useState<{ id: number; figure?: Figure }>({ id: 0 })
  const [open, setOpen] = useState(true)
  window.__openFigure = figure => { window.__figureSaved = undefined; setSession(value => ({ id: value.id + 1, figure })); setOpen(true) }
  return open ? createElement(FigureStudio, { key: session.id, project: fixture, figure: session.figure, onSave: figure => { window.__figureSaved = figure; setOpen(false) }, onClose: () => setOpen(false) }) : createElement('p', {}, '测试会话已关闭')
}
createRoot(document.getElementById('root')!).render(createElement(Harness))
