/**
 * Open-video-show 浏览器运行时（零依赖，可直接内联进任意单文件 HTML）。
 *
 * Show 契约：
 *   window.__OVS = {
 *     render(phase),          // 纯函数：仅由相位（周期数）决定画面，不得累积状态
 *     loopCycles?: 1,         // 一个完整循环对应的相位圈数
 *     rps?: 0.75,             // 1x 速度下每秒推进的相位圈数
 *     speed?: 1,              // 初始预览倍率
 *     title?: '...'           // 可选标题，用于默认控件
 *   }
 *
 * 导出模式（?mode=export）：不启动 rAF、不显示控件，只暴露
 * window.__OVS.renderAt(phase) 供 Playwright 逐帧精确注入相位。
 */
(function () {
  'use strict'

  var show = window.__OVS || window.__OWS || {}
  if (typeof show.render !== 'function') {
    console.error('[open-video-show] 未找到 window.__OVS.render(phase)，Show 契约不满足')
    return
  }

  var params = new URLSearchParams(window.location.search)
  var exportMode = params.get('mode') === 'export' || window.__OVS_EXPORT__ === true
  if (params.has('speed')) {
    var qsSpeed = parseFloat(params.get('speed'))
    if (isFinite(qsSpeed)) show.speed = qsSpeed
  }

  var BASE_RPS = typeof show.rps === 'number' && isFinite(show.rps) ? show.rps : 0.75
  var phase = 0
  var speed = typeof show.speed === 'number' && isFinite(show.speed) ? show.speed : 1
  var playing = !exportMode
  var lastTime = performance.now()

  function renderAt(p) {
    phase = p
    show.render(p)
  }

  window.__OVS = show
  window.__OVS.renderAt = renderAt
  window.__OVS.getPhase = function () { return phase }
  window.__OVS.getSpeed = function () { return speed }
  window.__OVS.isPlaying = function () { return playing }

  renderAt(0)
  window.__OVS_READY = true

  if (exportMode) {
    var existing = document.getElementById('ovs-controls')
    if (existing) existing.style.display = 'none'
    return
  }

  // ── 实时预览控件（仅当 Show 未自带控件且未显式关闭时注入）──────────────
  if (document.getElementById('ovs-controls') || document.body.dataset.ovsControls === 'false') {
    startClock()
    return
  }

  var style = document.createElement('style')
  style.textContent = [
    '#ovs-controls{display:flex;flex-wrap:wrap;align-items:center;gap:12px 18px;',
    'padding:16px 24px;border-top:1px solid #e2ded4;background:#fff;color:#2b3a3f;',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}',
    '#ovs-controls .ovs-btns{display:flex;gap:10px}',
    '#ovs-controls button{display:inline-flex;align-items:center;gap:7px;min-width:92px;padding:9px 16px;',
    'border:1px solid #e2ded4;border-radius:10px;background:#faf9f6;color:#2b3a3f;font:inherit;',
    'font-size:14px;font-weight:600;cursor:pointer;transition:background .15s,border-color .15s}',
    '#ovs-controls button:hover{background:#f0efea}',
    '#ovs-controls button.ovs-active{background:#2f7d7a;border-color:#2f7d7a;color:#fff}',
    '#ovs-controls button.ovs-active:hover{background:#266a67}',
    '#ovs-controls .ovs-speed{display:flex;align-items:center;gap:12px;flex:1 1 240px;min-width:200px}',
    '#ovs-controls label{font-size:14px;font-weight:600;white-space:nowrap}',
    '#ovs-controls input[type=range]{flex:1;min-width:100px;accent-color:#2f7d7a;cursor:pointer}',
    '#ovs-controls .ovs-value{min-width:54px;text-align:center;padding:4px 8px;border-radius:7px;',
    'background:#e3f1ef;color:#2f7d7a;font-size:14px;font-weight:700;font-variant-numeric:tabular-nums}',
    '#ovs-controls .ovs-status{display:inline-flex;align-items:center;gap:7px;font-size:13px;color:#6f7e82}',
    '#ovs-controls .ovs-dot{width:8px;height:8px;border-radius:50%;background:#2f7d7a}',
    '#ovs-controls .ovs-dot.ovs-paused{background:#b9b2a4}',
    '@media(max-width:620px){#ovs-controls{padding:14px 16px}#ovs-controls .ovs-btns{width:100%}',
    '#ovs-controls button{flex:1;min-width:0}}',
  ].join('')
  document.head.appendChild(style)

  var panel = document.createElement('div')
  panel.id = 'ovs-controls'
  panel.innerHTML = [
    '<div class="ovs-btns">',
    '<button type="button" data-ovs="play" aria-pressed="true"><span>▶</span>播放</button>',
    '<button type="button" data-ovs="pause" aria-pressed="false"><span>⏸</span>暂停</button>',
    '<button type="button" data-ovs="restart"><span>↺</span>重新开始</button>',
    '</div>',
    '<div class="ovs-speed">',
    '<label for="ovs-speed-range">速度</label>',
    '<input id="ovs-speed-range" type="range" min="0.25" max="2.5" step="0.05" value="' + speed + '">',
    '<span class="ovs-value">' + speed.toFixed(2) + '×</span>',
    '</div>',
    '<div class="ovs-status"><span class="ovs-dot"></span><span class="ovs-status-text">骑行中</span></div>',
  ].join('')
  var host = document.body.querySelector('.wrap') || document.body
  host.appendChild(panel)

  var btnPlay = panel.querySelector('[data-ovs="play"]')
  var btnPause = panel.querySelector('[data-ovs="pause"]')
  var btnRestart = panel.querySelector('[data-ovs="restart"]')
  var range = panel.querySelector('#ovs-speed-range')
  var value = panel.querySelector('.ovs-value')
  var dot = panel.querySelector('.ovs-dot')
  var status = panel.querySelector('.ovs-status-text')

  function syncUI() {
    btnPlay.classList.toggle('ovs-active', playing)
    btnPause.classList.toggle('ovs-active', !playing)
    btnPlay.setAttribute('aria-pressed', String(playing))
    btnPause.setAttribute('aria-pressed', String(!playing))
    value.textContent = speed.toFixed(2) + '×'
    dot.classList.toggle('ovs-paused', !playing)
    status.textContent = playing ? '播放中' : '已暂停'
  }

  btnPlay.addEventListener('click', function () { playing = true; lastTime = performance.now(); syncUI() })
  btnPause.addEventListener('click', function () { playing = false; syncUI() })
  btnRestart.addEventListener('click', function () {
    phase = 0; playing = true; lastTime = performance.now(); renderAt(0); syncUI()
  })
  range.addEventListener('input', function (e) {
    speed = parseFloat(e.target.value)
    syncUI() // 只改增量，不动 phase，调速无缝
  })
  document.addEventListener('keydown', function (e) {
    if (e.target === range) return
    if (e.code === 'Space') {
      e.preventDefault()
      playing = !playing
      lastTime = performance.now()
      syncUI()
    } else if (e.key === 'r' || e.key === 'R') {
      btnRestart.click()
    }
  })

  syncUI()
  startClock()

  function startClock() {
    function frame(now) {
      var dt = Math.min((now - lastTime) / 1000, 0.05) // 切回标签页时不跳帧
      lastTime = now
      if (playing) {
        renderAt(phase + dt * BASE_RPS * speed)
      }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }
})()
