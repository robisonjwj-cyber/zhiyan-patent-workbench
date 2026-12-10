import { createRequire } from 'node:module'
import { readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve, relative } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const asar = require('@electron/asar')
const archive = resolve('release/win-unpacked/resources/app.asar')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
let matched = 0
async function compare(root) {
  for (const file of await readdir(root, { withFileTypes: true })) {
    const path = join(root, file.name)
    if (file.isDirectory()) await compare(path)
    else { assert.equal(hash(asar.extractFile(archive, path)), hash(await readFile(path)), 'Packaged content mismatch: ' + path); matched++ }
  }
}
await compare('out'); await compare('resources/third-party')
const pkg = JSON.parse(asar.extractFile(archive, 'package.json').toString())
assert.equal(pkg.version, JSON.parse(await readFile('package.json', 'utf8')).version)
const sourceWasm = require.resolve('@rdkit/rdkit/RDKit_minimal.wasm')
const wasm = join(archive + '.unpacked', relative(resolve('.'), sourceWasm))
assert((await stat(wasm)).size > 1_000_000)
assert.equal(hash(await readFile(wasm)), hash(await readFile(sourceWasm)))
assert.equal(hash(await readFile('release/Zhiyan-Patent-Workbench-0.2.3-x64.exe')), 'd0bfeb33db1d5e38a488d55d81e22ab6e9a1fc5cc350c546294b2afcd26e5456')
const output = resolve('outputs/package-integrity'); await mkdir(output, { recursive: true })
const result = { ok: true, version: pkg.version, matched, rdkitUnpackedWasm: true, previous023ExecutableUnchanged: true }
await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result))
