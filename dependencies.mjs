import {execFileSync} from 'node:child_process'
import {existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'

export function prepareCheckout() {
  const cwd = import.meta.dirname
  if (!existsSync(join(cwd, '.git'))) return
  const pkg = path => JSON.parse(readFileSync(join(cwd, path, 'package.json'), 'utf8'))
  for (const [name, version] of Object.entries(pkg('.').dependencies)) {
    const path = 'node_modules/' + name
    if (existsSync(join(cwd, path, 'package.json')) && pkg(path).version === version) continue
    execFileSync('npm', ['ci', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund'],
      {cwd, stdio:['ignore', 2, 2]})
    break
  }
}
