import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFile, writeFile, stat } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import assert from 'node:assert/strict'
const path = resolve(process.argv[2]), root = dirname(path), data = await readFile(path)
const server = createServer((req, res) => {
  if (req.url !== '/video') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<video controls muted style="width:100vw;height:100vh;background:#101b2b" src="/video"></video>'); return }
  const match = req.headers.range?.match(/bytes=(\d+)-(\d*)/), start = match ? +match[1] : 0, end = match?.[2] ? Math.min(+match[2], data.length - 1) : data.length - 1
  res.writeHead(match ? 206 : 200, { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(match ? { 'Content-Range': `bytes ${start}-${end}/${data.length}` } : {}) }); res.end(data.subarray(start, end + 1))
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1460, height: 960 } })
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2)
  const info = await page.evaluate(async () => { const v = document.querySelector('video'); await v.play(); v.currentTime = v.duration * .98; return { duration: v.duration, width: v.videoWidth, height: v.videoHeight, error: v.error?.message || null } })
  await page.waitForTimeout(1500); await page.locator('video').evaluate(v => v.pause())
  await page.screenshot({ path: join(root, '录屏末段回放.png') })
  assert(!info.error && info.duration > 30 && info.width > 1000)
  const result = { ok: true, ...info, bytes: (await stat(path)).size }
  await writeFile(join(root, '录屏回放验证.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result))
} finally { await browser.close(); await new Promise(r => server.close(r)) }
