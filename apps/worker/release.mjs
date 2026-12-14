import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { unstable_readConfig } from 'wrangler'
import { verifyWorkerRelease } from './test/release.mjs'

const worker = import.meta.dirname
const output = resolve(worker, '../../release')
const filename = 'newtab-worker.zip'
const config = unstable_readConfig({ config: join(worker, 'wrangler.jsonc') })
const bucket = config.r2_buckets.find(({ binding }) => binding === 'BOOKMARKS')
if (!bucket?.bucket_name) throw new Error('缺少 BOOKMARKS 存储桶配置')

// The archive runs the bundled Worker without the repository's build hook or local bindings.
const deployment = {
  name: config.name,
  main: 'index.js',
  compatibility_date: config.compatibility_date,
  r2_buckets: [{ binding: bucket.binding, bucket_name: bucket.bucket_name }],
}

mkdirSync(output, { recursive: true })
const stage = mkdtempSync(join(output, 'worker-'))
try {
  const bundle = readFileSync(join(worker, 'dist/index.js'), 'utf8')
  writeFileSync(join(stage, 'index.js'), bundle.replace(/^\/\/# sourceMappingURL=.*$/m, ''))
  writeFileSync(join(stage, 'wrangler.jsonc'), JSON.stringify(deployment, null, 2) + '\n')
  copyFileSync(join(worker, 'README.md'), join(stage, 'README.md'))

  const archive = join(stage, filename)
  execFileSync('zip', ['-q', archive, 'index.js', 'wrangler.jsonc', 'README.md'], { cwd: stage })
  await verifyWorkerRelease(archive)
  renameSync(archive, join(output, filename))
  console.log(`已生成 release/${filename}`)
} finally {
  rmSync(stage, { recursive: true, force: true })
}
