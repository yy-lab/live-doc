import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'

const cli = join(import.meta.dirname, '../pdf/cli.mjs')
const thread = '12345678-1111-2222-3333-444444444444'
function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'live-pdf-test-'))
  t.after(() => rmSync(cwd, {recursive:true, force:true}))
  const write = (file, text) => writeFileSync(join(cwd, file), text, {mode:0o700})
  write('codex', '#!/bin/sh\nprintf "%s\\n" "$@" > args\n')
  async function launch(...args) {
    const child = spawn(cli, ['--no-open', ...args], {
      cwd, stdio:['ignore','pipe','inherit'],
      env:{...process.env, CODEX_THREAD_ID:thread, PATH:cwd + ':' + process.env.PATH},
    })
    t.after(() => child.kill())
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
    return (await lines.next()).value
  }
  return {cwd, write, launch}
}
const note = {page:2, quote:'Two\nlines', comment:'What about "$HOME"?'}
function post(url, data = note, origin = new URL(url).origin) {
  return fetch(url + 'comment', {method:'POST', headers:{origin, 'content-type':'application/json'},
    body:JSON.stringify(data)})
}
async function updated(url, previous = '') {
  for (let i = 0; i < 60; i++) {
    const r = await fetch(url + 'paper.pdf', {headers:{'if-none-match':previous}})
    if (r.ok) return r
    await delay(200)
  }
  assert.fail('No PDF update')
}

test('private URLs, conditional reload, partial writes, and copy-only mode', async t => {
  const {write, launch} = workspace(t)
  write('a file.pdf', '%PDF-1.5\n%%EOF')
  const url = await launch('a file.pdf')
  for (const asset of ['', 'viewer.mjs', 'pdf.mjs', 'pdf.worker.mjs', 'viewer.css'])
    assert.equal((await fetch(url + asset)).status, 200, asset)
  assert.equal((await fetch(new URL('/paper.pdf', url))).status, 404)
  assert.equal((await post(url)).status, 403)
  const tag = (await updated(url)).headers.get('etag')
  assert.equal((await fetch(url+'paper.pdf', {headers:{'if-none-match':tag}})).status, 304)
  write('a file.pdf', '%PDF-1.6')
  await delay(400)
  assert.equal((await fetch(url+'paper.pdf')).status, 503)
  write('a file.pdf', '%PDF-1.6\n%%EOF')
  assert.match(await (await updated(url, tag)).text(), /1\.6/)
})

test('only an explicit same-origin note goes to the original chat', async t => {
  const {cwd, write, launch} = workspace(t)
  write('paper.pdf', '%PDF-1.5\n%%EOF')
  const url = await launch('--chat', 'paper.pdf')
  assert.equal((await post(url, note, 'https://example.org')).status, 403)
  assert.equal((await post(url, {...note, comment:' '})).status, 400)
  assert.equal((await post(url, {...note, thread:'other'})).status, 200)
  assert.equal(readFileSync(join(cwd, 'args'), 'utf8'),
    'queue\n--thread\n' + thread + '\n--message\npaper.pdf, p. 2\n> Two lines\n\n' + note.comment + '\n--resume\n')
})

const hasTex = ['latexmk','latexdiff'].every(name => !spawnSync(name, ['--version']).error)
test('LaTeX diff follows changes without editing either source', {skip:!hasTex}, async t => {
  const {cwd, write, launch} = workspace(t)
  const tex = word => '\\documentclass{article}\n\\begin{document}\n' + word + '\n\\end{document}\n'
  write('old.tex', tex('First'))
  write('new.tex', tex('Second'))
  const url = await launch('--diff', 'old.tex', 'new.tex')
  const first = await updated(url)
  write('new.tex', tex('Third'))
  const second = await updated(url, first.headers.get('etag'))
  assert.notDeepEqual(await first.arrayBuffer(), await second.arrayBuffer())
  assert.equal(readFileSync(join(cwd,'new.tex'),'utf8'), tex('Third'))
  assert.equal(readFileSync(join(cwd,'old.tex'),'utf8'), tex('First'))
})
