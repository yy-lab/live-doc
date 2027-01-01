import {getDocument, GlobalWorkerOptions, TextLayer} from './pdf.mjs'
GlobalWorkerOptions.workerSrc = './pdf.worker.mjs'
const $ = s => document.querySelector(s)
const main = $('main'), status = $('#status'), num = $('#num')
const {title, chat} = await (await fetch('info')).json()
document.title = title + ' · Live'
$('header strong').textContent = title
const pageTop = 51, cssPerPoint = 96 / 72
const zoom = $('#zoom'), smaller = $('#smaller'), larger = $('#larger')
const levels = [10, 15, 20, 25, 33, 40, 50, 60, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400]
for (const level of levels) zoom.add(new Option(level + '%', level))
let version = '', doc, layout = '', busy = false, pending = false
let columns = 1, pairWidth = Infinity

function setZoom(value) {
  if (!value) return
  zoom.value = value
  refresh()
}
function step(direction) {
  const current = Number(zoom.value) || Number(main.children[position()[0]-1]?.dataset.percent)
  setZoom(direction > 0 ? levels.find(n => n > current) : levels.findLast(n => n < current))
}
smaller.onclick = () => step(-1)
larger.onclick = () => step(1)
zoom.onchange = () => refresh()
window.addEventListener('keydown', e => {
  if (e.altKey || e.target.matches('textarea,input') || e.isComposing) return
  const keys = e.ctrlKey || e.metaKey ? ['-', '=', '+', '0'] : ['w', 'h']
  if (!keys.includes(e.key)) return
  e.preventDefault()
  if (e.key === 'w') setZoom('width')
  else if (e.key === 'h') setZoom('height')
  else if (e.key === '0') setZoom(zoom.value === 'width' ? 'height' : 'width')
  else step(e.key === '-' ? -1 : 1)
})
let resizeTimer
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(refresh, 100)
})

function position() {
  if (!main.children.length) return [+location.hash.slice(1) || 1, 0]
  const last = Math.max(0, [...main.children].findLastIndex(p => p.offsetTop <= scrollY + pageTop + 9))
  const first = last - last % columns
  const i = +num.value === last + 1 ? last : first
  const page = main.children[i]
  return [i+1, Math.max(0, (scrollY + pageTop - page.offsetTop) / page.offsetHeight)]
}
function jump(n, frac = 0, left = scrollX) {
  const i = Math.max(1, Math.min(main.children.length, n))
  const page = main.children[i-1]
  if (page) scrollTo(left, page.offsetTop - pageTop + frac * page.offsetHeight)
  num.value = i
}
function turn(direction) {
  const row = Math.floor((position()[0] - 1) / columns)
  const target = (row + direction) * columns + 1
  if (target >= 1 && target <= main.childElementCount) jump(target)
}
$('#prev').onclick = () => turn(-1)
$('#next').onclick = () => turn(1)
main.onpointerdown = e => {
  const page = e.target.closest('article')
  if (page && columns === 2) num.value = page.dataset.page
}
num.onchange = () => jump(+num.value)
num.onkeydown = e => { if (e.key === 'Enter') num.blur() }
window.onscroll = () => { if (document.activeElement !== num) num.value = position()[0] }

