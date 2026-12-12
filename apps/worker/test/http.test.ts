import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { EMPTY_CODE, encode, initial } from '@newtab/shared'
import worker, { type WorkerEnv } from '../src/index.ts'
import { read } from '../src/objects.ts'

async function unusedPort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const port = address.port
  server.close()
  await once(server, 'close')
  return port
}

test('isolated R2 lifecycle', async (t) => {
  const path = await mkdtemp(join(tmpdir(), 'newtab-r2-'))
  const token = randomUUID()
  const port = await unusedPort()
  const url = `http://127.0.0.1:${port}/v1/bookmarks`
  const child = spawn('wrangler', [
    'dev', '--local', '--ip', '127.0.0.1', '--port', String(port),
    '--persist-to', path, '--var', `ACCESS_TOKEN:${token}`,
  ], { stdio: 'ignore' })

  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
    await rm(path, { recursive: true, force: true, maxRetries: 3 })
  })

  let ready = false
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error('Wrangler exited')
    try {
      await fetch(url)
      ready = true
      break
    } catch {
      await delay(100)
    }
  }
  assert(ready, 'Wrangler did not become ready')

  const unauthorized = await fetch(url)
  assert.equal(unauthorized.status, 401)
  assert.equal(unauthorized.headers.get('Cache-Control'), 'private, no-store')

  const wrongPath = await fetch(`http://127.0.0.1:${port}/not-bookmarks`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  assert.equal(wrongPath.status, 404)
  assert.equal(wrongPath.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(Object.hasOwn(await wrongPath.json(), 'code'), false)

  const empty = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  assert.equal(empty.status, 404)
  assert.equal(empty.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(await empty.json(), { code: EMPTY_CODE })
})

function bucketWith(body: string | null, onCancel?: () => void) {
  return {
    async get() {
      if (body === null) return null
      const source = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(body))
          controller.close()
        },
        cancel() {
          onCancel?.()
        },
      })
      return { body: source, httpEtag: '"revision-1"' }
    },
  } as unknown as R2Bucket
}

test('read returns the private document and quoted ETag', async () => {
  const document = encode(initial('2026-12-12T00:00:00.000Z'))
  const response = await read(bucketWith(document), null)

  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(response.headers.get('Content-Type'), 'application/json')
  assert.equal(response.headers.get('ETag'), '"revision-1"')
  assert.equal(await response.text(), document)
})

test('read cancels an unchanged object body and returns an empty 304', async () => {
  let cancelled = false
  const response = await read(bucketWith('{}', () => { cancelled = true }), '"revision-1"')

  assert.equal(response.status, 304)
  assert.equal(response.body, null)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(response.headers.get('ETag'), '"revision-1"')
  assert.equal(cancelled, true)
})

test('read identifies an empty private bucket', async () => {
  const response = await read(bucketWith(null), null)

  assert.equal(response.status, 404)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(await response.json(), { code: EMPTY_CODE })
})

test('missing access token configuration denies access', async () => {
  const env = { ACCESS_TOKEN: '', BOOKMARKS: bucketWith(null) } as WorkerEnv
  const response = await worker.fetch(new Request('https://worker.test/v1/bookmarks'), env)

  assert.equal(response.status, 401)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
})
