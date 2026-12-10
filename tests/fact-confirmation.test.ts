import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright'
import { createServer, type ViteDevServer } from 'vite'
import { parseFactSelection, updateFactConfirmation } from '../src/core/fact-confirmation'
import type { Fact } from '../src/shared/types'

describe('fact number selection', () => {
  it('converts one-based numbers and inclusive ranges into sorted unique indices', () => {
    expect(parseFactSelection('1,3,8-10', 12)).toEqual([0, 2, 7, 8, 9])
    expect(parseFactSelection(' 10, 3, 2-4, 3，1 ', 12)).toEqual([0, 1, 2, 3, 9])
  })

  it('selects a large list without requiring individual row clicks', () => {
    const selected = parseFactSelection('1-356, 200-300', 356)
    expect(selected).toHaveLength(356)
    expect(selected[0]).toBe(0)
    expect(selected[355]).toBe(355)
  })

  it.each(['', ' ', '1,', ',1', '1,,2', '1;2', '1 2', 'a', '2-1', '1-2-3', '1.5', '-1', '0', '1,13', '1-13', '1-999999999999999999999999'])('rejects the entire malformed or out-of-range selection: %s', input => {
    expect(() => parseFactSelection(input, 12)).toThrow()
  })

  it.each([-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects an invalid fact count: %s', count => {
    expect(() => parseFactSelection('1', count)).toThrow()
  })

  it('rejects selecting from an empty fact list', () => {
    expect(() => parseFactSelection('1', 0)).toThrow()
  })
})

describe('batch confirmation controls', () => {
  let server: ViteDevServer
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, plugins: [{
      name: 'fact-batch-test-harness',
      resolveId(id) { if (id === '/fact-batch-harness.js') return '\0fact-batch-harness' },
      load(id) {
        if (id !== '\0fact-batch-harness') return
        return `
          import React, { useState } from 'react';
          import { createRoot } from 'react-dom/client';
          import { FactBatch } from '/src/renderer/src/fact-batch.tsx';
          const facts = Array.from({length: 356}, (_, i) => ({id: 'f'+i, text: '事实'+(i+1), sourceId: 'manual', quote: '原始摘录', confirmed: false, verification: i === 1 ? 'unmatched' : 'manual', ...(i === 1 ? {issue: '原文定位失败'} : {})}));
          function Harness() {
            const [project, setProject] = useState({
              id: 'test', name: '批量事实确认测试', brief: '', createdAt: '2026-12-10', updatedAt: '2026-12-10',
              facts, documents: [], extractionIssues: [], references: [], figures: [],
              drafts: {claims: '', specification: '', abstract: ''}, draftContexts: {}, history: [], runs: [], researchNotes: ''
            });
            const [disabled, setDisabled] = useState(false);
            window.testProject = project;
            window.lockBatch = () => setDisabled(true);
            window.replaceFacts = () => setProject(p => ({...p, facts: p.facts.slice(1)}));
            return React.createElement(FactBatch, {project, disabled, edit: update => setProject(p => update(structuredClone(p)))});
          }
          createRoot(document.getElementById('root')).render(React.createElement(Harness));`
      },
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          if (req.url !== '/fact-batch-test') return next()
          void vite.transformIndexHtml('/fact-batch-test', '<html><body><div id="root"></div><script type="module" src="/fact-batch-harness.js"></script></body></html>').then(html => {
            res.setHeader('Content-Type', 'text/html'); res.end(html)
          })
        })
      }
    }], optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'lucide-react'] } })
    await server.listen()
    browser = await chromium.launch({ headless: true })
    page = await browser.newPage()
    page.setDefaultTimeout(3000)
  }, 30000)
  afterAll(async () => { await browser?.close(); await server?.close() })

  async function open() {
    await page.goto(`${server.resolvedUrls!.local[0]}fact-batch-test`)
    await page.getByRole('button', { name: '全部确认', exact: true }).waitFor()
  }
  async function confirmedCount() {
    return page.evaluate(() => (window as unknown as { testProject: { facts: Fact[] } }).testProject.facts.filter(f => f.confirmed).length)
  }

  it('previews all 356 facts and their issue count, then changes confirmation only after consent', async () => {
    await open()
    await page.getByRole('button', { name: '全部确认', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.innerText()).toMatch(/356 条/)
    expect(await dialog.innerText()).toMatch(/异常.*1 条/)
    expect(await confirmedCount()).toBe(0)
    await dialog.getByRole('button', { name: '确认执行' }).click()
    await expect.poll(confirmedCount).toBe(356)
    const issue = await page.evaluate(() => (window as unknown as { testProject: { facts: Fact[] } }).testProject.facts[1])
    expect(issue).toMatchObject({ confirmed: true, verification: 'unmatched', issue: '原文定位失败', sourceId: 'manual', quote: '原始摘录' })
  })

  it('rejects invalid selections without edits and applies selected confirm and unconfirm in batches', async () => {
    await open()
    await page.getByLabel('事实编号范围').fill('1,357')
    await page.getByRole('button', { name: '确认所选', exact: true }).click()
    await page.getByRole('alert').waitFor()
    expect(await confirmedCount()).toBe(0)
    expect(await page.getByRole('dialog').count()).toBe(0)
    await page.getByLabel('事实编号范围').fill('1,3,8-20')
    await page.getByRole('button', { name: '确认所选', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '确认执行' }).click()
    await expect.poll(confirmedCount).toBe(15)
    await page.getByRole('button', { name: '取消所选确认', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '确认执行' }).click()
    await expect.poll(confirmedCount).toBe(0)
  })

  it('prevents an open confirmation from writing after the workbench becomes disabled', async () => {
    await open()
    await page.getByRole('button', { name: '全部确认', exact: true }).click()
    await page.evaluate(() => (window as unknown as { lockBatch: () => void }).lockBatch())
    await expect.poll(() => page.getByRole('dialog').getByRole('button', { name: '确认执行' }).isDisabled()).toBe(true)
    expect(await confirmedCount()).toBe(0)
    expect(await page.getByLabel('事实编号范围').isDisabled()).toBe(true)
  })

  it('rejects a stale selection when the fact list changes while its preview is open', async () => {
    await open()
    await page.getByRole('button', { name: '全部确认', exact: true }).click()
    await page.evaluate(() => (window as unknown as { replaceFacts: () => void }).replaceFacts())
    await expect.poll(() => page.getByRole('dialog').getByRole('button', { name: '确认执行' }).isDisabled()).toBe(true)
    expect(await confirmedCount()).toBe(0)
  })
})

