/**
 * DSH 宿主适配层（唯一收敛点）。
 * 核心流水线 src/pipeline.js 完全不依赖 DSH，可独立用 CLI 运行与测试。
 * 契约来源（已逐条核对真实类型声明，而非仅凭文档）：
 *   @deepseek-ai/dsh-tools@0.0.1-rc.1
 *     - defineTool(options)
 *     - ToolArgsError constructor(violations: string[])
 *     - ObjectValueSchemaSpec 要求 additionalProperties 必填
 *   @deepseek-ai/dsh-llm
 *     - HarnessError constructor(message, code, options?)
 */
import { validateConfig, PARAM_SPECS } from './config.js'
import { runPipeline } from './pipeline.js'
import { normalizeError, AbortError } from './errors.js'

export const TOOL_NAME = 'generate_open_video_show'

const HOST_MODULE_CANDIDATES = [
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-errors',
  '@deepseek-ai/cordis',
]

let hostModules = null

async function loadHostModules() {
  if (hostModules) return hostModules
  const found = {}
  for (const name of HOST_MODULE_CANDIDATES) {
    try {
      found[name] = await import(name)
    } catch {
      found[name] = null
    }
  }
  hostModules = found
  return found
}

async function findHostExport(exportName) {
  const mods = await loadHostModules()
  for (const name of HOST_MODULE_CANDIDATES) {
    const candidate = mods[name]?.[exportName] ?? mods[name]?.default?.[exportName]
    if (typeof candidate === 'function') return candidate
  }
  return null
}

async function makeArgsError(message) {
  const Ctor = await findHostExport('ToolArgsError')
  if (Ctor) {
    try {
      return new Ctor([message])
    } catch {
      // 宿主签名漂移，落到下面的降级实现
    }
  }
  const err = new Error(message)
  err.name = 'ToolArgsError'
  err.code = 'ERR_CONFIG'
  return err
}

async function makeHarnessError(message, code) {
  const Ctor = await findHostExport('HarnessError')
  if (Ctor) {
    try {
      return new Ctor(message, code)
    } catch {
      try {
        return new Ctor(message, { code })
      } catch {
        // 继续降级
      }
    }
  }
  const err = new Error(message)
  err.name = 'HarnessError'
  err.code = code
  return err
}

function resolveLogSink(ctx) {
  const candidate = ctx?.logger ?? ctx?.log
  if (typeof candidate === 'function') return candidate
  if (candidate && typeof candidate.info === 'function') return (line) => candidate.info(line)
  return undefined
}

function formatResultText(value) {
  if (!value) return 'Open-video-show 生成：无结果'
  if (value.mode === 'background') {
    return `Open-video-show 已提交后台任务，jobId=${value.jobId ?? '(未知)'}，输出目标 ${value.outputPath}。`
  }
  const r = value.report
  if (!r) return `Open-video-show 生成失败：${value.error ?? '未知错误'}`
  return [
    `已生成 Open-video-show 视频：${r.outputPath}`,
    `Show ${r.show} (${r.strategy}) | 分辨率 ${r.width}x${r.height} | ${r.fps}fps / ${r.frameCount} 帧 / ${r.loopCycles} 圈相位`,
    `帧目录 ${r.framesDir}（帧序 ${r.frameFirst} → ${r.frameLast} 已校验）`,
    `耗时 ${r.totalMs}ms（渲染 ${r.renderMs}ms / 编码 ${r.encodeMs}ms），PNG 合计 ${r.pngBytes}B，MP4 ${r.mp4Bytes}B`,
  ].join('\n')
}

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    mode: { type: 'string' },
    jobId: { type: 'string' },
    outputPath: { type: 'string' },
    report: { type: 'object', additionalProperties: true },
    error: { type: 'string' },
  },
  additionalProperties: true,
}

export function createShowTool(ctx = null) {
  return {
    name: TOOL_NAME,
    description:
      '把一份相位驱动的 HTML/SVG Show 导出为 MP4：优先复用单文件 Show 的 window.__OVS.render(phase)，' +
      '由 headless 浏览器按相位逐帧截图，校验帧序后用 ffmpeg 编码。也兼容逐帧 HTML 模板与 renderFrame(ctx) 模块。' +
      '可设置 showPath / scene / loopCycles / width / height / fps / totalFrames / outputPath 等参数；' +
      'outputPath 必填（.mp4 绝对路径）。speed 只影响实时预览，不影响导出帧采样。',

    parameters: PARAM_SPECS,

    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: formatResultText(value) }],
      presentationMeta: (_args, value) => ({
        ok: value?.ok === true,
        mode: value?.mode ?? null,
        outputPath: value?.report?.outputPath ?? value?.outputPath ?? null,
        show: value?.report?.show ?? null,
        strategy: value?.report?.strategy ?? null,
        width: value?.report?.width ?? null,
        height: value?.report?.height ?? null,
        frameCount: value?.report?.frameCount ?? null,
        mp4Bytes: value?.report?.mp4Bytes ?? null,
      }),
    },

    presentCall(args) {
      const w = args?.width ?? 640
      const h = args?.height ?? 360
      const n = args?.totalFrames ?? 48
      return {
        card: 'generic',
        title: `Open-video-show ${w}x${h} · ${n} 帧`,
        kind: 'other',
        rawInput: args?.outputPath,
        locations: typeof args?.outputPath === 'string' ? [{ path: args.outputPath }] : [],
      }
    },
    presentResult(_args, result) {
      const meta = result?.meta ?? {}
      const failed = result?.isError === true || meta.ok === false
      const detail = meta.width && meta.height
        ? ` ${meta.width}x${meta.height} · ${meta.frameCount ?? '?'} 帧`
        : ''
      return {
        card: 'generic',
        title: failed ? 'Open-video-show 生成失败' : `Open-video-show 视频已生成${detail}`,
      }
    },

    async execute(args, exec) {
      let config
      try {
        config = validateConfig(args)
      } catch (err) {
        throw await makeArgsError(err.message)
      }

      if (config.runInBackground && typeof ctx?.jobs?.start === 'function') {
        try {
          const handle = await ctx.jobs.start({
            kind: 'open-video-show',
            label: `Open-video-show ${config.width}x${config.height} / ${config.totalFrames} 帧`,
            owner: exec?.agent,
            run: async () => runPipeline(args, { write: resolveLogSink(ctx) }),
          })
          return {
            ok: true,
            mode: 'background',
            jobId: handle?.jobId ?? handle?.id ?? String(handle),
            outputPath: config.outputPath,
          }
        } catch (err) {
          if (err instanceof AbortError || err?.name === 'AbortError') throw err
          const e = normalizeError(err, 'jobs')
          throw await makeHarnessError(`后台任务启动失败：${e.message}`, e.code)
        }
      }

      try {
        const report = await runPipeline(args, {
          signal: exec?.signal,
          write: resolveLogSink(ctx),
        })
        return { ok: true, mode: 'foreground', report, outputPath: report.outputPath }
      } catch (err) {
        if (err instanceof AbortError || err?.name === 'AbortError') throw err
        const e = normalizeError(err, 'execute')
        throw await makeHarnessError(e.message, e.code)
      }
    },
  }
}

/** 便于本地独立校验 schema / 参数表，无需启动 DSH 宿主。 */
export function describeAdapter() {
  return {
    toolName: TOOL_NAME,
    parameterKeys: Object.keys(PARAM_SPECS),
    hostModuleCandidates: HOST_MODULE_CANDIDATES,
  }
}
