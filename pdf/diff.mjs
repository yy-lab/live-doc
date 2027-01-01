import {execFile} from 'node:child_process'
import {copyFileSync, mkdtempSync, renameSync, rmSync, watchFile, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter, dirname, join} from 'node:path'
import {promisify} from 'node:util'

const run = promisify(execFile)
export async function watchDiff(before, after, state) {
  const dir = mkdtempSync(join(tmpdir(), 'live-pdf-'))
  const tex = join(dir, 'redline.tex'), output = join(dir, 'preview.pdf')
  process.on('exit', () => rmSync(dir, {recursive:true, force:true}))
  for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal, () => process.exit())
  const env = {...process.env}
  for (const key of ['TEXINPUTS','BIBINPUTS','BSTINPUTS'])
    env[key] = ['.', dirname(after), env[key] || ''].join(delimiter)

  let busy = false, pending = false
  async function rebuild() {
    if (busy) { pending = true; return }
    busy = true
    try {
      const {stdout} = await run('latexdiff', ['--graphics-markup=0', '--disable-citation-markup',
        '--math-markup=0', before, after], {maxBuffer:16 * 1024 * 1024})
      writeFileSync(tex, stdout)
      await run('latexmk', ['-pdf', '-interaction=nonstopmode', '-halt-on-error',
        '-outdir=' + dir, tex], {env, maxBuffer:16 * 1024 * 1024})
      copyFileSync(join(dir, 'redline.pdf'), output + '.tmp')
      renameSync(output + '.tmp', output)
      state.failed = false
    } catch (err) {
      state.failed = true
      console.error('Diff build failed', err.stdout?.slice(-1200), err.message)
    } finally {
      busy = false
      if (pending) { pending = false; await rebuild() }
    }
  }
  for (const path of [before, after]) watchFile(path, {interval:750}, rebuild)
  await rebuild()
  return output
}
