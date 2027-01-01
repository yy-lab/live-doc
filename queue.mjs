import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

const run = promisify(execFile)
export async function queue(req, res, origin, thread, location) {
  if (!thread || req.headers.origin !== origin || req.headers['content-type'] !== 'application/json')
    return res.writeHead(403).end()
  if (!(Number(req.headers['content-length']) <= 32768)) return res.writeHead(413).end()
  let body = ''
  req.setEncoding('utf8')
  for await (const data of req) body += data
  let note
  try { note = JSON.parse(body) } catch { return res.writeHead(400).end() }
  const {page, quote, comment} = note || {}
  const where = location(page)
  if (!where || typeof quote !== 'string' || !quote.trim() ||
      typeof comment !== 'string' || !comment.trim()) return res.writeHead(400).end()
  const message = [where, '> ' + quote.replace(/\s+/g, ' '), '', comment].join('\n')
  try {
    const {stderr} = await run('codex', ['queue', '--thread', thread, '--message', message, '--resume'],
                               {timeout:15000})
    res.end(/warn|failed|could not/i.test(stderr) ? 'Queued. Check the chat to resume.' : 'Queued in chat')
  } catch (error) {
    res.writeHead(502).end(error.code === 'ENOENT' ? 'Codex CLI unavailable. Copy instead.' :
      'Queue unconfirmed. Check the chat before retrying.')
  }
}
