import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync('dist/manifest.json', 'utf8'))

assert.equal(manifest.manifest_version, 3)
assert.equal(manifest.chrome_url_overrides.newtab, 'newtab.html')
for (const file of [manifest.background.service_worker, manifest.chrome_url_overrides.newtab]) {
  assert.ok(existsSync(`dist/${file}`), file)
}
assert.ok(!manifest.content_scripts && !manifest.host_permissions)
assert.doesNotMatch(readFileSync('dist/newtab.html', 'utf8'), /<script[^>]+src=["']https?:/)
