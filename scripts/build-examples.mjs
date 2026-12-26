/**
 * 把 stage 模板 + 场景纯函数 + 零依赖运行时打包成单文件 HTML。
 * 产物 examples/pelican-ride.html 双击即可离线播放（自带播放/暂停/重开/调速），
 * 同时也是 Open-video-show 导出 MP4 的 Show 源文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')

const stage = read('examples/pelican-stage.html')
const scene = read('examples/pelican-scene.js')
const runtime = read('src/show-runtime.js')

const html = stage
  .replace('<!-- OVS_SCENE -->', `<script>\n${scene}\n</script>`)
  .replace('<!-- OVS_RUNTIME -->', `<script>\n${runtime}\n</script>`)

const out = path.join(root, 'examples', 'pelican-ride.html')
fs.writeFileSync(out, html, 'utf8')
console.log(`已生成单文件 Show：${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`)
