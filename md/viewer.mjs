import purify from './purify.mjs'
import renderMath from './contrib/auto-render.mjs'

const $ = selector => document.querySelector(selector)
const main = $('main'), article = $('article'), status = $('#status'), back = $('#back')
const add = $('#add'), panel = $('aside'), field = $('textarea'), send = $('#send')
const cancel = $('#cancel'), copy = $('#copy'), error = $('#error'), toast = $('output')
const where = $('#where'), passage = $('aside blockquote')
let version = '', busy = false, timer

function display(note) {
  const content = purify.sanitize(note.html, {
    RETURN_DOM_FRAGMENT:true, FORBID_TAGS:['style','form','button','input','textarea','select','audio','video','source','use','foreignObject'],
    FORBID_ATTR:['style','srcset','name','autofocus','contenteditable','ping'],
  })
  for (const el of content.querySelectorAll('a,img')) {
    const target = note.links[el.dataset.ref]
    if (typeof target === 'string' && target.startsWith('/')) {
      if (el.tagName === 'IMG') el.src = target
      else el.href = target + (el.dataset.anchor ? '#' + encodeURIComponent(el.dataset.anchor) : '')
    } else if (el.tagName === 'IMG') el.remove()
    else if (/^https?:\/\//i.test(el.getAttribute('href'))) {
      el.target = '_blank'
      el.rel = 'noopener noreferrer'
    }
  }
  renderMath(content, {delimiters:[{left:'$$',right:'$$',display:true},
    {left:'$',right:'$',display:false}], throwOnError:false, ignoredClasses:['no-katex']})
  const title = $('h1')
  const first = content.firstElementChild
  if (/^H[12]$/.test(first?.tagName) && first.textContent.trim() === note.title) first.remove()
  title.textContent = note.title
  $('#authors').textContent = note.authors
  $('#vault').textContent = note.vault
  $('#path').textContent = note.name
  $('#path').title = where.textContent = note.vault + '/' + note.name
  document.title = note.title + ' · Live'
  $('#open').href = 'obsidian://open?vault=' + encodeURIComponent(note.vault) + '&file=' + encodeURIComponent(note.name)
  $('#open').hidden = false
  send.hidden = !note.chat
  article.classList.toggle('paper', note.name.startsWith('Paper/'))
  article.replaceChildren(content)
  if (!version && location.hash) {
    const id = decodeURIComponent(location.hash.slice(1))
    article.querySelector('#' + CSS.escape(id))?.scrollIntoView()
  }
}

function state(message) {
  status.classList.toggle('live', message === 'Live')
  status.textContent = message
}
const selected = () => !getSelection().isCollapsed && main.contains(getSelection().anchorNode)
async function refresh() {
  if (busy || document.hidden || !panel.hidden || selected()) return
  busy = true
  try {
    const r = await fetch('note', {headers:{'If-None-Match':version}})
    if (r.status === 304) return state(article.dataset.status)
    if (!r.ok) return state(r.status === 404 ? 'File missing' : 'Cannot render')
    const note = await r.json()
    if (!panel.hidden || selected()) return
    display(note)
    version = r.headers.get('ETag')
    state(article.dataset.status = note.unclosed ? 'Unclosed %%' : 'Live')
  } catch (e) { state('Reconnecting…'); console.error(e) }
  finally { busy = false }
}
back.hidden = !window.navigation?.canGoBack
back.onclick = () => history.back()
document.onvisibilitychange = refresh
refresh()
setInterval(refresh, 1100)

function selection() {
  add.hidden = true
  const s = getSelection()
  if (!panel.hidden || !selected() || !main.contains(s.focusNode)) return
  const quote = s.toString().replace(/\s+/g, ' ').trim()
  const box = s.getRangeAt(0).getBoundingClientRect()
  if (!quote || box.bottom < 50 || box.top > innerHeight) return
  passage.textContent = quote
  add.hidden = false
  add.style.left = Math.min(innerWidth - add.offsetWidth - 8, Math.max(8, box.left)) + 'px'
  add.style.top = (box.bottom < innerHeight - 45 ? box.bottom + 5 : Math.max(52, box.top - 40)) + 'px'
}
document.onselectionchange = window.onscroll = window.onresize = selection
add.onmousedown = e => e.preventDefault()
add.onclick = () => {
  panel.classList.toggle('top', add.getBoundingClientRect().top > innerHeight / 2)
  add.hidden = true
  error.textContent = ''
  panel.hidden = false
  field.focus({preventScroll:true})
}
cancel.onclick = () => {
  field.value = ''
  panel.hidden = true
  getSelection().removeAllRanges()
}
function notify(message) {
  clearTimeout(timer)
  toast.textContent = message
  toast.hidden = false
  timer = setTimeout(() => toast.hidden = true, 3500)
}
copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText([where.textContent, '> ' + passage.textContent, '', field.value.trim()].join('\n'))
    notify('Copied')
  } catch { error.textContent = 'Clipboard unavailable. Select and copy manually.' }
}
field.onkeydown = e => {
  if (e.key === 'Escape') cancel.click()
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !send.hidden) {
    e.preventDefault()
    send.click()
  }
}
send.onclick = async () => {
  const comment = field.value.trim()
  if (!comment) return field.focus()
  send.disabled = cancel.disabled = field.readOnly = true
  error.textContent = ''
  try {
    const r = await fetch('comment', {method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({quote:passage.textContent, comment})})
    const message = await r.text()
    if (r.ok) { cancel.onclick(); notify(message) }
    else error.textContent = message || (r.status === 413 ? 'Shorten the selection or comment.' : 'Could not queue. Copy instead.')
  } catch { error.textContent = 'Connection lost. Check the chat before retrying.' }
  finally { send.disabled = cancel.disabled = field.readOnly = false }
}
