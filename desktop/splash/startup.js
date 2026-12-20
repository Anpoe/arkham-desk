const $ = (q) => document.querySelector(q)
const button = (action) => $('[data-act="' + action + '"]')
const dialog = $('dialog')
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
  for (const k of ['auto', 'tray', 'browser'])
    button(k).setAttribute('aria-checked', String(!!s[k]))
  for (const k of ['backup', 'update', 'release']) button(k).disabled = !!s.job
  const msg =
    s.error ||
    jobs[s.job] ||
    s.buildError ||
    s.notice ||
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
      (['stop', 'restart'].includes(action) &&
        !['stopped', 'error'].includes(state.phase))
    ) {
      pending = action
      $('#title').textContent = {
        takeover: '停止旧服务并接管？',
        stop: '停止服务？',
        restart: '重启服务？',
      }[action]
      $('#confirm').textContent =
        action === 'stop'
          ? '停止服务'
          : action === 'restart'
            ? '重启服务'
            : '接管服务'
      dialog.showModal()
    } else send(action)
  }
}
function closeDialog(confirm) {
  if (dialog.classList.contains('closing')) return
  dialog.classList.add('closing')
  setTimeout(
    () => {
      dialog.close()
      dialog.classList.remove('closing')
      if (confirm) send(pending)
    },
    matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 130,
  )
}
$('#cancel').onclick = () => closeDialog(false)
$('#confirm').onclick = () => closeDialog(true)
dialog.oncancel = (e) => {
  e.preventDefault()
  closeDialog(false)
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
