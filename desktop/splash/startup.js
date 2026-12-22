const $ = (q) => document.querySelector(q)
const button = (action) => $('[data-act="' + action + '"]')
const dialog = $('#confirm-dialog')
const shareDialog = $('#share-dialog')
const labels = {
  starting: '正在启动',
  stopping: '正在停止',
  stopped: '服务已停止',
  running: '服务运行中',
  waiting: '正在检查连接',
  error: '服务不可用',
}
const jobs = {
  backup: '正在备份数据库…',
  update: '正在检查更新…',
  release: '正在备份，完成后打开下载页…',
}
let state = {},
  dismissed = '',
  pending = ''
for (const el of document.querySelectorAll('[data-icon]'))
  el.insertAdjacentHTML('afterbegin', icons[el.dataset.icon])

function render(s) {
  const showLan = !s.lan?.restored && state.lan?.phase !== 'active' && s.lan?.phase === 'active'
  state = s
  if (s.smoke && s.phase === 'running') send('quit')
  button('takeover').hidden = !s.legacy
  document.body.dataset.phase = s.phase
  $('#phase').textContent = labels[s.phase]
  $('#version').textContent = s.version ? 'v' + s.version : ''
  if (s.url) $('#url').textContent = s.url
  const time = s.uptime || 0
  $('#uptime').textContent =
    s.phase === 'running'
      ? [Math.floor(time / 3600), Math.floor(time / 60) % 60, time % 60]
          .map((n) => String(n).padStart(2, '0'))
          .join(':')
      : '—'
  $('#memory').textContent = s.memory ? s.memory + ' MB' : '—'
  const busy = ['starting', 'stopping'].includes(s.phase)
  const off = ['error', 'stopped'].includes(s.phase)
  button('start').disabled = !off
  button('restart').disabled = busy || off
  button('stop').disabled = off || s.phase === 'stopping'
  button('open').disabled = s.phase !== 'running'
  renderSharing(s)
  if (showLan && !dialog.open && !shareDialog.open) showCode('lan')
  for (const k of ['auto', 'tray', 'browser'])
    button(k).setAttribute('aria-checked', String(!!s[k]))
  for (const k of ['backup', 'update', 'release']) button(k).disabled = !!s.job
  const msg =
    s.error ||
    jobs[s.job] ||
    s.buildError ||
    s.notice ||
    s.cloud?.warning ||
    (s.legacy ? '旧版网页服务正在运行。' : '')
  $('#feedback').hidden = !msg || (!s.legacy && msg === dismissed)
  $('#dismiss').hidden = !!s.legacy
  $('#feedback').classList.toggle('error', !!s.error || msg === s.buildError)
  $('#feedback span').textContent = msg
  button('release').hidden = !msg.startsWith('发现新版本')
}
async function send(action) {
  if (action !== 'status') dismissed = ''
  try {
    const result = await window.__TAURI__.core.invoke('panel', { action })
    if (action === 'status') render(result)
  } catch (e) {
    render({ ...state, phase: 'error', error: String(e) })
  }
}
for (const el of document.querySelectorAll('[data-act]')) {
  el.onclick = () => {
    const action = el.dataset.act
    if (
      action === 'takeover' ||
      (['stop', 'restart'].includes(action) && !['stopped', 'error'].includes(state.phase))
    ) {
      pending = action
      $('#title').textContent = {
        takeover: '停止旧服务并接管？',
        stop: '停止服务？',
        restart: '重启服务？',
      }[action]
      $('#confirm').textContent =
        action === 'stop' ? '停止服务' : action === 'restart' ? '重启服务' : '接管服务'
      dialog.showModal()
    } else send(action)
  }
}
function closeDialog(confirm, target = dialog) {
  if (target.classList.contains('closing')) return
  target.classList.add('closing')
  setTimeout(
    () => {
      target.close()
      target.classList.remove('closing')
      if (confirm) send(pending)
    },
    matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 130
  )
}
$('#cancel').onclick = () => closeDialog(false)
$('#confirm').onclick = () => closeDialog(true)
dialog.oncancel = (e) => {
  e.preventDefault()
  closeDialog(false)
}
const cloudActions = {
  off: '创建并打开',
  starting: '准备中 · 取消',
  downloading: '下载中 · 取消',
  connecting: '申请网址中 · 取消',
  assigned: '取消',
  checking: '关闭通道',
  unverified: '关闭通道',
  active: '关闭通道',
  stopping: '关闭中…',
}
function renderSharing(s) {
  const lan = s.lan?.phase || 'off'
  const cloud = s.cloud?.phase || 'off'
  const enabled = s.lanEnabled || lan === 'active'
  $('#lan').disabled = ['starting', 'stopping'].includes(lan) || (!enabled && s.phase !== 'running')
  $('#lan').setAttribute('aria-checked', String(enabled))
  $('#lan-offline').hidden = !enabled || lan !== 'off' || s.phase !== 'running'
  $('#lan-code').hidden = lan !== 'active'
  $('#lan-code b').textContent = s.lan?.url?.replace('http://', '') || ''
  const url = s.cloud?.url || ''
  const cloudStatus = {
    assigned: '连接中',
    checking: '验证中',
    unverified: '待确认',
    active: '已连接',
  }[cloud]
  const link = $('#cloud-link')
  if (url && $('#cloud-url').textContent !== url) {
    $('#cloud-url').textContent = url
    $('[data-act="copy-cloud"]').setAttribute('aria-label', '复制临时公网网址 ' + url)
  }
  link.inert = !url
  $('#cloud-code').hidden = !url
  if (url && $('#cloud-code b').textContent !== cloudStatus)
    $('#cloud-code b').textContent = cloudStatus
  $('#share-open').disabled = shareDialog.dataset.kind === 'cloud' && cloud === 'assigned'
  const toggle = $('#cloud')
  toggle.disabled = cloud === 'stopping' || (cloud === 'off' && s.phase !== 'running')
  if (toggle.textContent !== cloudActions[cloud]) toggle.textContent = cloudActions[cloud]
  toggle.dataset.active = String(!!url)
  toggle.title =
    cloud === 'off'
      ? '创建临时公网网址并在浏览器打开。知道网址的人可访问登录页，停止服务后失效。'
      : '关闭后网址失效，公网连接将断开'
  toggle.setAttribute('aria-description', toggle.title)
  if (shareDialog.open && !s[shareDialog.dataset.kind]?.url) closeDialog(false, shareDialog)
}
function toggleShare(kind) {
  const active =
    (kind === 'lan' && state.lanEnabled) || (state[kind]?.phase && state[kind].phase !== 'off')
  send(active ? 'stop-' + kind : kind)
}
$('#lan').onclick = () => toggleShare('lan')
$('#cloud').onclick = () => toggleShare('cloud')
function showCode(kind) {
  const entry = state[kind]
  if (!entry?.qr) return
  shareDialog.dataset.kind = kind
  $('#share-open').disabled = entry.phase === 'assigned'
  $('#share-title').textContent = kind === 'lan' ? '局域网访问' : '临时公网网址'
  $('#share-url').textContent = entry.url
  const canvas = $('#share-dialog canvas')
  const size = Math.floor(236 / entry.qr.length)
  canvas.width = canvas.height = size * entry.qr.length
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#111'
  entry.qr.forEach((row, y) => {
    for (let x = 0; x < row.length; x++)
      if (row[x] === '1') ctx.fillRect(x * size, y * size, size, size)
  })
  shareDialog.showModal()
}
$('#lan-code').onclick = () => showCode('lan')
$('#cloud-code').onclick = () => showCode('cloud')
$('#close-share').onclick = () => closeDialog(false, shareDialog)
shareDialog.oncancel = (e) => {
  e.preventDefault()
  closeDialog(false, shareDialog)
}
$('#share-open').onclick = () => send('open-' + shareDialog.dataset.kind)
$('#share-copy').onclick = () => {
  send('copy-' + shareDialog.dataset.kind)
  closeDialog(false, shareDialog)
}
$('#dismiss').onclick = () => {
  dismissed = $('#feedback span').textContent
  $('#feedback').hidden = true
}
async function poll() {
  await send('status')
  setTimeout(poll, document.hidden ? 1500 : 400)
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) send('status')
})
poll()
