/* 生成 Android 启动图标（由 public/icon.svg 渲染）。
   用法：node scripts/generate-android-icons.mjs

   产出（每档 mipmap）：
   - ic_launcher.png            传统方形图标（48dp 基准）
   - ic_launcher_round.png      圆形图标（圆形裁切）
   - ic_launcher_foreground.png 自适应图标前景层（108dp，内容居中留安全区）

   Android 自适应图标的前景层尺寸是 108dp，其中只有中间 72dp 可见（其余被系统裁切/缩放），
   所以前景内容必须画在中心 ~66% 区域内，否则会被桌面启动器的圆形/方形遮罩切掉边缘。
*/
import { chromium } from 'playwright'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const res = path.join(root, 'android', 'app', 'src', 'main', 'res')
const svg = readFileSync(path.join(root, 'public', 'icon.svg'), 'utf8')

if (!existsSync(res)) {
  console.error('未找到 android 工程，请先执行 npx cap add android')
  process.exit(1)
}

/** 各密度对应的启动图标边长（dp × 密度倍数，48dp 基准） */
const DENSITIES = [
  ['mdpi', 48],
  ['hdpi', 72],
  ['xhdpi', 96],
  ['xxhdpi', 144],
  ['xxxhdpi', 192],
]

/** 自适应图标前景层：108dp 基准 */
const FOREGROUND = [
  ['mdpi', 108],
  ['hdpi', 162],
  ['xhdpi', 216],
  ['xxhdpi', 324],
  ['xxxhdpi', 432],
]

const browser = await chromium.launch({ channel: 'msedge' })

/* 把 SVG 包成可截图的 HTML。
   round=true 时用 border-radius 做圆形裁切（Android 传统圆图标是带透明角的方形位图）。 */
function html(body, size, round = false, background = 'transparent') {
  const clip = round ? 'border-radius:50%;overflow:hidden;' : ''
  return `<html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:${size}px;height:${size}px;background:transparent}
    #wrap{width:${size}px;height:${size}px;${clip}background:${background};display:flex;align-items:center;justify-content:center}
    svg{width:${size}px;height:${size}px;display:block}
  </style></head><body><div id="wrap">${body}</div></body></html>`
}

async function shoot(htmlStr, size, outPath) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  })
  await page.setContent(htmlStr, { waitUntil: 'load' })
  await page.screenshot({ path: outPath, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
  await page.close()
}

for (const [density, size] of DENSITIES) {
  const dir = path.join(res, `mipmap-${density}`)
  // 方形（保留 SVG 自带圆角底）
  await shoot(html(svg, size), size, path.join(dir, 'ic_launcher.png'))
  // 圆形
  await shoot(html(svg, size, true, '#0f766e'), size, path.join(dir, 'ic_launcher_round.png'))
  console.log(`mipmap-${density}: ${size}px 已生成`)
}

for (const [density, size] of FOREGROUND) {
  const dir = path.join(res, `mipmap-${density}`)
  /* 自适应图标前景层：**透明底 + 只有图形本身**。
     不能直接复用 icon.svg——它自带一块铺满画布的底色 <rect>，
     放进前景层会变成"一个方块套在圆形遮罩里"。
     所以这里只取 <g>（字形）部分，重新包一个透明底的 SVG。 */
  const glyph = svg.match(/<g[\s\S]*<\/g>/)?.[0] ?? ''
  if (!glyph) {
    console.error('未能从 icon.svg 提取图形部分（<g>）')
    process.exit(1)
  }
  /* 前景安全区：自适应图标画布 108dp，系统遮罩只显示中间约 72dp（=67%）。
     图形取 62%：既有足够视觉体量，又保证圆形遮罩下四角不被切掉。 */
  const inner = Math.round(size * 0.62)
  const fgSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}">
    <g transform="translate(256 256) scale(${(inner / 512) * 1.0}) translate(-256 -256)">
      ${glyph.replace(/stroke="#ffffff"/g, 'stroke="#ffffff"')}
    </g>
  </svg>`

  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  })
  await page.setContent(
    `<html><head><meta charset="utf-8"><style>
      html,body{margin:0;padding:0;width:${size}px;height:${size}px;background:transparent}
      svg{display:block}
    </style></head><body>${fgSvg}</body></html>`,
    { waitUntil: 'load' }
  )
  await page.screenshot({
    path: path.join(dir, 'ic_launcher_foreground.png'),
    omitBackground: true,
    clip: { x: 0, y: 0, width: size, height: size },
  })
  await page.close()
  console.log(`mipmap-${density}: foreground ${size}px 已生成`)
}

/* 自适应图标的背景层必须是纯色（系统会以它为中心做圆形/方形遮罩裁切），
   与 icon.svg 的主色一致。写在 values/ic_launcher_background.xml。 */
const valuesDir = path.join(res, 'values')
writeFileSync(
  path.join(valuesDir, 'ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <!-- 自适应图标背景层：与 public/icon.svg 品牌主色一致 -->
    <color name="ic_launcher_background">#0f766e</color>
</resources>
`,
  'utf8'
)

await browser.close()
console.log('Android 图标生成完成')
