#!/usr/bin/env node
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync, readFileSync, realpathSync, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {homedir} from 'node:os'
import {basename, dirname, extname, join, relative, resolve, sep} from 'node:path'
import {parseArgs, promisify} from 'node:util'
import {prepareCheckout} from '../dependencies.mjs'
import {queue} from '../queue.mjs'

const usage = `Usage: live-md [--no-open] [--chat] NOTE.md ...

Preview Markdown notes with Foliate. Each URL follows edits while live-md runs.
  --no-open   Only print the local URLs, one per input.
  --chat      Send selected passages and comments to the current Codex thread.
              Without this option, you can still copy comments.

Links resolve inside the nearest Obsidian vault, or the file's directory.
Pass notes from both vaults to follow cross-vault Obsidian links.
Requires uv. Set FOLIATE_PROJECT to use a local Foliate checkout.`

function fail(message) {
  console.error(message)
  process.exit(1)
}

const {values, positionals} = parseArgs({allowPositionals:true, options:{
  help:{type:'boolean', short:'h'}, 'no-open':{type:'boolean'}, chat:{type:'boolean'},
}})
if (values.help) { console.log(usage); process.exit(0) }
if (!positionals.length) fail(usage)
const thread = values.chat ? process.env.CODEX_THREAD_ID : null
if (values.chat && !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(thread || ''))
  fail('--chat requires CODEX_THREAD_ID from the current Codex chat')

const dir = import.meta.dirname
const project = resolve(process.env.FOLIATE_PROJECT || join(homedir(), 'git/foliate'))
const local = existsSync(join(project, 'pyproject.toml'))
if (process.env.FOLIATE_PROJECT && !local) fail('Set FOLIATE_PROJECT to your Foliate checkout.')
const python = local ? ['--frozen', '--project', project] :
  ['--quiet', '--no-project', '--python', '>=3.12', '--with', 'foliate==0.13.0']
const roots = new Set(), documents = new Map(), urls = new Map()
const images = {'.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg',
  '.webp':'image/webp', '.gif':'image/gif', '.svg':'image/svg+xml', '.avif':'image/avif'}

function vault(path) {
  for (let p = dirname(path); p !== dirname(p); p = dirname(p))
    if (existsSync(join(p, '.obsidian'))) return p
  return dirname(path)
}

function register(root, path) {
  if (urls.has(path)) return urls.get(path)
  const name = relative(root, path)
  if (!roots.has(root) || name.split(sep).some(p => p.startsWith('.'))) return null
  const type = images[extname(path).toLowerCase()]
  if (!type && !/\.md$/i.test(name)) return null
  const key = randomUUID(), url = '/' + key + (type ? '/image' : '/')
  documents.set(key, {path, root, name, type})
  urls.set(path, url)
  return url
}

const initial = positionals.map(arg => {
  if (!/\.md$/i.test(arg) || !statSync(arg, {throwIfNoEntry:false})?.isFile())
    fail('Expected an existing Markdown file: ' + arg)
  const path = realpathSync(arg), root = vault(path)
  roots.add(root)
  return register(root, path) || fail('Cannot preview this file: ' + arg)
})

prepareCheckout()
const assets = new Map([
  ['', ['index.html','text/html']],
  ['viewer.mjs', ['viewer.mjs','text/javascript']],
  ['viewer.css', ['viewer.css','text/css']],
  ['purify.mjs', ['../node_modules/dompurify/dist/purify.es.mjs','text/javascript']],
  ['katex.mjs', ['../node_modules/katex/dist/katex.mjs','text/javascript']],
  ['contrib/auto-render.mjs', ['../node_modules/katex/dist/contrib/auto-render.mjs','text/javascript']],
  ['katex.css', ['../node_modules/katex/dist/katex.min.css','text/css']],
])
const run = promisify(execFile)
async function render(doc) {
  const {stdout} = await run('uv', ['run', ...python, 'python', '-I',
    join(dir, 'render.py'), doc.path, doc.root, ...roots],
    {cwd:dir, maxBuffer:16*1024*1024, timeout:65000})
  const note = JSON.parse(stdout)
  note.links = note.links.map(([root, path]) => register(root, path))
  return JSON.stringify({...note, vault:basename(doc.root), name:doc.name, chat:!!thread})
}

let origin
const server = createServer(async (req, res) => {
  const [, key, ...parts] = req.url.split('/')
  const doc = documents.get(key), asset = parts.join('/')
  const error = code => res.writeHead(code).end()
  if (!doc || !parts.length || 'http://' + req.headers.host !== origin) return error(404)
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  try {
    if (req.method === 'POST' && asset === 'comment' && !doc.type)
      return await queue(req, res, origin, thread, () => doc.name)
    if (req.method !== 'GET') return error(405)
    if (doc.type) {
      if (asset !== 'image' || realpathSync(doc.path) !== doc.path) return error(404)
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'")
      return res.writeHead(200, {'Content-Type':doc.type}).end(readFileSync(doc.path))
    }
    if (asset === 'note') {
      if (realpathSync(doc.path) !== doc.path) return error(404)
      const stat = statSync(doc.path, {bigint:true})
      const tag = '"' + [stat.ino,stat.mtimeNs,stat.size].join('-') + '"'
      if (req.headers['if-none-match'] === tag) return error(304)
      const body = await render(doc)
      return res.writeHead(200, {'Content-Type':'application/json', ETag:tag}).end(body)
    }
    const font = /^fonts\/KaTeX_[\w-]+\.woff2$/.test(asset)
    const entry = font ? ['../node_modules/katex/dist/' + asset, 'font/woff2'] : assets.get(asset)
    if (!entry) return error(404)
    res.writeHead(200, {'Content-Type':entry[1]}).end(readFileSync(join(dir, entry[0])))
  } catch (e) {
    if (e.stderr) console.error(e.stderr)
    if (!res.headersSent) error(e.code === 'ENOENT' ? 404 : 503)
    else res.end()
  }
})
server.listen(0, '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port
  for (const path of initial) {
    console.log(origin + path)
    if (!values['no-open']) execFile(process.platform === 'darwin' ? 'open' : 'xdg-open',
      [origin + path], err => { if (err) console.error(err.message) })
  }
})
