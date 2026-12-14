import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const git = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {
  cwd: import.meta.dirname,
  encoding: 'utf8',
})
const info = {
  build_time: new Date().toISOString(),
  commit_hash: git.status === 0 ? git.stdout.trim() : null,
}
writeFileSync(new URL('./build-info.generated.ts', import.meta.url), `export default ${JSON.stringify(info)}\n`)
