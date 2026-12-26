/**
 * Open-video-show 冒烟测试：
 *   参数校验 / 相位上下文 / Show 契约 / 帧序硬校验 / DSH 适配契约 /
 *   运行时调速无缝性 / 端到端 MP4 编码与解码帧数
 * 运行：npm run smoke    基准对比：npm run bench
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { validateConfig, ConfigError } from '../src/config.js'
import { makeFrameContext, resolveShow, BUNDLED_PELICAN } from '../src/show.js'
import { verifyFrameSequence } from '../src/frame-writer.js'
import { createLogger } from '../src/logger.js'
import { runPipeline } from '../src/pipeline.js'
import { describeAdapter, createShowTool, TOOL_NAME } from '../src/dsh-adapter.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ovs-smoke-'))
const quiet = createLogger({ level: 'silent', write: () => {} })

let passed = 0
function test(name, fn) {
  try {
    const r = fn()
    if (r && typeof r.then === 'function') {
      return Promise.resolve(r).then(() => { passed++; console.log(`  ✓ ${name}`) })
    }
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`)
    process.exitCode = 1
  }
  return Promise.resolve()
}

function throwsConfig(obj, field) {
  assert.throws(() => validateConfig(obj), (err) => {
    assert.ok(err instanceof ConfigError, '应为 ConfigError')
    if (field) assert.equal(err.field, field)
    return true
  })
}

console.log('\n[1/6] 参数校验')
await test('缺少 outputPath 报错', () => throwsConfig({}, 'outputPath'))
await test('非 .mp4 后缀报错', () => throwsConfig({ outputPath: 'a.avi' }, 'outputPath'))
await test('宽高越界报错', () => throwsConfig({ outputPath: 'a.mp4', width: 8 }, 'width'))
await test('fps / totalFrames 越界报错', () => {
  throwsConfig({ outputPath: 'a.mp4', fps: 0 }, 'fps')
  throwsConfig({ outputPath: 'a.mp4', totalFrames: 0 }, 'totalFrames')
})
await test('奇数宽高自动取偶并记入 corrections', () => {
  const c = validateConfig({ outputPath: 'a.mp4', width: 641, height: 361 })
  assert.equal(c.width, 640)
  assert.equal(c.height, 360)
  assert.equal(c.corrections.length, 2)
})
await test('非法 scene / exportMode / preset 报错', () => {
  throwsConfig({ outputPath: 'a.mp4', scene: 'unknown' }, 'scene')
  throwsConfig({ outputPath: 'a.mp4', exportMode: 'x' }, 'exportMode')
  throwsConfig({ outputPath: 'a.mp4', preset: 'x' }, 'preset')
})
await test('loopCycles 与 speed 范围校验', () => {
  throwsConfig({ outputPath: 'a.mp4', loopCycles: 0 }, 'loopCycles')
  throwsConfig({ outputPath: 'a.mp4', speed: 9 }, 'speed')
  const c = validateConfig({ outputPath: 'a.mp4', loopCycles: 2.5, speed: 1.75 })
  assert.equal(c.loopCycles, 2.5)
  assert.equal(c.speed, 1.75)
})
await test('showPath / sceneModulePath / htmlTemplatePath 互斥', () => {
  throwsConfig({ outputPath: 'a.mp4', showPath: BUNDLED_PELICAN, htmlTemplatePath: BUNDLED_PELICAN }, 'showPath')
})
await test('未知参数告警但不失败', () => {
  const c = validateConfig({ outputPath: 'a.mp4', unknownField: 1 })
  assert.equal(c.warnings.length, 1)
})

console.log('\n[2/6] 相位上下文与 Show 契约')
await test('phase = (frame / totalFrames) * loopCycles', () => {
  const c = validateConfig({ outputPath: 'a.mp4', totalFrames: 48, loopCycles: 2 })
  assert.equal(makeFrameContext(c, 0).phase, 0)
  assert.equal(makeFrameContext(c, 12).phase, 0.5)
  assert.equal(makeFrameContext(c, 48).phase, 2)
})
await test('pelican-ride 解析为 phase 策略', async () => {
  const c = validateConfig({ outputPath: 'a.mp4' })
  const show = await resolveShow(c)
  assert.equal(show.strategy, 'phase')
  assert.match(show.url, /pelican-ride\.html\?mode=export$/)
  assert.equal(show.phaseAt(0), 0)
  assert.equal(show.phaseAt(c.totalFrames), c.loopCycles)
})
await test('ghibli / gradient 解析为 document 策略', async () => {
  const c = validateConfig({ outputPath: 'a.mp4', scene: 'ghibli' })
  const show = await resolveShow(c)
  assert.equal(show.strategy, 'document')
  const html = await show.htmlFor(makeFrameContext(c, 0))
  assert.match(html, /<svg/)
  assert.match(html, /<\/html>/i)
})
await test('exportMode=document 可强制覆盖 phase', async () => {
  const c = validateConfig({ outputPath: 'a.mp4', exportMode: 'document' })
  assert.equal((await resolveShow(c)).strategy, 'document')
})

console.log('\n[3/6] 帧序硬校验')
await test('0..N-1 齐全时通过', () => {
  const c = validateConfig({ outputPath: 'a.mp4', framesDir: path.join(TMP, 'seq-ok'), totalFrames: 3 })
  fs.mkdirSync(c.framesDir, { recursive: true })
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(c.framesDir, c.frameFile(i)), 'png')
  assert.equal(verifyFrameSequence(c).count, 3)
})
await test('缺帧报错 ERR_FRAME_SEQUENCE', () => {
  const c = validateConfig({ outputPath: 'a.mp4', framesDir: path.join(TMP, 'seq-missing'), totalFrames: 3 })
  fs.mkdirSync(c.framesDir, { recursive: true })
  fs.writeFileSync(path.join(c.framesDir, c.frameFile(0)), 'png')
  assert.throws(() => verifyFrameSequence(c), (e) => e.code === 'ERR_FRAME_SEQUENCE')
})
await test('多余帧报错 ERR_FRAME_SEQUENCE', () => {
  const c = validateConfig({ outputPath: 'a.mp4', framesDir: path.join(TMP, 'seq-extra'), totalFrames: 2 })
  fs.mkdirSync(c.framesDir, { recursive: true })
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(c.framesDir, c.frameFile(i)), 'png')
  assert.throws(() => verifyFrameSequence(c), (e) => e.code === 'ERR_FRAME_SEQUENCE')
})

console.log('\n[4/6] DSH 适配契约')
await test('工具名与参数表', () => {
  assert.equal(describeAdapter().toolName, TOOL_NAME)
  assert.equal(TOOL_NAME, 'generate_open_video_show')
  assert.ok(describeAdapter().parameterKeys.includes('showPath'))
  assert.ok(describeAdapter().parameterKeys.includes('loopCycles'))
})
await test('output.schema 显式声明 additionalProperties', () => {
  const tool = createShowTool()
  assert.equal(tool.output.schema.additionalProperties, true)
  assert.equal(typeof tool.execute, 'function')
})
await test('presentCall / presentResult / presentationMeta 为纯函数', () => {
  const tool = createShowTool()
  const call = tool.presentCall({ outputPath: 'x.mp4', width: 900, height: 520, totalFrames: 24 })
  assert.match(call.title, /900x520/)
  const meta = tool.output.presentationMeta({}, { ok: true, report: { outputPath: 'x.mp4', width: 900, height: 520, frameCount: 24 } })
  assert.equal(meta.outputPath, 'x.mp4')
  assert.equal(meta.height, 520)
  const res = tool.presentResult({}, { isError: false, meta })
  assert.match(res.title, /900x520/)
})

console.log('\n[5/6] 浏览器运行时：相位纯函数与调速无缝')
const PF86 = process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)'
const SYSTEM_BROWSERS = [
  path.join(PF86, 'Microsoft/Edge/Application/msedge.exe'),
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
]
const browserExecutable = process.env.OVS_TEST_BROWSER || SYSTEM_BROWSERS.find((p) => fs.existsSync(p))
const browser = await chromium.launch({
  headless: true,
  ...(browserExecutable ? { executablePath: browserExecutable } : {}),
})
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 520 } })
  await page.goto(pathToFileURL(BUNDLED_PELICAN).href, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__OVS_READY === true)

  await test('暴露 __OVS.renderAt 与控件面板', async () => {
    assert.equal(await page.evaluate(() => typeof window.__OVS.renderAt), 'function')
    assert.equal(await page.locator('#ovs-controls button').count(), 3)
    assert.equal(await page.locator('#ovs-speed-range').count(), 1)
  })
  await test('同一相位渲染结果完全一致（确定性）', async () => {
    const a = await page.evaluate(() => { window.__OVS.renderAt(0.37); return document.getElementById('near-thigh').getAttribute('d') })
    const b = await page.evaluate(() => { window.__OVS.renderAt(0.82); window.__OVS.renderAt(0.37); return document.getElementById('near-thigh').getAttribute('d') })
    assert.equal(a, b)
  })
  await test('调速不改 phase，动作不跳帧', async () => {
    const before = await page.evaluate(() => { window.__OVS.renderAt(0.42); return window.__OVS.getPhase() })
    await page.locator('#ovs-speed-range').fill('2.2')
    await page.locator('#ovs-speed-range').dispatchEvent('input')
    const after = await page.evaluate(() => window.__OVS.getPhase())
    assert.equal(after, before)
    assert.equal(await page.evaluate(() => window.__OVS.getSpeed()), 2.2)
  })
  await test('暂停 / 播放 / 重新开始状态正确', async () => {
    await page.locator('[data-ovs="pause"]').click()
    assert.equal(await page.evaluate(() => window.__OVS.isPlaying()), false)
    await page.locator('[data-ovs="play"]').click()
    assert.equal(await page.evaluate(() => window.__OVS.isPlaying()), true)
    await page.locator('[data-ovs="restart"]').click()
    assert.equal(await page.evaluate(() => window.__OVS.getPhase()), 0)
  })
  await page.close()
} finally {
  await browser.close().catch(() => {})
}

console.log('\n[6/6] 端到端导出与校验')
const outMp4 = path.join(TMP, 'pelican-smoke.mp4')
const config = {
  outputPath: outMp4,
  width: 320,
  height: 180,
  fps: 8,
  totalFrames: 6,
  loopCycles: 1,
  crf: 26,
  preset: 'ultrafast',
  logLevel: 'silent',
}
const report = await runPipeline(config, { logger: quiet })
await test('生成 MP4 与全量帧图', () => {
  assert.equal(report.ok, true)
  assert.equal(report.strategy, 'phase')
  assert.equal(report.frameCount, 6)
  assert.ok(fs.statSync(outMp4).size > 0)
  assert.ok(fs.existsSync(path.join(report.framesDir, 'report.json')))
  console.log(`    → ${outMp4} (${(report.mp4Bytes / 1024).toFixed(1)}KB, ${report.totalMs}ms)`)
})
await test('首末帧内容不同（确实在动）', () => {
  const first = fs.readFileSync(path.join(report.framesDir, report.frameFirst))
  const last = fs.readFileSync(path.join(report.framesDir, report.frameLast))
  assert.notEqual(Buffer.compare(first, last), 0)
})

if (process.argv.includes('--bench')) {
  console.log('\n[附加] 分辨率基准')
  for (const [label, width, height] of [['低', 320, 180], ['高', 1280, 720]]) {
    const r = await runPipeline({ ...config, width, height, outputPath: path.join(TMP, `bench-${width}.mp4`) }, { logger: quiet })
    console.log(`  ${label} ${width}x${height}: 渲染 ${r.renderMs}ms | PNG ${(r.pngBytes / 1024).toFixed(1)}KB | MP4 ${(r.mp4Bytes / 1024).toFixed(1)}KB | 总计 ${r.totalMs}ms`)
  }
}

console.log(`\n结果：${passed} 项通过${process.exitCode ? '（存在失败）' : '，全部通过'} ✅`)
