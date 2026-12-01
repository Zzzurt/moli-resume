/* 依次运行全部 verify_*.cjs 回归脚本，汇总结果。
   用法：npm run verify:all

   为什么需要：
   10 个脚本各自锁一份 dist/ 静态服务、各自启动浏览器，逐个手敲路径容易漏。
   这里统一调度：按「快 → 慢」排序（快的先失败能尽早停下），
   最后给出总览。任一脚本非零退出即整体失败，适合放进 CI。
*/
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

/** 按预计耗时排序：纯 DOM 断言快，PDF 像素扫描慢（会跑多次导出） */
const ORDER = [
  'verify_hr.cjs',
  'verify_templates.cjs',
  'verify_mobile.cjs',
  'verify_overlays.cjs',
  'verify_porcelain.cjs',
  'verify_thinking.cjs',
  'verify_v13.cjs',
  'verify_smart.cjs',
  'verify_export.cjs',
  'verify_pdf_real.cjs',
]

const available = new Set(readdirSync(path.join(root, 'scripts')).filter((f) => f.startsWith('verify_') && f.endsWith('.cjs')))
const targets = ORDER.filter((f) => available.has(f))
/* 兜底：新增脚本若忘记登记到 ORDER，也一并执行（放最后） */
for (const f of available) if (!targets.includes(f)) targets.push(f)

const run = (file) =>
  new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(process.execPath, [path.join('scripts', file)], {
      cwd: root,
      stdio: 'inherit',
      shell: false,
    })
    child.on('exit', (code) => resolve({ file, code: code ?? 1, ms: Date.now() - started }))
    child.on('error', () => resolve({ file, code: 1, ms: Date.now() - started }))
  })

const results = []
for (const file of targets) {
  console.log(`\n${'='.repeat(60)}\n▶ ${file}\n${'='.repeat(60)}`)
  const r = await run(file)
  results.push(r)
  console.log(`${r.code === 0 ? '✓' : '✗'} ${file}  ${(r.ms / 1000).toFixed(1)}s`)
}

const failed = results.filter((r) => r.code !== 0)
console.log(`\n${'='.repeat(60)}`)
console.log(`总计 ${results.length} 个脚本，通过 ${results.length - failed.length}，失败 ${failed.length}`)
if (failed.length) {
  console.log('失败项：')
  failed.forEach((f) => console.log(`  - ${f.file}`))
  process.exit(1)
}
console.log('全部通过')