const trail = []
$('#back').onclick = () => {
  jump(...trail.pop())
  $('#back').hidden = !trail.length
}
async function follow(dest) {
  const target = typeof dest === 'string' ? await doc.getDestination(dest) : dest
  if (!target) return notify('Missing destination')
  const [ref, mode, x, y] = target
  const n = 1 + (Number.isInteger(ref) ? ref : await doc.getPageIndex(ref))
  const view = (await doc.getPage(n)).getViewport({scale:1})
  const top = ['FitH','FitBH'].includes(mode.name) ? x : mode.name === 'XYZ' ? y : null
  const offset = top == null ? 0 : view.convertToViewportPoint(x || 0, top)[1] / view.height
  trail.push(position())
  $('#back').hidden = false
  jump(n, Math.max(0, offset - 0.025))
}
async function links(page, el, viewport) {
  for (const {subtype, rect, url, dest} of await page.getAnnotations()) {
    if (subtype !== 'Link' || !rect) continue
    const a = document.createElement('a')
    if (url && /^(https?:\/\/|mailto:)/i.test(url)) {
      a.href = a.title = url
      a.rel = 'noopener noreferrer'
      a.target = '_blank'
    } else if (dest) {
      a.href = '#'
      a.title = typeof dest === 'string' ? dest : 'Go to reference'
      a.onclick = e => {
        e.preventDefault()
        follow(dest).catch(() => notify('Missing destination'))
      }
    } else continue
    const [x,y,u,v] = viewport.convertToViewportRectangle(rect)
    Object.assign(a.style, {left:Math.min(x,u)+'px', top:Math.min(y,v)+'px',
      width:Math.abs(u-x)+'px', height:Math.abs(v-y)+'px'})
    el.append(a)
  }
}

const add = $('#add'), panel = $('aside'), comment = $('textarea'), send = $('#send')
let selection, timer
function notify(message) {
  clearTimeout(timer)
  $('output').textContent = message
  $('output').hidden = false
  timer = setTimeout(() => $('output').hidden = true, 4200)
}
document.onselectionchange = () => {
  const s = getSelection()
  add.hidden = true
  if (!panel.hidden || !s.rangeCount || s.isCollapsed || !main.contains(s.anchorNode) ||
      !main.contains(s.focusNode)) return
  const range = s.getRangeAt(0)
  const node = range.startContainer
  const article = (node.parentElement.closest('article') || node.closest?.('article'))
  const quote = s.toString().replace(/\s+/g, ' ').trim()
  if (!article || !quote) return
  const box = range.getBoundingClientRect()
  selection = {page:+article.dataset.page, quote}
  add.hidden = false
  add.style.left = Math.min(innerWidth - add.offsetWidth - 8, Math.max(8, box.left)) + 'px'
  add.style.top = (box.bottom < innerHeight - 42 ? box.bottom + 5 : Math.max(45, box.top - 36)) + 'px'
}
add.onmousedown = e => e.preventDefault()
add.onclick = () => {
  panel.classList.toggle('top', add.getBoundingClientRect().top > innerHeight / 2)
  add.hidden = true
  $('#where').textContent = title + ', p. ' + selection.page
  $('blockquote').textContent = selection.quote
  $('#error').textContent = ''
  panel.hidden = false
  comment.focus({preventScroll:true})
}
function closePanel() {
  panel.hidden = true
  comment.value = ''
  getSelection().removeAllRanges()
}
$('#cancel').onclick = closePanel
$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText([$('#where').textContent, '> ' + selection.quote, '', comment.value.trim()].join('\n'))
    notify('Copied')
  } catch { $('#error').textContent = 'Clipboard unavailable. Select and copy manually.' }
}
send.hidden = !chat
if (chat) {
  send.title = 'Queue in Codex chat ' + chat + '… (Enter)'
  comment.placeholder = 'Enter to send · Shift+Enter for a new line'
}
comment.onkeydown = e => {
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Escape' && !send.disabled) closePanel()
  if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !send.hidden) {
    e.preventDefault()
    if (!e.repeat) send.click()
  }
}
send.onclick = async () => {
  if (!comment.value.trim()) return comment.focus()
  send.disabled = $('#cancel').disabled = comment.readOnly = true
  $('#error').textContent = ''
  try {
    const result = await fetch('comment', {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...selection, comment:comment.value.trim()})})
    const message = await result.text()
    if (!result.ok) {
      $('#error').textContent = message || (result.status === 413 ? 'Shorten the selection or comment.' : 'Could not queue. Copy instead.')
      return
    }
    closePanel()
    notify(message)
  } catch { $('#error').textContent = 'Connection lost. Check the chat before retrying.' }
  finally { send.disabled = $('#cancel').disabled = comment.readOnly = false }
}

