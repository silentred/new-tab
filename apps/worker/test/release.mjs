import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function verifyWorkerRelease(archive) {
  const files = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trim().split('\n')
  assert.deepEqual(files.sort(), ['README.md', 'index.js', 'wrangler.jsonc'])

  const dir = mkdtempSync(join(tmpdir(), 'newtab-worker-check-'))
  try {
    execFileSync('unzip', ['-q', archive, '-d', dir])
    const config = JSON.parse(readFileSync(join(dir, 'wrangler.jsonc'), 'utf8'))
    assert.equal(config.main, 'index.js')
    assert.deepEqual(Object.keys(config).sort(), ['compatibility_date', 'main', 'name', 'r2_buckets'])
    assert.equal(config.r2_buckets.length, 1)
    assert.equal(config.r2_buckets[0].binding, 'BOOKMARKS')
    assert.ok(config.r2_buckets[0].bucket_name)
    assert.deepEqual(Object.keys(config.r2_buckets[0]).sort(), ['binding', 'bucket_name'])

    const { default: worker } = await import(pathToFileURL(join(dir, config.main)))
    const info = await worker.fetch(new Request('https://worker.test/'), {})
    assert.equal(info.status, 200)
    const metadata = await info.json()
    assert.ok(Number.isFinite(Date.parse(metadata.build_time)))
    assert.ok(Object.hasOwn(metadata, 'commit_hash'))
    const bookmarks = await worker.fetch(new Request('https://worker.test/v1/bookmarks'), {})
    assert.equal(bookmarks.status, 401)

    const wrangler = resolve(import.meta.dirname, '../node_modules/.bin/wrangler')
    execFileSync(wrangler, ['deploy', '--dry-run'], { cwd: dir, stdio: 'inherit' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  await verifyWorkerRelease(resolve(import.meta.dirname, '../../../release/newtab-worker.zip'))
}
