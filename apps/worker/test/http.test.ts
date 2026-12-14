import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { EMPTY_CODE, encode, initial, MAX_BYTES } from '@newtab/shared'
import worker, { type WorkerEnv } from '../src/index.ts'
import { bodyOf, BodyError } from '../src/body.ts'
import { BACKUP, read } from '../src/objects.ts'

const git = spawnSync('git', ['log', '-1', '--format=%H'], { cwd: import.meta.dirname, encoding: 'utf8' })
const expectedCommit = git.status === 0 ? git.stdout.trim() : null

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

test('GET / exposes only build information without credentials or R2', async () => {
  const response = await worker.fetch(new Request('https://worker.test/'), {} as WorkerEnv)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('Content-Type') ?? '', /^application\/json/)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  const metadata = await response.json() as { build_time: string }
  assert.deepEqual(metadata, {
    build_time: new Date(metadata.build_time).toISOString(),
    commit_hash: expectedCommit,
  })
})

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

  const root = new URL('/', url)
  const info = await fetch(root)
  assert.equal(info.status, 200)
  const metadata = await info.json() as { build_time: string; commit_hash: string | null }
  assert.equal(metadata.commit_hash, expectedCommit)
  assert.equal(Object.hasOwn(metadata, 'version'), false)
  assert.ok(Number.isFinite(Date.parse(metadata.build_time)))
  await delay(20)
  assert.deepEqual(await (await fetch(root)).json(), metadata)
  assert.equal((await fetch(root, { method: 'POST' })).status, 404)

  const unauthorized = await fetch(url)
  assert.equal(unauthorized.status, 401)
  assert.equal(unauthorized.headers.get('Cache-Control'), 'private, no-store')

  const wrongCredential = await fetch(url, {
    headers: { Authorization: `Bearer ${'x'.repeat(token.length)}` },
  })
  assert.equal(wrongCredential.status, 401)

  const auth = { Authorization: `Bearer ${token}` }
  const wrongMethod = await fetch(url, { method: 'POST', headers: auth })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.get('Allow'), 'GET, PUT')

  const wrongPath = await fetch(`http://127.0.0.1:${port}/not-bookmarks`, {
    headers: auth,
  })
  assert.equal(wrongPath.status, 404)
  assert.equal(wrongPath.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(Object.hasOwn(await wrongPath.json(), 'code'), false)

  const empty = await fetch(url, { headers: auth })
  assert.equal(empty.status, 404)
  assert.equal(empty.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(await empty.json(), { code: EMPTY_CODE })

  const doc = initial(new Date().toISOString())
  const put = (body: string, headers: Record<string, string> = {}, suffix = '') =>
    fetch(url + suffix, {
      method: 'PUT',
      body,
      headers: { ...auth, 'Content-Type': 'application/json', ...headers },
    })
  assert.equal((await put('{}')).status, 400)
  assert.equal((await put('a'.repeat(2097153))).status, 413)
  assert.equal((await put(encode(doc), {}, '?mode=replace')).status, 400)
  assert.equal((await put(encode(doc), {
    'If-None-Match': '*',
  }, '?mode=initialize&mode=replace')).status, 400)
  const init = '?mode=initialize'
  assert.equal((await put(encode(doc), {}, init)).status, 400)
  assert.equal((await put(encode(doc), {
    'If-Match': '"missing"',
    'If-None-Match': '*',
  }, init)).status, 400)
  assert.equal((await put(encode(doc), { 'If-None-Match': '*' }, init)).status, 204)
  assert.equal((await put(encode(doc), { 'If-None-Match': '*' }, init)).status, 412)
  const saved = await put(encode(doc))
  assert.equal(saved.status, 204)
  const etag = saved.headers.get('ETag')
  assert.ok(etag)
  const cached = await fetch(url, { headers: { ...auth, 'If-None-Match': etag } })
  assert.equal(cached.status, 304)
  doc.groups[0].name = '第二次写入'
  assert.equal((await put(encode(doc))).status, 204)
  assert.deepEqual(await (await fetch(url, { headers: auth })).json(), doc)
  assert.equal((await put(encode(doc), { 'If-Match': etag }, init)).status, 412)
  const latest = (await fetch(url, { headers: auth })).headers.get('ETag')
  assert.ok(latest)
  doc.groups[0].name = '主动覆盖'
  const initialized = await put(encode(doc), { 'If-Match': latest }, init)
  assert.equal(initialized.status, 204)
  assert.ok(initialized.headers.get('ETag'))
  assert.equal(await initialized.text(), '')
  assert.deepEqual(await (await fetch(url, { headers: auth })).json(), doc)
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

test('body decoding rejects a missing request body', async () => {
  const request = new Request('https://worker.test/v1/bookmarks', { method: 'PUT' })

  await assert.rejects(bodyOf(request), (error) =>
    error instanceof BodyError && error.status === 400)
})

test('body decoding rejects an oversized stream without a content length', async () => {
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(MAX_BYTES))
      controller.enqueue(new Uint8Array(1))
    },
    cancel() {
      cancelled = true
    },
  })
  const request = new Request('https://worker.test/v1/bookmarks', {
    method: 'PUT',
    body: stream,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' })

  await assert.rejects(bodyOf(request), (error) =>
    error instanceof BodyError && error.status === 413)
  assert.equal(cancelled, true)
})

