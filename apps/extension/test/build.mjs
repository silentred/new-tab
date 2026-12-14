import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync('dist/manifest.json', 'utf8'))

assert.equal(manifest.manifest_version, 3)
assert.equal(manifest.chrome_url_overrides.newtab, 'newtab.html')
assert.equal(manifest.options_page, 'settings.html')
assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://127.0.0.1/*', 'http://localhost/*'])
assert.deepEqual([...manifest.permissions].sort(), ['favicon', 'storage'])
for (const file of [manifest.background.service_worker, manifest.chrome_url_overrides.newtab]) {
  assert.ok(existsSync(`dist/${file}`), file)
}
assert.ok(existsSync('dist/settings.html'))
assert.ok(!manifest.content_scripts && !manifest.host_permissions)
assert.doesNotMatch(readFileSync('dist/newtab.html', 'utf8'), /<script[^>]+src=["']https?:/)
assert.doesNotMatch(readFileSync('dist/settings.html', 'utf8'), /<script[^>]+src=["']https?:/)