async function render(page, mode, available) {
  const scale = Number(mode) ? cssPerPoint * Number(mode) / 100 :
    available / page.getViewport({scale:1})[mode]
  const viewport = page.getViewport({scale})
  const dpr = Math.min(2, devicePixelRatio, Math.sqrt(16e6 / (viewport.width * viewport.height)))
  const el = document.createElement('article'), layer = document.createElement('div')
  el.dataset.page = page.pageNumber
  el.dataset.percent = scale / cssPerPoint * 100
  el.style.width = viewport.width + 'px'
  el.style.setProperty('--page-height', viewport.height + 'px')
  el.style.setProperty('--total-scale-factor', scale)
  layer.className = 'textLayer'
  el.append(layer)
  await Promise.all([links(page, el, viewport),
    new TextLayer({container:layer, textContentSource:page.streamTextContent(), viewport}).render()])
  el.paint = async () => {
    if (el.querySelector('canvas')) return
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width * dpr)
    canvas.height = Math.ceil(viewport.height * dpr)
    el.prepend(canvas)
    await page.render({canvas, canvasContext:canvas.getContext('2d'), viewport, transform:[dpr,0,0,dpr,0,0]}).promise
  }
  return el
}
const nearby = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (isIntersecting) target.paint().catch(() => target.querySelector('canvas')?.remove())
    else target.querySelector('canvas')?.remove()
  }
}, {rootMargin:'150% 0px'})

async function refresh() {
  if (busy) { pending = true; return }
  busy = true
  try {
    const r = await fetch('paper.pdf', {headers:{'If-None-Match':version}})
    const mode = zoom.value
    const width = document.documentElement.clientWidth - 16
    const available = mode === 'width' ? width :
      mode === 'height' ? Math.max(1, document.documentElement.clientHeight - pageTop - 9) : 0
    const nextLayout = [mode, available, devicePixelRatio].join(':')
    if (r.status === 304 && layout === nextLayout) {
      if ((width >= pairWidth) !== (columns === 2)) {
        const [n, frac] = position()
        arrange(width)
        jump(n, frac)
      }
      status.textContent = '● Live'
      return
    }
    if (!r.ok && r.status !== 304) {
      status.textContent = r.status === 422 ? 'Diff build failed' : 'Updating…'
      return
    }
    const pdf = r.status === 304 ? doc : await getDocument({data:await r.arrayBuffer(), isEvalSupported:false}).promise
    const pages = []
    for (let n = 1; n <= pdf.numPages; n++) pages.push(await render(await pdf.getPage(n), mode, available))
    const current = Math.min(position()[0], pages.length)
    await pages[current-1]?.paint()
    const [n, frac] = position(), old = doc
    const center = (scrollX + innerWidth / 2) / main.offsetWidth
    nearby.disconnect()
    main.replaceChildren(...pages)
    pairWidth = mode === 'height' && pages.length > 1 ?
      2 * Math.max(...pages.map(p => parseFloat(p.style.width))) + 9 : Infinity
    arrange(width)
    for (const page of pages) nearby.observe(page)
    doc = pdf
    version = r.headers.get('ETag') || version
    num.max = pdf.numPages
    $('#total').textContent = '/ ' + pdf.numPages
    jump(n, mode === 'height' && layout !== nextLayout ? 0 : frac, center * main.offsetWidth - innerWidth / 2)
    layout = nextLayout
    smaller.disabled = Number(mode) === levels[0]
    larger.disabled = Number(mode) === levels.at(-1)
    if (old && old !== pdf) old.destroy()
    status.textContent = '● Live'
  } catch (error) { status.textContent = 'Reconnecting…'; console.error(error) }
  finally {
    busy = false
    if (pending) { pending = false; refresh() }
  }
}
function arrange(width) {
  columns = width >= pairWidth ? 2 : 1
  main.classList.toggle('pairs', columns === 2)
}
refresh()
setInterval(refresh, 1100)