describe('batch fact confirmation', () => {
  const facts: Fact[] = [
    { id: 'matched', text: '温度80℃', sourceId: 'd1', quote: '温度80℃', confirmed: false, verification: 'matched', segmentId: 's1', sourceRole: 'own', page: 3 },
    { id: 'unmatched', text: '温度90℃', sourceId: 'd2', quote: '温度80℃', confirmed: false, verification: 'unmatched', issue: '数值与原文不一致', segmentId: 's2', sourceRole: 'reference', page: 4 },
    { id: 'manual', text: '手动事实', sourceId: 'manual', quote: '人工录入', confirmed: true, verification: 'manual' }
  ]

  it('changes only confirmation and preserves all evidence fields without mutating its input', () => {
    const original = facts.map(fact => Object.freeze({ ...fact }))
    Object.freeze(original)
    const result = updateFactConfirmation(original, [1, 0, 1], true)
    expect(result).not.toBe(original)
    expect(result[0]).toEqual({ ...facts[0], confirmed: true })
    expect(result[1]).toEqual({ ...facts[1], confirmed: true })
    expect(result[2]).toEqual(facts[2])
    expect(original[0].confirmed).toBe(false)
    expect(original[1].confirmed).toBe(false)
  })

  it('unconfirms a batch while retaining unmatched issues and the other facts', () => {
    const confirmed = facts.map(fact => ({ ...fact, confirmed: true }))
    const result = updateFactConfirmation(confirmed, [1, 2], false)
    expect(result[0]).toEqual(confirmed[0])
    expect(result[1]).toEqual({ ...facts[1], confirmed: false })
    expect(result[2]).toEqual({ ...facts[2], confirmed: false })
    expect(confirmed.every(fact => fact.confirmed)).toBe(true)
  })

  it.each([-1, 3, 0.5, NaN, Infinity])('rejects all updates if any selected index is invalid: %s', index => {
    const original = structuredClone(facts)
    expect(() => updateFactConfirmation(original, [0, index], true)).toThrow()
    expect(original).toEqual(facts)
  })

  it('leaves all facts unchanged when the selection is empty', () => {
    expect(updateFactConfirmation(facts, [], true)).toEqual(facts)
  })
})
