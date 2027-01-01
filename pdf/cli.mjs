#!/usr/bin/env node
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync, readFileSync, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {basename, join, resolve} from 'node:path'
import {prepareCheckout} from '../dependencies.mjs'
import {queue} from '../queue.mjs'
import {watchDiff} from './diff.mjs'

const usage = `Usage: live-pdf [--no-open] [--chat] [FILE.pdf ...] [--diff OLD.tex NEW.tex]

Open one live tab per PDF. Keep this process running. Reuse your usual PDF build.
  --no-open   Print local URLs only, e.g. for the Codex in-app browser.
  --chat      Enable sending selected passages and comments to CODEX_THREAD_ID
              via codex queue --resume. Copy is always available.
  --diff      Watch two trusted LaTeX files and build a temporary redline with
              latexdiff and latexmk. Run from the usual build directory.
              Only the two named files are compared and watched.`

function fail(message) {
  console.error(message)
  process.exit(1)
}

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log(usage)
  process.exit()
}
let open = true, thread, diff
const documents = new Map()
function register(path, title = basename(path), state) {
  documents.set(randomUUID(), {path, title, state})
}
function input(path, extension) {
  if (!path?.toLowerCase().endsWith(extension) || !existsSync(path) || !statSync(path).isFile())
    fail('Expected an existing ' + extension + ' file.\n' + usage)
  return resolve(path)
}
while (args.length) {
  const arg = args.shift()
  if (arg === '--no-open') open = false
  else if (arg === '--chat') {
    thread = process.env.CODEX_THREAD_ID
    if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(thread || ''))
      fail('--chat requires CODEX_THREAD_ID from the current Codex chat')
  } else if (arg === '--diff' && !diff) {
    diff = [input(args.shift(), '.tex'), input(args.shift(), '.tex')]
  } else if (arg.startsWith('-')) fail(usage)
  else register(input(arg, '.pdf'))
}
if (!documents.size && !diff) fail(usage)

const dir = import.meta.dirname
prepareCheckout()
const pdfjs = join(dir, '../node_modules/pdfjs-dist')

if (diff) {
  const state = {}
  register(await watchDiff(...diff, state), basename(diff[1]) + ' (diff)', state)
}

const assets = new Map([
  ['', [join(dir, 'index.html'), 'text/html']],
  ['viewer.mjs', [join(dir, 'viewer.mjs'), 'text/javascript']],
  ['pdf.mjs', [join(pdfjs, 'build/pdf.min.mjs'), 'text/javascript']],
  ['pdf.worker.mjs', [join(pdfjs, 'build/pdf.worker.min.mjs'), 'text/javascript']],
  ['viewer.css', [join(pdfjs, 'web/pdf_viewer.css'), 'text/css']],
])
let origin
const server = createServer(async (req, res) => {
  const [, key, asset, ...extra] = req.url.split('/')
  const doc = documents.get(key)
  if (!doc || extra.length || 'http://' + req.headers.host !== origin) return res.writeHead(404).end()
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  try {
    if (req.method === 'POST' && asset === 'comment') return await queue(req, res, origin, thread,
      page => Number.isSafeInteger(page) && page > 0 && doc.title + ', p. ' + page)
    if (req.method !== 'GET') return res.writeHead(405).end()
    if (asset === 'info') return res.end(JSON.stringify({title:doc.title, chat:thread?.slice(0,8)}))
    if (asset === 'paper.pdf') {
      if (doc.state?.failed) return res.writeHead(422).end()
      const s = statSync(doc.path)
      if (Date.now() - s.mtimeMs < 350) return res.writeHead(503).end()
      const tag = '"' + [s.ino, s.mtimeMs, s.size].join('-') + '"'
      if (req.headers['if-none-match'] === tag) return res.writeHead(304).end()
      const bytes = readFileSync(doc.path)
      if (!bytes.subarray(-1024).includes('%%EOF')) return res.writeHead(503).end()
      return res.writeHead(200, {'Content-Type':'application/pdf', ETag:tag}).end(bytes)
    }
    if (!assets.has(asset)) return res.writeHead(404).end()
    const [file, type] = assets.get(asset)
    res.setHeader('Content-Type', type + '; charset=utf-8')
    res.end(readFileSync(file))
  } catch { res.writeHead(503).end() }
})
server.listen(0, '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port
  for (const key of documents.keys()) {
    const url = origin + '/' + key + '/'
    console.log(url)
    if (open) execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url],
                       err => { if (err) console.error(err.message) })
  }
})
