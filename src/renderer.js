import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { PipelineError, throwIfAborted } from './errors.js'

const PF86 = process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)'
const PF64 = process.env.ProgramFiles ?? 'C:/Program Files'
const SYSTEM_BROWSERS = [
  path.join(PF86, 'Microsoft/Edge/Application/msedge.exe'),
  path.join(PF64, 'Microsoft/Edge/Application/msedge.exe'),
  path.join(PF86, 'Google/Chrome/Application/chrome.exe'),
  path.join(PF64, 'Google/Chrome/Application/chrome.exe'),
]

/** 依次尝试：显式路径 -> channel -> 系统 Edge/Chrome -> Playwright 自带 Chromium。 */
async function launchWithFallback(config, logger) {
  const attempts = []
  if (config.browserExecutablePath) {
    attempts.push({ label: 'browserExecutablePath', opts: { executablePath: config.browserExecutablePath } })
  }
  if (config.browserChannel) {
    attempts.push({ label: `channel:${config.browserChannel}`, opts: { channel: config.browserChannel } })
  }
  for (const p of SYSTEM_BROWSERS) {
    if (fs.existsSync(p)) attempts.push({ label: p, opts: { executablePath: p } })
  }
  attempts.push({ label: 'playwright bundled chromium', opts: {} })

  const failures = []
  for (const attempt of attempts) {
    try {
      const browser = await chromium.launch({
        headless: true,
        args: ['--disable-dev-shm-usage'],
        ...attempt.opts,
      })
      logger.debug(`headless 浏览器启动成功：${attempt.label}`)
      return browser
    } catch (err) {
      const line = err?.message?.split('\n')[0] ?? String(err)
      failures.push(`  - ${attempt.label}: ${line}`)
      logger.debug(`headless 浏览器启动失败 ${attempt.label}: ${line}`)
    }
  }
  throw new PipelineError(
    `无法启动任何 headless 浏览器。已尝试：\n${failures.join('\n')}\n` +
    '请设置 browserExecutablePath（例如 Edge 的 msedge.exe），或执行 npx playwright install chromium。',
    'ERR_BROWSER',
    { stage: 'render' },
  )
}

/**
 * 统一渲染器。两种策略共用同一个浏览器与页面实例：
 *   phase    ：页面只加载一次，逐帧调用 window.__OVS.renderAt(phase)，再截图
 *   document ：逐帧生成完整 HTML 并 setContent（兼容旧项目模板/模块）
 * 两种方式都严格串行、按 0..N-1 编号落盘，保证帧序绝对正确。
 */
export async function createRenderer(config, show, logger) {
  const browser = await launchWithFallback(config, logger)
  let context
  try {
    context = await browser.newContext({
      viewport: { width: config.width, height: config.height },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    })
    const page = await context.newPage()

    if (show.strategy === 'phase') {
      try {
        await page.goto(show.url, { waitUntil: 'load' })
        await page.waitForFunction(
          () => window.__OVS_READY === true && typeof window.__OVS?.renderAt === 'function',
          { timeout: 10_000 },
        )
      } catch (err) {
        throw new PipelineError(
          `加载 Show 失败（${show.url}）：未就绪或未提供 window.__OVS.renderAt(phase)。${err.message}`,
          'ERR_SHOW_CONTRACT',
          { stage: 'render' },
        )
      }
    }

    async function screenshot(index) {
      if (config.settleMs > 0) await page.waitForTimeout(config.settleMs)
      const target = path.join(config.framesDir, config.frameFile(index))
      await page.screenshot({ path: target, type: 'png', animations: 'disabled', caret: 'hide' })
      let bytes = 0
      try {
        bytes = fs.statSync(target).size
      } catch {
        // 截图未落盘，下面统一报错
      }
      if (bytes === 0) {
        throw new PipelineError(`第 ${index} 帧截图为空或写入失败：${target}`, 'ERR_RENDER', { stage: 'render' })
      }
      return { ms: 0, bytes, file: target }
    }

    return {
      strategy: show.strategy,
      browserLabel: `${config.width}x${config.height} @dsf1 · ${show.strategy}`,
      async render(payload, index, signal) {
        const started = performance.now()
        throwIfAborted(signal, 'render')
        let result
        if (show.strategy === 'phase') {
          await page.evaluate((p) => window.__OVS.renderAt(p), payload)
          result = await screenshot(index)
        } else {
          await page.setContent(payload, { waitUntil: 'load' })
          result = await screenshot(index)
        }
        return { ...result, ms: performance.now() - started }
      },
      async close() {
        try {
          await browser.close()
        } catch (err) {
          logger.debug(`关闭浏览器时忽略异常：${err.message}`)
        }
      },
    }
  } catch (err) {
    await browser.close().catch(() => {})
    throw err
  }
}
