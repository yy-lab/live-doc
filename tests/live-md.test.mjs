import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync,
        symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import test from 'node:test'

const cli = join(import.meta.dirname, '../md/cli.mjs')
const thread = '12345678-1111-2222-3333-444444444444'

function workspace(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'live-md-')))
  t.after(() => rmSync(cwd, {recursive:true, force:true}))
  for (const dir of ['one/.obsidian','one/Paper','two/.obsidian'])
    mkdirSync(join(cwd,dir), {recursive:true})
  const write = (path, body) => writeFileSync(join(cwd,path), body, {mode:0o700})
  write('codex', '#!/bin/sh\nprintf "%s\\n" "$@" > args\n')
  async function launch(...args) {
    const child = spawn(cli, ['--no-open',...args], {cwd, stdio:['ignore','pipe','inherit'],
      env:{...process.env, CODEX_THREAD_ID:thread, PATH:cwd + ':' + process.env.PATH}})
    t.after(() => child.kill())
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
    const url = (await lines.next()).value
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[\da-f-]+\/$/)
    return url
  }
  return {cwd,write,launch}
}

const note = {quote:'Two\nlines',comment:'Test "$HOME"',thread:'ignored',path:'ignored'}
function post(url, data = note, origin = new URL(url).origin) {
  return fetch(url + 'comment', {method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify(data)})
}

test('Foliate content, private URLs, missing files and atomic saves', async t => {
  const {cwd,write,launch} = workspace(t)
  write('one/Paper/A B.md','---\ntitle: A note\npublic: false\n---\n**Hello** %%private%%')
  const url = await launch('one/Paper/A B.md')
  for (const asset of ['', 'viewer.mjs', 'viewer.css', 'purify.mjs', 'katex.mjs', 'contrib/auto-render.mjs', 'katex.css', 'fonts/KaTeX_Main-Regular.woff2'])
    assert.equal((await fetch(url + asset)).status, 200, asset)
  assert.equal((await fetch(new URL('/note',url))).status,404)
  assert.equal((await fetch(url + 'Paper/A%20B.md')).status,404)
  assert.equal((await post(url)).status,403)
  const r = await fetch(url + 'note')
  const {title,html,name,chat} = await r.json()
  assert.equal(title,'A note')
  assert.equal(name,'Paper/A B.md')
  assert.equal(chat,false)
  assert.match(html,/<strong>Hello<\/strong>/)
  assert.doesNotMatch(html,/private/)
  const headers = {'If-None-Match':r.headers.get('etag')}
  assert.equal((await fetch(url + 'note',{headers})).status,304)
  renameSync(join(cwd,'one/Paper/A B.md'),join(cwd,'temp.md'))
  assert.equal((await fetch(url + 'note')).status,404)
  write('one/Paper/A B.md','## Replacement')
  assert.match((await (await fetch(url + 'note',{headers})).json()).html,/Replacement/)
})

test('aliases, headings, local images, relative paths and explicitly opened vaults', async t => {
  const {write,launch} = workspace(t)
  write('one/Topic.md','[[Paper/A B#Two words|Details]] [[A B]] [same](Paper/A%20B.md)\n\n' +
    '![[local.png]]\n\n[other](obsidian://open?vault=two&file=Topic)')
  write('one/Paper/A B.md','## Two words')
  write('one/local.png','image')
  write('two/Topic.md','Other vault')
  const url = await launch('one/Topic.md','two/Topic.md')
  const {links,html} = await (await fetch(url + 'note')).json()
  assert.match(html,/data-anchor="two-words"/)
  assert.match(html,/Details/)
  assert.doesNotMatch(html,/!<img/)
  assert.equal(links.length,5)
  assert.equal(links[0],links[1])
  assert.equal(links[0],links[2])
  const get = i => fetch(new URL(links[i] + 'note', url)).then(r => r.json())
  assert.match((await get(0)).html,/id="two-words"/)
  assert.equal(await (await fetch(new URL(links[3],url))).text(),'image')
  assert.equal((await get(4)).vault,'two')
})

test('no out-of-vault, hidden or ambiguous links and no symlink swaps', async t => {
  const {cwd,write,launch} = workspace(t)
  write('one/Topic.md','[out](../two/A.md) [[.obsidian/Hidden]] [[Escape]] [[Ambiguous]] ' +
    '[outside](obsidian://open?vault=two&file=A) [[Safe]]')
  write('two/A.md','Outside')
  write('one/.obsidian/Hidden.md','Hidden')
  write('one/Safe.md','Inside')
  mkdirSync(join(cwd,'one/Archive'))
  write('one/Archive/Ambiguous.md','A')
  write('one/Paper/Ambiguous.md','B')
  const link = name => symlinkSync(join(cwd,'two/A.md'),join(cwd,'one',name))
  link('Escape.md')
  const url = await launch('one/Topic.md')
  const {links,html} = await (await fetch(url + 'note')).json()
  assert.equal(links.length,1)
  assert.match(html,/class="missing"/)
  renameSync(join(cwd,'one/Safe.md'),join(cwd,'saved.md'))
  link('Safe.md')
  assert.equal((await fetch(new URL(links[0] + 'note',url))).status,404)
})

test('only explicit same-origin comments use the launched thread and vault-relative path', async t => {
  const {cwd,write,launch} = workspace(t)
  write('one/Paper/Topic.md','Two lines')
  const url = await launch('--chat','one/Paper/Topic.md')
  assert.equal((await post(url,note,'https://example.org')).status,403)
  assert.equal((await post(url,{...note,comment:' '})).status,400)
  assert.equal((await post(url,{...note,comment:'a'.repeat(33000)})).status,413)
  assert.equal((await post(url)).status,200)
  assert.equal(readFileSync(join(cwd,'args'),'utf8'),
    'queue\n--thread\n'+thread+'\n--message\nPaper/Topic.md' +
    '\n> Two lines\n\n'+note.comment+'\n--resume\n')
  const bad = spawnSync(cli,['--chat','one/Paper/Topic.md'],{cwd,env:{...process.env,CODEX_THREAD_ID:''}})
  assert.equal(bad.status,1)
  assert.match(bad.stderr.toString(),/CODEX_THREAD_ID/)
})
