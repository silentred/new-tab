import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const archive = 'release/newtab.zip'
const files = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trim().split('\n')

for (const name of ['manifest.json', 'background.js', 'newtab.html', 'settings.html']) {
  assert.ok(files.includes(name), name)
}

assert.ok(!files.some((path) => /(^|\/)(\.dev\.vars|\.env|\.git|\.superpowers)|\.map$/.test(path)))

const manifest = JSON.parse(execFileSync('unzip', ['-p', archive, 'manifest.json'], { encoding: 'utf8' }))
assert.equal(manifest.name, 'NewTab')
assert.equal(manifest.manifest_version, 3)
