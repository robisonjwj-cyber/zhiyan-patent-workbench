import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
const probe = createServer(); await new Promise(r => probe.listen(0, '127.0.0.1', r)); const port = probe.address().port; await new Promise(r => probe.close(r))
const profile = await mkdtemp(join(tmpdir(), 'zhiyan-portable-'))
const output = resolve('outputs/desktop-smoke'); await mkdir(output, { recursive: true })
const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version
const executable = resolve(`release/Zhiyan-Patent-Workbench-${version}-x64.exe`)
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }; delete env.ELECTRON_RUN_AS_NODE
const child = spawn(executable, [`--remote-debugging-port=${port}`], { env, windowsHide: true, stdio: 'pipe' })
let stderr = ''; child.stderr.on('data', c => stderr = (stderr + c).slice(-3000))
let browser; let page
try {
  const start = Date.now(); let ready = false
  while (Date.now() - start < 45000) {
    try { const response = await fetch(`http://127.0.0.1:${port}/json/version`); if (response.ok) { ready = true; break } } catch {}
    if (child.exitCode !== null) throw new Error(`Portable launcher exited ${child.exitCode}: ${stderr}`)
    await new Promise(r => setTimeout(r, 400))
  }
  assert(ready, `Portable application did not become ready: ${stderr}`)
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  page = browser.contexts()[0].pages()[0]
  await page.getByRole('heading', { name: '我的专利项目', exact: true }).waitFor({ timeout: 15000 })
  assert.equal(await page.evaluate(() => typeof window.desktop.createProject), 'function')
  await page.screenshot({ path: join(output, '05-portable-startup.png'), scale: 'css' })
  const result = { ok: true, executable, profile, verified: ['self-extracting-launcher', 'renderer-startup', 'preload-api', 'clean-user-profile'] }
  await writeFile(join(output, 'portable-result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
} finally {
  if (page) await page.evaluate(() => window.close()).catch(() => {})
  if (browser) await browser.close().catch(() => {})
  await Promise.race([new Promise(r => child.once('exit', r)), new Promise(r => setTimeout(r, 5000))])
  if (child.exitCode === null) child.kill()
}