test('unexpected request body stream failures return a private service-unavailable response', async (t) => {
  const stream = new ReadableStream<Uint8Array>({
    pull() {
      throw new Error('stream failed')
    },
  })
  const request = new Request('https://worker.test/v1/bookmarks', {
    method: 'PUT',
    headers: { Authorization: 'Bearer secret' },
    body: stream,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' })
  const env = { ACCESS_TOKEN: 'secret', BOOKMARKS: bucketWith(null) } as WorkerEnv
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean
  }
  const original = subtle.timingSafeEqual
  subtle.timingSafeEqual = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
    .equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength))
  t.after(() => { subtle.timingSafeEqual = original })

  const response = await worker.fetch(request, env)

  assert.equal(response.status, 503)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
})

test('missing access token configuration denies access', async () => {
  const env = { ACCESS_TOKEN: '', BOOKMARKS: bucketWith(null) } as WorkerEnv
  const response = await worker.fetch(new Request('https://worker.test/v1/bookmarks'), env)

  assert.equal(response.status, 401)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
})

test('absent access token binding denies access', async () => {
  const env = { BOOKMARKS: bucketWith(null) } as WorkerEnv
  const response = await worker.fetch(new Request('https://worker.test/v1/bookmarks'), env)

  assert.equal(response.status, 401)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
})

test('R2 failures return a private service-unavailable response', async (t) => {
  const bucket = {
    async get() {
      throw new Error('R2 unavailable')
    },
  } as unknown as R2Bucket
  const env = { ACCESS_TOKEN: 'secret', BOOKMARKS: bucket } as WorkerEnv
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean
  }
  const original = subtle.timingSafeEqual
  subtle.timingSafeEqual = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
    .equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength))
  t.after(() => { subtle.timingSafeEqual = original })
  const response = await worker.fetch(
    new Request('https://worker.test/v1/bookmarks', {
      headers: { Authorization: 'Bearer secret' },
    }),
    env,
  )

  assert.equal(response.status, 503)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
})

test('a failed initialize backup returns 503 without writing the main object', async (t) => {
  const document = encode(initial('2026-12-12T00:00:00.000Z'))
  const writes: string[] = []
  const bucket = {
    async get() {
      return {
        httpEtag: '"revision-1"',
        etag: 'revision-1',
        async text() { return document },
      }
    },
    async put(key: string) {
      writes.push(key)
      throw new Error('backup unavailable')
    },
  } as unknown as R2Bucket
  const env = { ACCESS_TOKEN: 'secret', BOOKMARKS: bucket } as WorkerEnv
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean
  }
  const original = subtle.timingSafeEqual
  subtle.timingSafeEqual = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
    .equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength))
  t.after(() => { subtle.timingSafeEqual = original })

  const response = await worker.fetch(
    new Request('https://worker.test/v1/bookmarks?mode=initialize', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer secret',
        'Content-Type': 'application/json',
        'If-Match': '"revision-1"',
      },
      body: document,
    }),
    env,
  )

  assert.equal(response.status, 503)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(writes, [BACKUP])
})
