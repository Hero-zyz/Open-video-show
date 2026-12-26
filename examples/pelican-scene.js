/**
 * 鹈鹕骑自行车 —— Open-video-show 场景示例。
 * 唯一时间源是相位 phase（踩踏圈数）：render(phase) 是纯函数，
 * 不依赖上一帧、不依赖 rAF，因此实时调速无缝、逐帧导出与预览完全一致。
 */
(function () {
  'use strict'

  const $ = (id) => document.getElementById(id)
  const el = {
    spokesRear: $('spokes-rear'), spokesFront: $('spokes-front'), chainring: $('chainring'),
    road: $('road-dashes'), cloud1: $('cloud-1'), cloud2: $('cloud-2'), shadow: $('shadow'),
    body: $('pelican-body'), pouch: $('pouch'), wing: $('wing'), wingFeathers: $('wing-feathers'),
    crankFar: $('crank-far'), crankNear: $('crank-near'),
    pedalFar: $('pedal-far'), pedalNear: $('pedal-near'),
    farThigh: $('far-thigh'), farShin: $('far-shin'), farFoot: $('far-foot'),
    nearThigh: $('near-thigh'), nearShin: $('near-shin'), nearFoot: $('near-foot'),
  }

  const CRANK = { x: 420, y: 350, r: 26 }
  const L1 = 78, L2 = 82
  const GRIP = { x: 560, y: 210 }
  const mod = (x, period) => ((x % period) + period) % period

  // 两节肢体逆向运动学：由髋部与脚踏位置求膝盖位置（膝盖朝前弯曲）
  function solveKnee(hx, hy, fx, fy, l1, l2) {
    const dx = fx - hx, dy = fy - hy
    const raw = Math.hypot(dx, dy) || 1
    const dist = Math.max(Math.abs(l1 - l2) + 0.01, Math.min(l1 + l2 - 0.01, raw))
    const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a))
    const ux = dx / raw, uy = dy / raw
    return { x: hx + a * ux + h * uy, y: hy + a * uy - h * ux }
  }

  function setLeg(thigh, shin, foot, hx, hy, fx, fy) {
    const k = solveKnee(hx, hy, fx, fy, L1, L2)
    thigh.setAttribute('d', `M${hx.toFixed(1)} ${hy.toFixed(1)} L${k.x.toFixed(1)} ${k.y.toFixed(1)}`)
    shin.setAttribute('d', `M${k.x.toFixed(1)} ${k.y.toFixed(1)} L${fx.toFixed(1)} ${fy.toFixed(1)}`)
    foot.setAttribute('cx', (fx + 2).toFixed(1))
    foot.setAttribute('cy', (fy - 4).toFixed(1))
  }

  function render(phase) {
    const turn = phase * 2 * Math.PI
    const bob = 2.6 * Math.sin(2 * turn)
    const hipX = 394, hipY = 228 + bob

    const wheelDeg = mod(phase * 2, 1) * 360
    el.spokesRear.setAttribute('transform', `rotate(${wheelDeg.toFixed(2)} 280 338)`)
    el.spokesFront.setAttribute('transform', `rotate(${wheelDeg.toFixed(2)} 580 338)`)
    el.chainring.setAttribute('transform', `rotate(${mod(phase, 1) * 360} 420 350)`)

    const near = { x: CRANK.x + CRANK.r * Math.cos(turn), y: CRANK.y + CRANK.r * Math.sin(turn) }
    const far = { x: CRANK.x - CRANK.r * Math.cos(turn), y: CRANK.y - CRANK.r * Math.sin(turn) }
    el.crankNear.setAttribute('x2', near.x.toFixed(1)); el.crankNear.setAttribute('y2', near.y.toFixed(1))
    el.crankFar.setAttribute('x2', far.x.toFixed(1));   el.crankFar.setAttribute('y2', far.y.toFixed(1))
    el.pedalNear.setAttribute('x', (near.x - 11).toFixed(1)); el.pedalNear.setAttribute('y', (near.y - 3).toFixed(1))
    el.pedalFar.setAttribute('x', (far.x - 11).toFixed(1));   el.pedalFar.setAttribute('y', (far.y - 3).toFixed(1))

    setLeg(el.farThigh, el.farShin, el.farFoot, hipX - 5, hipY + 2, far.x, far.y)
    setLeg(el.nearThigh, el.nearShin, el.nearFoot, hipX, hipY, near.x, near.y)

    el.body.setAttribute('transform', `translate(0 ${bob.toFixed(2)})`)
    el.pouch.setAttribute('transform', `rotate(${(3.2 * Math.sin(2 * turn - 0.9)).toFixed(2)} 492 113)`)
    el.shadow.setAttribute('rx', (185 - bob * 1.5).toFixed(1))

    const sx = 398, sy = 179 + bob, gx = GRIP.x, gy = GRIP.y
    el.wing.setAttribute('d',
      `M${sx - 4} ${(sy - 9).toFixed(1)} Q476 ${(145 + bob).toFixed(1)} ${gx + 4} ${gy - 6}` +
      ` L${gx + 3} ${gy + 7} Q480 ${(188 + bob).toFixed(1)} ${sx + 2} ${(sy + 14).toFixed(1)}` +
      ` Q${sx - 12} ${(sy + 2).toFixed(1)} ${sx - 4} ${(sy - 9).toFixed(1)} Z`)
    el.wingFeathers.innerHTML =
      `<path d="M${gx - 16} ${gy - 2} l-9 10"/>` +
      `<path d="M${gx - 8} ${gy + 2} l-8 9"/>` +
      `<path d="M${gx + 1} ${gy + 3} l-5 8"/>`

    el.road.setAttribute('transform', `translate(${(-mod(phase * 180, 90)).toFixed(2)} 0)`)
    el.cloud1.setAttribute('transform', `translate(${(-mod(phase * 6, 1000)).toFixed(2)} 0)`)
    el.cloud2.setAttribute('transform', `translate(${(-mod(phase * 4 + 300, 1000)).toFixed(2)} 0)`)
  }

  window.__OVS = {
    title: '鹈鹕骑自行车',
    viewBox: '0 0 900 520',
    loopCycles: 1,
    rps: 0.75,
    speed: 1,
    render,
  }
})()
